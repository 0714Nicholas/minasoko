'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DIVE_MOMENT_SECONDS, ENTRY_AT } from '@/components/scene/SurfaceView'
import { emitSeaEvent } from '@/lib/scene/seaEvents'
import { EchoStrip } from '@/components/EchoStrip'
import { DeepSeaCanvas } from '@/components/scene/DeepSeaCanvas'
import { useDeepSeaAudio } from '@/hooks/useDeepSeaAudio'
import { useWeather } from '@/hooks/useWeather'
import { seaPlace, seaPlaceParts } from '@/lib/scene/seaPlace'
import { seaCondition } from '@/lib/weather/seaCondition'
import { sunPosition } from '@/lib/weather/sun'
import { moonState } from '@/lib/weather/moon'
import { useFathomDescent } from '@/hooks/useFathomDescent'

import type { FathomPort } from '@/lib/scene/ports'
import { seaForDive } from '@/lib/schedule/moonSea'
import { underwaterLight } from '@/lib/scene/light'
import { loadSeaColour, type SeaColour } from '@/lib/scene/seaColour'
import { pingIntervalMs } from '@/lib/scene/sonar'
import { SITE_NAME } from '@/lib/site'
import { setNowPlaying } from '@/lib/audio/backgroundPlayback'
import {
  SCHEDULED_DIVE_MS,
  formatClockTime,
  getNightlyDive, getScheduleState, scheduledDepth, sinkingSpeed,
  type ScheduleState, LANDING_MS,
} from '@/lib/schedule/diveSchedule'
import { useDiveSchedule } from '@/hooks/useDiveSchedule'
import { useDiveLog } from '@/hooks/useDiveLog'
import { useDiveNotifications, type NotificationState } from '@/hooks/useDiveNotifications'
import { useOpenedFromPush, usePushReminder } from '@/hooks/usePushReminder'
import { ReminderControl } from '@/components/ReminderControl'
import { PUSH_PUBLIC_KEY, localMinuteOfDay } from '@/lib/push/shared'
import { useSelfSeed } from '@/hooks/useSelfSeed'

// 休みの最後の 30 秒で暗くなり、次の海の水面から明けていく
const END_FADE_MS = 30 * 1000

const hudStyles = `
  @import url('https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@400;500&display=swap');

  .font-mincho {
    font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", "MS Mincho", serif;
    font-weight: 400;
    letter-spacing: 0.1em;
  }

  .hud-btn {
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.4);
    font-family: monospace;
    font-size: 10px;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    cursor: pointer;
    padding: 4px 8px;
    transition: all 0.3s ease;
    white-space: nowrap;
  }
  .hud-btn:hover {
    color: rgba(255, 255, 255, 1);
    text-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
  }
  .hud-btn:disabled {
    color: rgba(255, 255, 255, 0.1);
    cursor: default;
    text-shadow: none;
  }

  .fathom-logo { 
    position: fixed; top: 32px; left: 0; width: 100%; text-align: center; 
    pointer-events: none; z-index: 100; transition: opacity 2s linear; 
    letter-spacing: 0.7em; text-indent: 0.7em; font-size: 13px; font-weight: 400;
    color: rgba(255,255,255,0.78); font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", serif;
  }
  .hud-bottom-left { position: absolute; bottom: 40px; left: 32px; text-align: left; font-family: monospace; font-size: 10px; letter-spacing: 0.08em; color: rgba(255,255,255,0.5); pointer-events: auto; }
  .hud-bottom-right { position: absolute; bottom: 40px; right: 32px; display: flex; flex-direction: column; align-items: flex-end; pointer-events: auto; }

  /* 入口の画面は「説明文 → 操作 → 下の余白」の順に縦へ並べる。
     高さが足りないと下の余白から縮み、それでも足りなければスクロールするので重ならない */
  .landing-stage {
    --landing-gap-xs: 12px;
    --landing-gap-s: 16px;
    --landing-gap-m: 24px;
    --landing-gap-l: 32px;
    position: absolute; top: 0; left: 0; right: 0;
    height: 100vh; height: 100dvh;
    z-index: 50;
    display: flex; flex-direction: column; align-items: center;
    padding-top: 72px;
    overflow-x: hidden; overflow-y: auto; scrollbar-width: none;
    pointer-events: none;
    transition: opacity 1s ease;
  }
  .landing-stage::-webkit-scrollbar { display: none; }
  .landing-stage::after { content: ''; flex: 0 1 18vh; min-height: 16px; }
  .landing-inner {
    pointer-events: auto; display: flex; flex-direction: column; flex-shrink: 0;
    align-items: center; width: 100%; padding: 0 32px; max-width: 460px;
  }

  /* 入口の文字ボタン。雰囲気は保ちつつ、暗い背景で十分に読める濃さにする。
     .hud-btn は潜航中の画面でも使うので、そちらの色は変えない */
  .landing-link { color: rgba(255, 255, 255, 0.72); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }
  .landing-link-quiet { color: rgba(255, 255, 255, 0.58); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }

  /* 入口：今夜の約束 → いまの海の窓 → 潜る、の順に縦へ並べる */
  .sea-landing { padding: 64px 0 max(20px, env(safe-area-inset-bottom)); }
  .sea-landing::after { content: none; }
  .nightly { flex-shrink: 0; padding: 0 20px; text-align: center; pointer-events: auto; text-shadow: 0 1px 3px rgba(2, 8, 16, 0.75), 0 0 22px rgba(2, 8, 16, 0.85); }
  .phrase { display: inline-block; }
  /* 港の名前がいちばん長い「トリスタン・ダ・クーニャから」も、幅 375px の画面で 1 行に収まる大きさ */
  .nightly-title { font-size: clamp(18px, 2.3vh, 24px); line-height: 1.6; letter-spacing: 0.12em; color: #fff; }
  .nightly-sub { margin-top: 4px; font-size: 13px; color: rgba(255, 255, 255, 0.86); }
  /* 窓は 3D 側で描く。ここは場所を空けるだけ */
  .window-slot { flex: 1 1 0; min-height: 130px; width: 100%; max-width: 600px; margin: 14px 0; }
  .sea-landing .landing-inner { gap: 0; }
  .sea-landing .descend-beacon { margin: 18px 0 14px; padding: 14px 44px; text-transform: none; }
  .sea-landing .descend-word { font-size: 20px; letter-spacing: 0.4em; margin-right: -0.4em; }
  .sea-landing .landing-link { margin-top: 14px; font-size: 11px; text-transform: none; }
  .landing-links { display: flex; justify-content: center; flex-wrap: wrap; column-gap: 22px; }
  .data-credit { margin: 12px 0 0; font-size: 10px; letter-spacing: 0.04em; color: rgba(255, 255, 255, 0.58); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }
  .data-credit a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  /* 狭い画面では、出典ごとに行を分ける（途中で折り返さない） */
  .data-credit span { white-space: nowrap; }
  .scheduled-clock {
    font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", serif; font-size: 16px; letter-spacing: 0.1em;
    color: rgba(255, 255, 255, 0.9);
  }
  /* 入口の画面では、ボタンを下にずらさず文章の流れの中に置く（ずらすと下のボタンに重なる） */
  .descend-beacon.in-flow { transform: none; }
  .descend-beacon.in-flow:hover { transform: translateY(-1px); }
  .descend-beacon.in-flow.is-leaving { transform: translateY(8px); }


  /* 画面の中央に出す文章。横向きの短い画面では行間を詰めて、ロゴに触れないようにする */
  .surface-panel {
    position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%);
    text-align: center; width: 100%;
  }
  .surface-panel.is-lower { top: 42%; }
  .surface-panel-text { font-size: 15px; line-height: 2.6; text-wrap: balance; }

  /* 毎日の潜航通知の設定 */
  .reminder { display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .reminder .hud-btn { text-transform: none; letter-spacing: 0.1em; font-size: 11px; }
  .reminder .reminder-sub { font-size: 10px; }
  .reminder-picker { display: flex; align-items: center; justify-content: center; gap: 6px; }
  .reminder-picker .hud-btn { min-width: 32px; min-height: 32px; font-size: 14px; }
  .reminder-time { font-family: 'Shippori Mincho', "Noto Serif JP", serif; font-size: 15px; letter-spacing: 0.1em; color: rgba(255, 255, 255, 0.85); }
  .reminder-status { font-size: 11px; letter-spacing: 0.08em; color: rgba(255, 255, 255, 0.85); }
  .reminder-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
  .reminder-note { font-size: 10px; opacity: 0.62; letter-spacing: 0.08em; text-align: center; line-height: 1.8; }
  .reminder-message { font-size: 10px; opacity: 0.7; letter-spacing: 0.06em; text-align: center; max-width: 280px; line-height: 1.7; }

  .echo-strip { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 4px 10px; color: rgba(255, 255, 255, 0.85); margin-top: -2px; }
  .echo-strip canvas { display: block; }



  @media (max-width: 768px) {
    .fathom-logo { font-size: 14px; top: 16px; }
    .landing-stage { padding-top: 48px; }
    .hud-bottom-left { bottom: 130px; left: 16px; font-size: 8px; max-width: 45vw; }
    .hud-bottom-right { bottom: 130px; right: 16px; font-size: 8px; max-width: 45vw; }
    .hud-btn { padding: 4px; font-size: 9px; letter-spacing: 0.1em; }
  }

  /* スマホのブラウザー（ツールバーが出ている iPhone など）では、操作のあいだの余白を少し詰める */
  @media (max-height: 760px) {
    .landing-stage {
      --landing-gap-m: 16px;
      --landing-gap-l: 20px;
    }
  }

  /* 高さが足りない画面では、余白と文字を詰めて収める */
  @media (max-height: 620px) {
    .fathom-logo { top: 16px; }
    .landing-stage {
      --landing-gap-xs: 8px;
      --landing-gap-s: 6px;
      --landing-gap-m: 10px;
      --landing-gap-l: 12px;
      padding-top: 44px;
    }
    .landing-stage::after { min-height: 10px; }
    .sea-landing { padding-top: 42px; padding-bottom: 10px; }
    .nightly-title { font-size: 18px; line-height: 1.4; }
    .nightly-sub { font-size: 11px; }
    .window-slot { min-height: 110px; margin: 6px 0; }
    .sea-landing .descend-beacon { margin: 10px 0 8px; padding: 10px 36px; }
    .sea-landing .landing-link { margin-top: 4px; }
    .data-credit { margin-top: 6px; }
  }

  /* 横向きの短い画面では、操作を左右の2列に分ける */
  @media (max-height: 500px) and (orientation: landscape) {
    .landing-stage { padding-top: 36px; }
    .landing-inner { flex-direction: row; justify-content: center; gap: 40px; max-width: 760px; }
    .sea-landing { display: grid; grid-template-columns: 1fr minmax(150px, 34vw) 1fr; align-items: center; padding: 34px 16px 10px; }
    .sea-landing .window-slot { height: 100%; margin: 0; }
    .sea-landing .landing-inner { flex-direction: column; padding: 0; }

    /* 潜航中は、上下の表示がぶつからないよう四隅に寄せる */
    .hud-bottom-left { bottom: 14px; left: 16px; }
    .hud-bottom-right { bottom: 12px; right: 16px; }
    .surface-panel, .surface-panel.is-lower { top: 52%; }
    .surface-panel-text { font-size: 13px; line-height: 1.8; }
  }

`

function visibilityClass(settled: boolean, stagger?: 1 | 2 | 3 | 4 | 5 | 6): string {
  const base = settled ? 'ui-revealed' : 'ui-veiled'
  const staggerCls = stagger ? `ui-stagger-${stagger}` : ''
  return [base, staggerCls].filter(Boolean).join(' ')
}

// 海の名前を、折り返してよい所（「与那国から」のあと）で分けて書く
function SeaPlaceText({ parts, after = '' }: { parts: [string, string], after?: string }) {
  return <><span className="phrase">{parts[0]}</span><span className="phrase">{parts[1]}{after}</span></>
}

// データの出典（それぞれの利用条件で、見える場所に出すことが求められている）
function DataCredit() {
  return (
        <p className="data-credit">
          {/* 天気の出典（OpenWeather の利用条件で、見える場所に出すことが求められている） */}
          <span>
            Weather data © <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">OpenWeather</a>
            {' · '}
            <a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noopener noreferrer">ODbL</a>
          </span>
          {/* 海底の出典（GEBCO の利用条件で、出典を示すことが求められている） */}
          {' · '}
          <span>Seabed: <a href="https://www.gebco.net/" target="_blank" rel="noopener noreferrer">GEBCO 2026 Grid</a></span>
          {/* 公海の範囲の出典（CC BY 4.0 の条件で、出典と利用条件を示す） */}
          {' · '}
          <span>
            High seas: <a href="https://www.marineregions.org/" target="_blank" rel="noopener noreferrer">Marine Regions</a>
            {' '}
            (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)
          </span>
          {/* 海の色の出典（ESA Ocean Colour CCI） */}
          {' · '}
          <span>Ocean colour: <a href="https://climate.esa.int/en/projects/ocean-colour/" target="_blank" rel="noopener noreferrer">ESA OC-CCI v6.0</a></span>
          {/* 月の表面の明るさの出典（NASA SVS、LRO のカメラ） */}
          {' · '}
          <span>Moon: <a href="https://svs.gsfc.nasa.gov/4720" target="_blank" rel="noopener noreferrer">NASA SVS / LROC</a></span>
        </p>
  )
}

// 入口。画面いっぱいに、いまの回の海の海面を見せる。
// ことばは 2 文と「潜る」だけ：どの海か、その海の天気と月（docs/ui-words.md）。人数は出さない
function EntranceStage({ schedule, seaWord, moonWord, onJoin, isLeaving }: {
  schedule: ScheduleState
  /** その海のいまの天気のことば。新しい天気を受け取るまでは null */
  seaWord: string | null
  /** 「月が昇る。」「月が昇ったところ。」。分からないときは null */
  moonWord: string | null
  onJoin: () => void
  isLeaving: boolean
}) {
  const isDiving = schedule.phase === 'diving'
  return (
    <div aria-hidden={isLeaving} className="landing-stage sea-landing" style={{ opacity: isLeaving ? 0 : 1 }}>
      <div className="nightly font-mincho">
        <div className="nightly-title">
          <span className="phrase">{isDiving ? 'いま、' : '次は、'}</span><SeaPlaceText parts={seaPlaceParts(schedule.port, schedule.point)} after="。" />
        </div>
        {seaWord || moonWord ? (
          <div className="nightly-sub">
            {seaWord ? <span className="phrase">いま{seaWord}。</span> : null}
            {moonWord ? <span className="phrase">{moonWord}</span> : null}
          </div>
        ) : null}
      </div>

      {/* 海面が見える場所（何も置かない） */}
      <div className="window-slot" aria-hidden="true" />

      <div className="landing-inner">
        <button
          type="button"
          className={`descend-beacon in-flow ${isLeaving ? 'is-leaving' : ''}`}
          onClick={onJoin}
          disabled={isLeaving}
        >
          <span className="descend-word font-mincho">{isDiving ? '潜る' : '水面で待つ'}</span>
        </button>
        <div className="landing-links">
          <a className="hud-btn landing-link" href="/rules"><span className="font-mincho">決まり</span></a>
        </div>
        <DataCredit />
      </div>
    </div>
  )
}

function NotifyToggle({ state, onEnable, onDisable }: {
  state: NotificationState
  onEnable: () => void
  onDisable: () => void
}) {
  // 通知を断られている人には、何も出さない（ここからは設定を変えられないので、知らせても雑音になる）
  if (state === 'unsupported' || state === 'blocked') return null
  return (
    <button
      type="button"
      className={`hud-btn ${state === 'on' ? 'landing-link' : 'landing-link-quiet'}`}
      onClick={state === 'on' ? onDisable : onEnable}
      aria-pressed={state === 'on'}
      style={{ textTransform: 'none', letterSpacing: '0.1em', fontSize: 11 }}
    >
      <span className="font-mincho">
        {state === 'on' ? '[ 潜航の通知：オン ]' : '[ 潜航の開始を通知する ]'}
      </span>
    </button>
  )
}

export function FathomApp() {
  const [progress, setProgress] = useState(0)

  const [sessionPhase, setSessionPhase] = useState<'diving' | 'interval'>('diving')
  const sessionPhaseRef = useRef<'diving' | 'interval'>('diving')

  const [resonancePulse, setResonancePulse] = useState(0)
  const [resonanceEnergy, setResonanceEnergy] = useState(0.14)

  const [hasDescended, setHasDescended] = useState(false)
  const [beaconLeaving, setBeaconLeaving] = useState(false)
  const [beaconMounted, setBeaconMounted] = useState(true)

  // 水面で、次の回を待っている
  const [scheduledWaiting, setScheduledWaiting] = useState(false)

  // 匿名の座標。潜航の記録（検証用の数字）と、通知の登録にだけ使う。画面には出さない
  const { seed: selfId, isLoading: isSeedLoading } = useSelfSeed()

  const descentCtl = useFathomDescent({ durationMs: 8000 })
  const { descent, phase, begin: beginDescent } = descentCtl
  const settled = descent >= 1

  // 潜る海は全員共通の時計で決まる（入口でも潜航中でも、同じ回の海）
  const schedule = useDiveSchedule(true)
  // 休みは、潜り終えた海の海底で過ごす。そのあいだは、次の海ではなく、いま居る海のまま
  const restingOnSeabed = hasDescended && sessionPhase === 'interval'
  const sea = restingOnSeabed ? schedule.here : { startsAt: schedule.diveStartsAt, port: schedule.port, point: schedule.point, seabedDepth: schedule.seabedDepth, pointIndex: schedule.pointIndex }
  const divePoint = sea.point
  const weatherName = `${sea.port.name} offshore`
  const { data, loading } = useWeather(weatherName, divePoint)

  const windSpeed = data?.windSpeed ?? 4.2
  const rainAmount = (data?.rain1h ?? 0) + (data?.rain3h ?? 0)
  const snowAmount = data?.snow1h ?? 0
  const clouds = data?.clouds ?? 42

  const surfaceTemp = data?.temp ?? 15.0

  // いまの海をひとことで（音と同じ基準）。取得できないときに初期値の天気を言葉にしない
  const seaNow = useMemo(() => {
    if (!data || data.temp == null) return null
    return seaCondition({ windSpeed, rainAmount, snowAmount, clouds, temp: data.temp })
  }, [clouds, data, rainAmount, snowAmount, windSpeed])
  // 海が切り替わって新しい天気を受け取るまでは、前の海の天気を新しい海の名前で言わない
  const seaWord = loading || !seaNow ? null : seaNow.word

  // その回の海の、月の出。入口で「月が昇る。」「月が昇ったところ。」と言う
  const moonriseOffsetMin = useMemo(() => seaForDive(schedule.diveStartsAt).moonriseOffsetMin, [schedule.diveStartsAt])
  const minuteNow = Math.floor(Date.now() / 60_000) * 60_000
  const moonWord = moonriseOffsetMin == null ? null
    : moonriseOffsetMin - (minuteNow - schedule.diveStartsAt) / 60_000 >= 0 ? '月が昇る。' : '月が昇ったところ。'

  // 窓と光に使う、その海の空。1 分ごとに計算し直せば十分
  const sun = data ? sunPosition(minuteNow, data.coord.lat, data.coord.lon) : null
  const sunAltitude = sun?.altitude ?? 0
  const moon = data ? moonState(minuteNow, data.coord.lat, data.coord.lon) : null
  // 北半球では満ちていく月の右側が光る（南半球では逆）
  const moonSide = moon ? (moon.waxing ? 1 : -1) * ((data?.coord.lat ?? 0) >= 0 ? 1 : -1) : 1
  // 視程 10km で霧なし、500m 以下でいちばん濃い
  const fog = data?.visibility != null ? Math.max(0, Math.min(1, (10_000 - data.visibility) / 9_500)) : 0

  // 海底までの進み具合 0..1（音の流れに使う）
  const diveFraction = !hasDescended || scheduledWaiting || sessionPhase !== 'diving' ? null
    : schedule.phase === 'diving' ? schedule.elapsedInPhase / SCHEDULED_DIVE_MS : null
  // 海底に着いて終わるので、最後に水面の光へ戻る演出はしない
  const surfaceOutro = 0
  // いま居る海の、いまの水深（m）。潜っている人だけ。画面には数字で出さない（光の暗さと、ソナーの帯で見せる）
  const depthMeters = !hasDescended || scheduledWaiting ? null : scheduledDepth(schedule)
  // いまの沈む速さ（m/秒）。雪は、この速さで上へ流れて見える（海底では 0）
  const sinkSpeed = depthMeters == null || sessionPhase !== 'diving' ? 0
    : schedule.phase === 'diving' ? sinkingSpeed(schedule.elapsedInPhase, schedule.seabedDepth) : 0
  // 着地の進み具合 0..1（最後の 1 分で 0 → 1、海底と休みのあいだは 1）。見ている向きを、真下から前へ上げていく
  const landingFrom = (elapsed: number, diveMs: number) => Math.min(1, Math.max(0, (elapsed - (diveMs - LANDING_MS)) / LANDING_MS))
  const landing = depthMeters == null ? 0
    : sessionPhase !== 'diving' ? 1
    : schedule.phase === 'diving' ? landingFrom(schedule.elapsedInPhase, SCHEDULED_DIVE_MS) : 1
  // その点の、いまの月のふだんの海の色と植物プランクトンの量（人工衛星で測った 10 年平均）
  const colourMonth = new Date(sea.startsAt).getUTCMonth() + 1
  const colourKey = `${sea.port.name}|${sea.pointIndex}|${colourMonth}`
  const [seaColour, setSeaColour] = useState<SeaColour | null>(null)
  useEffect(() => {
    setSeaColour(null)
    if (!colourKey) return
    const [name, index, month] = colourKey.split('|')
    let alive = true
    void loadSeaColour(name, Number(index), Number(month)).then((c) => { if (alive) setSeaColour(c) })
    return () => { alive = false }
  }, [colourKey])
  // 正直な光：その点の空と、いまの水深と、その海の植物プランクトンの量で決まる
  const honestLight = depthMeters != null && data
    ? underwaterLight({
      sunAltitude,
      moonAltitude: moon?.altitude ?? -90,
      moonIllumination: moon?.illumination ?? 0,
      clouds,
    }, depthMeters, seaColour?.chlorophyll)
    : null
  // 水面のすぐ下の光の明るさ（水の中の背景の明るさを、ここからの比で決める）
  const surfaceLightLevel = data
    ? underwaterLight({ sunAltitude, moonAltitude: moon?.altitude ?? -90, moonIllumination: moon?.illumination ?? 0, clouds }, 0, seaColour?.chlorophyll).level
    : 0
  // ソナー：その潜航の始まりから一定の間隔で音を出す（同じ回の人は全員同じ時刻）
  const [pingMs] = useState(() => pingIntervalMs())
  const sonar = depthMeters != null
    ? { epochMs: sea.startsAt, intervalMs: pingMs, depthM: depthMeters, seabedM: sea.seabedDepth, pointIndex: sea.pointIndex }
    : null
  // 休みの最後の 30 秒で暗くなり、次の海の水面から始まる
  const nextDiveFade = restingOnSeabed && schedule.phase === 'surfacing'
    ? Math.max(0, Math.min(1, 1 - schedule.remainingInPhase / END_FADE_MS))
    : 0

  const audio = useDeepSeaAudio({
    enabled: true,
    progress,
    windSpeed,
    rainAmount,
    snowAmount,
    clouds,
    temp: surfaceTemp,
    descent,
    // 海底で休んでいるあいだは、静かなまま
    resting: hasDescended && sessionPhase !== 'diving',
    // 海底へ降りて終わり、休みも海底で過ごす（水面へ浮かぶ音の流れにしない）
    onSeabed: true,
    focusMix: true,
    diveFraction,
    sonar,
    seaName: sea.port.name,
    harmonyEpoch: sea.startsAt,
    sunAltitude: data ? sunAltitude : undefined,
  })

  const { setVolume, applySpatial } = audio

  // 表示設定（時計・音）を復元。以前の音量のつまみで下げた値は、戻す手段がないので使わない
  useEffect(() => {
    // 以前の「沈める」でこの端末に残った文は、もう見る場所がないので消しておく
    try { window.localStorage.removeItem('fathom:sunk-thoughts') } catch { /* noop */ }
    // 音は立体音だけ。聞き比べたいときは URL に ?sound=classic を付けると、今までの音で開ける
    if (new URLSearchParams(window.location.search).get('sound') === 'classic') applySpatial(false)
    // 音の部品を作る前に一度だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 潜航をやめて入口へ戻る。音を引かせてから読み込み直すので、潜った記録も残る。
  // 以前の招待リンク（?room=）で開いていても、ふつうの入口へ戻る
  const leaveDive = useCallback(() => {
    setVolume(0)
    window.setTimeout(() => window.location.assign('/'), 500)
  }, [setVolume])

  useEffect(() => {
    const nav = navigator as any
    let wakeLock: any = null
    const requestWakeLock = async () => {
      if ('wakeLock' in nav && audio.running) {
        try { wakeLock = await nav.wakeLock.request('screen') } catch (err: any) {}
      }
    }
    const releaseWakeLock = async () => {
      if (wakeLock !== null) {
        try { await wakeLock.release(); wakeLock = null } catch (err: any) {}
      }
    }
    if (audio.running) { requestWakeLock() } else { releaseWakeLock() }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && audio.running) requestWakeLock()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      releaseWakeLock()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [audio.running])

  // 深さと区切りは、全員共通の時計から決まる（音が止まっても、海は待たない）。
  // 景色と音には、海底までのどこにいるか（0..1）を渡す
  useEffect(() => {
    if (!settled) return
    const INITIAL_DEPTH = 0.18
    const update = () => {
      let newPhase: 'diving' | 'interval' = 'diving'
      let currentDepth = INITIAL_DEPTH
      const s = getScheduleState()
      if (s.phase === 'diving') {
        const toSeabed = s.seabedDepth > 0 ? scheduledDepth(s) / s.seabedDepth : 0
        currentDepth = INITIAL_DEPTH + (1.0 - INITIAL_DEPTH) * toSeabed
      } else {
        newPhase = 'interval'
        currentDepth = 1.0
      }
      setProgress(currentDepth)
      if (sessionPhaseRef.current !== newPhase) {
        sessionPhaseRef.current = newPhase
        setSessionPhase(newPhase)
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [settled])

  const triggerResonance = useCallback((energy: number) => {
    setResonanceEnergy(energy)
    setResonancePulse((p) => p + 1)
  }, [])

  // 潜る瞬間。水面を抜けるところで、水の音を鳴らす
  const { triggerSubmerge } = audio
  const [divePulse, setDivePulse] = useState(0)
  const startDiveMoment = useCallback(() => {
    setDivePulse((p) => p + 1)
    // 水に入る時刻に、水の音と、体のまわりの空気が泡になって昇るのを合わせる
    window.setTimeout(() => {
      triggerSubmerge()
      emitSeaEvent({ type: 'entry', count: 60 })
    }, DIVE_MOMENT_SECONDS * 1000 * ENTRY_AT)
  }, [triggerSubmerge])

  // audio は毎レンダー新しいオブジェクトになるため、フェーズが変わった瞬間だけ鳴らす
  const announcedPhaseRef = useRef(sessionPhase)
  useEffect(() => {
    if (announcedPhaseRef.current === sessionPhase) return
    announcedPhaseRef.current = sessionPhase
    if (sessionPhase === 'interval') {
      // 海底に着いたところ。水面へ抜ける演出はしない
      triggerResonance(0.8)
    } else {
      // 次の回が始まった合図（全員同時に鳴る）
      startDiveMoment()
      triggerResonance(0.5)
    }
  }, [sessionPhase, triggerResonance, startDiveMoment])

  const currentPortName = sea.port.name
  const currentPortLabel = sea.port.label

  // ロック画面に、いま潜っている海と、その海の様子を出す（「小笠原諸島から西へ 620 km の海 — いま穏やか」）。
  // 海を切り替えた直後は、新しい天気が届くまで海の名前だけにする（前の海の天気を出さない）。数字は出さない
  const nowPlayingPlace = currentPortLabel ? seaPlace(sea.port, sea.point) : SITE_NAME
  const nowPlayingTitle = seaWord ? `${nowPlayingPlace} — いま${seaWord}` : nowPlayingPlace
  const nowPlayingAlbum = scheduledWaiting ? '水面で待つ'
    : sessionPhase !== 'diving' ? '海底'
    : '潜航'
  useEffect(() => {
    if (audio.running) setNowPlaying({ title: nowPlayingTitle, album: nowPlayingAlbum })
  }, [audio.running, nowPlayingTitle, nowPlayingAlbum])

  // 潜航 1 回ごとの記録（検証用の数字。画面には出さず、アプリの動きも変えない）
  const openedFromPush = useOpenedFromPush()
  useDiveLog(hasDescended && settled && sessionPhase === 'diving', {
    seed: selfId,
    mode: 'scheduled',
    port: currentPortName,
    slotStart: schedule.diveStartsAt,
    source: openedFromPush ? 'push' : null,
  })

  // タブが裏にあるとき用の通知。潜っている人にだけ、時刻の節目で出す（数字は出さない）
  const notifications = useDiveNotifications()
  const { notify } = notifications
  // 毎日の潜航通知。オンにすると、タブが裏にあるときの通知も一緒にオンになる
  const reminder = usePushReminder({ seed: selfId, onEnabled: notifications.enable, onDisabled: notifications.disable })
  const joinedScheduled = hasDescended || scheduledWaiting
  // 勧める時刻（ほかの時刻にも変えられる）
  const reminderSuggestion = localMinuteOfDay(getNightlyDive().startsAt)
  // 鍵が未設定のあいだは、今までのタブ内の通知だけを出す
  const notifyToggle = PUSH_PUBLIC_KEY ? (
    <ReminderControl reminder={reminder} suggestedMinute={reminderSuggestion} />
  ) : (
    <NotifyToggle state={notifications.state} onEnable={() => void notifications.enable()} onDisable={notifications.disable} />
  )
  const prevScheduleRef = useRef(schedule)
  useEffect(() => {
    const prev = prevScheduleRef.current
    prevScheduleRef.current = schedule
    if (!joinedScheduled) return
    const where = seaPlace(schedule.port, schedule.point)
    if (schedule.phase === 'surfacing' && prev.phase === 'surfacing' && prev.remainingInPhase > 60_000 && schedule.remainingInPhase <= 60_000) {
      void notify('まもなく潜航（1分前）', `${formatClockTime(schedule.diveStartsAt)} ・ ${where}`)
    } else if (prev.phase === 'surfacing' && schedule.phase === 'diving') {
      void notify('潜航開始', where)
    } else if (prev.phase === 'diving' && schedule.phase === 'surfacing') {
      void notify('海底に着きました', `次の潜航 ${formatClockTime(schedule.diveStartsAt)}`)
    }
  }, [joinedScheduled, notify, schedule])

  // タブの名前に、いまの様子を出す（深さの数字も、残り時間も出さない）
  const defaultTitleRef = useRef<string | null>(null)
  useEffect(() => {
    if (defaultTitleRef.current == null) defaultTitleRef.current = document.title
    let prefix: string | null = null
    if (scheduledWaiting) {
      prefix = `(水面) 次の潜航 ${formatClockTime(schedule.diveStartsAt)}`
    } else if (depthMeters != null) {
      prefix = sessionPhase === 'diving' ? '(潜航中)' : '(海底)'
    }
    document.title = prefix ? `${prefix} · ${SITE_NAME}` : defaultTitleRef.current
  })

  const leaveLanding = useCallback(() => {
    setBeaconLeaving(true)
    void audio.resume()
    triggerResonance(0.22)
    window.setTimeout(() => setBeaconMounted(false), 650)
  }, [audio, triggerResonance])

  // 潜る。潜航中なら途中から入り、休みのあいだなら水面で次の回を待つ
  const handleJoinScheduled = useCallback(() => {
    if (hasDescended || scheduledWaiting) return
    leaveLanding()
    if (getScheduleState().phase === 'diving') {
      setHasDescended(true)
      beginDescent()
      startDiveMoment()
    } else {
      setScheduledWaiting(true)
    }
  }, [beginDescent, hasDescended, leaveLanding, scheduledWaiting, startDiveMoment])

  // 水面で待っている人は、潜航の時刻になったら全員一斉に沈み始める
  useEffect(() => {
    if (!scheduledWaiting || schedule.phase !== 'diving') return
    setScheduledWaiting(false)
    setHasDescended(true)
    beginDescent()
    startDiveMoment()
    triggerResonance(0.5)
  }, [beginDescent, schedule.phase, scheduledWaiting, startDiveMoment, triggerResonance])

  if (isSeedLoading || !selfId) {
    return (
       <main className="scene-root" style={{ background: '#02050a' }}>
         <div className="font-mincho" style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', color: 'rgba(255,255,255,0.4)', fontSize: 12, letterSpacing: '0.1em' }}>
           海とつないでいます
         </div>
       </main>
    )
  }

  return (
    <main className="scene-root" style={{ background: '#02050a' }}>
      <style>{hudStyles}</style>

      <div style={{ position: 'absolute', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 0 }}>
        <DeepSeaCanvas
          progress={progress}
          windSpeed={windSpeed}
          rainAmount={rainAmount}
          clouds={clouds}
          resonancePulse={resonancePulse}
          resonanceEnergy={resonanceEnergy}
          descent={descent}
          temp={surfaceTemp}
          isSuspended={!audio.running}
          sessionPhase={sessionPhase}
          surfaceOutro={surfaceOutro}
          snowAmount={snowAmount}
          fog={fog}
          sunAltitude={sunAltitude}
          seaReady={Boolean(seaNow) && !loading}
          sunAzimuth={sun?.azimuth ?? 180}
          atSurface={beaconMounted || scheduledWaiting}
          divePulse={divePulse}
          windDeg={data?.windDeg ?? 0}
          moonAltitude={moon?.altitude ?? -90}
          moonAzimuth={moon?.azimuth ?? 90}
          moonIllumination={moon?.illumination ?? 0}
          moonSide={moonSide}
          moonPoleAltitude={moon?.poleAltitude ?? 90}
          moonPoleAzimuth={moon?.poleAzimuth ?? 0}
          seaName={currentPortName}
          light={honestLight}
          surfaceLightLevel={surfaceLightLevel}
          seaColour={seaColour}
          sonar={sonar}
          depthM={depthMeters}
          sinkSpeed={sinkSpeed}
          landing={landing}
        />
      </div>

      {/* 海底での休みの最後に暗くなり、次の潜航が始まると、次の海の水面から明けていく */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed', inset: 0, zIndex: 1, background: '#000', pointerEvents: 'none',
          opacity: nextDiveFade,
          transition: nextDiveFade > 0 ? 'opacity 1s linear' : 'opacity 3s ease',
        }}
      />

      <div className="scene-vignette" />

      <div className="fathom-logo">
        M I N A S O K O
      </div>

      {beaconMounted ? (
        <EntranceStage
          schedule={schedule}
          seaWord={seaWord}
          moonWord={moonWord}
          onJoin={handleJoinScheduled}
          isLeaving={beaconLeaving}
        />
      ) : null}

      <div className="hud-overlay" style={{ position: 'absolute', inset: 0, zIndex: 50, pointerEvents: 'none' }}>

        {scheduledWaiting ? (
          <div className="surface-panel" style={{ pointerEvents: 'auto' }}>
            <div className="scheduled-clock">
              次は {formatClockTime(schedule.diveStartsAt)}
            </div>
            <button type="button" className="hud-btn landing-link-quiet" style={{ marginTop: 24 }} onClick={leaveDive}>
              <span className="font-mincho">入口へ戻る</span>
            </button>
          </div>
        ) : null}

        {hasDescended && settled && sessionPhase === 'interval' ? (
          <div className="surface-panel is-lower" style={{ opacity: 1, transition: 'opacity 3s ease' }}>
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255, 255, 255,0.85)' }}>
              しばらく、何もしなくていい時間です。
            </p>
            {/* 休みの残り時間は出さない。次に潜り始める時刻と海だけ */}
            <div className="font-mincho" style={{ marginTop: 16, fontSize: 12, opacity: 0.6 }}>
              <span className="phrase">次は {formatClockTime(schedule.diveStartsAt)}、</span><SeaPlaceText parts={seaPlaceParts(schedule.port, schedule.point)} after="へ。" />
            </div>
            <div style={{ pointerEvents: 'auto', display: 'inline-block', marginTop: 20 }}>{notifyToggle}</div>
          </div>
        ) : null}

        {hasDescended && settled ? (
          <>
            {/* 真下の海底までの距離を、音で測る帯（数字は出さない） */}
            {sonar ? (
              <div className={`hud-bottom-left ${visibilityClass(settled, 2)}`}>
                <EchoStrip
                  startsAt={sea.startsAt}
                  diveMs={SCHEDULED_DIVE_MS}
                  seabedM={sea.seabedDepth}
                  intervalMs={pingMs}
                />
              </div>
            ) : null}

            <div className={`hud-bottom-right ${visibilityClass(settled, 4)}`}>
              {/* 海の時計は止まらないので、一時停止は置かない。電話などで音が止まったときだけ再開を出す */}
              {!audio.running ? (
                <button type="button" className="hud-btn landing-link" onClick={() => { beginDescent(); void audio.resume(); triggerResonance(0.18) }}>
                  <span className="font-mincho">音を再開する</span>
                </button>
              ) : null}
              <button type="button" className="hud-btn landing-link-quiet" onClick={leaveDive}>
                <span className="font-mincho">{sessionPhase === 'diving' ? '浮上する' : '終わる'}</span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </main>
  )
}
