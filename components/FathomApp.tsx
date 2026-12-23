'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DIVE_MOMENT_SECONDS, EMERGE_SECONDS, ENTRY_AT } from '@/components/scene/SurfaceView'
import { emitSeaEvent } from '@/lib/scene/seaEvents'
import { SurfaceControl } from '@/components/SurfaceControl'
import { DeepSeaCanvas } from '@/components/scene/DeepSeaCanvas'
import { DEFAULT_MASTER_VOLUME, useDeepSeaAudio } from '@/hooks/useDeepSeaAudio'
import { useWeather } from '@/hooks/useWeather'
import { seaPlace, seaPlaceParts } from '@/lib/scene/seaPlace'
import { seaCondition } from '@/lib/weather/seaCondition'
import { sunPosition } from '@/lib/weather/sun'
import { moonState } from '@/lib/weather/moon'
import { useFathomDescent } from '@/hooks/useFathomDescent'

import type { FathomPort } from '@/lib/scene/ports'
import { underwaterLight } from '@/lib/scene/light'
import { loadSeaColour, type SeaColour } from '@/lib/scene/seaColour'
import { SITE_NAME } from '@/lib/site'
import { setNowPlaying } from '@/lib/audio/backgroundPlayback'
import { useOwnDive, type OwnDive } from '@/hooks/useOwnDive'
import { useDiveLog } from '@/hooks/useDiveLog'
import { useDiveNotifications, type NotificationState } from '@/hooks/useDiveNotifications'
import { useOpenedFromPush, usePushReminder } from '@/hooks/usePushReminder'
import { ReminderControl } from '@/components/ReminderControl'
import { PUSH_PUBLIC_KEY } from '@/lib/push/shared'
import { useSelfSeed } from '@/hooks/useSelfSeed'

// 海底のことばは、着いてから 5 分で消える。そのあとは、浮上するまで何も出さない
const SEABED_WORDS_MS = 5 * 60 * 1000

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

  /* 潜っているあいだの「浮上する」。入口の「潜る」と同じ書体・大きさ・高さ。ふだんは見えない */
  .surface-control {
    position: absolute; left: 0; width: 100%;
    /* iPhone では 100vh がバーの下まで含むので、見えている高さ（100dvh）から数える */
    bottom: calc(100vh - 100dvh + 16dvh);
    display: flex; flex-direction: column; align-items: center;
    opacity: 0; pointer-events: none; transition: opacity 2.5s ease;
  }
  .surface-control.is-shown, .surface-control:has(:focus-visible) { opacity: 1; pointer-events: auto; transition-duration: 1.5s; }
  /* 暗い海の中で、文字だけが手前に浮かないよう、まわりの雪に近い淡さにする */
  .surface-control .surface-button { padding: 14px 44px; text-transform: none; color: rgba(255, 255, 255, 0.55); text-shadow: none; }
  .surface-control .surface-button:focus-visible { color: rgba(255, 255, 255, 0.88); }
  @media (hover: hover) { .surface-control .surface-button:hover { color: rgba(255, 255, 255, 0.88); } }
  .surface-control:not(.is-shown):not(:has(:focus-visible)) .surface-button { pointer-events: none; }
  .surface-control .descend-word { font-size: 20px; letter-spacing: 0.4em; margin-right: -0.4em; }
  .surface-control .surface-resume { position: absolute; bottom: 100%; font-size: 13px; text-transform: none; letter-spacing: 0.1em; padding: 12px 16px; }
  body.is-still, body.is-still * { cursor: none !important; }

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

  @media (max-width: 768px) {
    .fathom-logo { font-size: 14px; top: 16px; }
    .landing-stage { padding-top: 48px; }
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

    /* 入口の「潜る」は右の列にあるので、潜航中は高さを合わせず、下の端に置く（海底のことばと重ねない） */
    .surface-control { top: auto !important; bottom: calc(100vh - 100dvh + 16px) !important; }
    .surface-panel, .surface-panel.is-lower { top: 46%; }
    .surface-panel-text { font-size: 13px; line-height: 1.8; }
  }

`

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

// 入口。画面いっぱいに、いま月が選んでいる海の海面を見せる。
// ことばは 2 文と「潜る」だけ：どの海か、その海の天気と月（docs/ui-words.md）。人数は出さない
function EntranceStage({ sea, seaWord, moonWord, onDive, isLeaving }: {
  sea: OwnDive['sea']
  /** その海のいまの天気のことば。新しい天気を受け取るまでは null */
  seaWord: string | null
  /** 「月が昇る。」「月が昇ったところ。」。分からないときは null */
  moonWord: string | null
  /** 押した「潜る」を渡す（「浮上する」を同じ高さに出すため） */
  onDive: (button: HTMLElement) => void
  isLeaving: boolean
}) {
  return (
    <div aria-hidden={isLeaving} className="landing-stage sea-landing" style={{ opacity: isLeaving ? 0 : 1 }}>
      <div className="nightly font-mincho">
        <div className="nightly-title">
          <span className="phrase">いま、</span><SeaPlaceText parts={seaPlaceParts(sea.port, sea.point)} after="。" />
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
          onClick={(e) => onDive(e.currentTarget)}
          disabled={isLeaving}
        >
          <span className="descend-word font-mincho">潜る</span>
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
        {state === 'on' ? '[ 着底の通知：オン ]' : '[ 海底に着いたら知らせる ]'}
      </span>
    </button>
  )
}

export function FathomApp() {
  const [resonancePulse, setResonancePulse] = useState(0)
  const [resonanceEnergy, setResonanceEnergy] = useState(0.14)

  const [beaconLeaving, setBeaconLeaving] = useState(false)
  const [beaconMounted, setBeaconMounted] = useState(true)

  // 匿名の座標。潜航の記録（検証用の数字）と、通知の登録にだけ使う。画面には出さない
  const { seed: selfId, isLoading: isSeedLoading } = useSelfSeed()

  const descentCtl = useFathomDescent({ durationMs: 8000 })
  const { descent, phase, begin: beginDescent } = descentCtl
  const settled = descent >= 1

  // 潜る海は、開いた時刻の月が選ぶ。「潜る」を押すと、その海の水面から沈み始め、浮上するまでその海に居る
  const dive = useOwnDive()
  const { sea, startedAt } = dive
  const hasDescended = startedAt != null
  const onSeabed = settled && dive.phase === 'seabed'
  const rising = dive.phase === 'rising'
  const divePoint = sea.point
  const weatherName = `${sea.port.name} offshore`
  const { data, loading } = useWeather(weatherName, divePoint, dive.weatherAt)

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

  // その海の、月の出。入口で「月が昇る。」「月が昇ったところ。」と言う
  const moonriseOffsetMin = sea.moonriseOffsetMin
  const minuteNow = Math.floor(Date.now() / 60_000) * 60_000
  const moonriseInMin = moonriseOffsetMin == null ? null : moonriseOffsetMin - (minuteNow - dive.chosenAt) / 60_000
  // 長く潜って戻ってきたときは、もう「昇ったところ」ではないので、月のことは言わない
  const moonWord = moonriseInMin == null || (dive.surfacedAt != null && moonriseInMin < -60) ? null
    : moonriseInMin >= 0 ? '月が昇る。' : '月が昇ったところ。'

  // 窓と光に使う、その海の空。1 分ごとに計算し直せば十分
  const sun = data ? sunPosition(minuteNow, data.coord.lat, data.coord.lon) : null
  const sunAltitude = sun?.altitude ?? 0
  const moon = data ? moonState(minuteNow, data.coord.lat, data.coord.lon) : null
  // 北半球では満ちていく月の右側が光る（南半球では逆）
  const moonSide = moon ? (moon.waxing ? 1 : -1) * ((data?.coord.lat ?? 0) >= 0 ? 1 : -1) : 1
  // 視程 10km で霧なし、500m 以下でいちばん濃い
  const fog = data?.visibility != null ? Math.max(0, Math.min(1, (10_000 - data.visibility) / 9_500)) : 0

  // 海底までの進み具合 0..1（音の流れに使う）
  const diveFraction = dive.fraction
  // 景色と音に渡す、海底までのどこにいるか（水に入るまでは 0、入った所が 0.18、海底が 1）
  const progress = !hasDescended || !settled ? 0 : 0.18 + 0.82 * (dive.depthM / sea.seabedDepth)
  // 海底に着いて終わるので、最後に水面の光へ戻る演出はしない
  const surfaceOutro = 0
  // いま居る海の、いまの水深（m）。潜っている人だけ。画面には数字で出さない（光の暗さで分かる）
  const depthMeters = hasDescended ? dive.depthM : null
  // いまの沈む速さ（m/秒）。雪は、この速さで上へ流れて見える（海底では 0）
  const sinkSpeed = dive.speed
  // 着地の進み具合 0..1（最後の 1 分で 0 → 1、海底では 1）。見ている向きを、真下から前へ上げていく
  const landing = dive.landing
  // その点の、いまの月のふだんの海の色と植物プランクトンの量（人工衛星で測った 10 年平均）
  const colourMonth = new Date(dive.chosenAt).getUTCMonth() + 1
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
  const seabedWords = dive.onSeabedMs < SEABED_WORDS_MS
  // 水面のすぐ下の光の明るさ（水の中の背景の明るさを、ここからの比で決める）
  const surfaceLightLevel = data
    ? underwaterLight({ sunAltitude, moonAltitude: moon?.altitude ?? -90, moonIllumination: moon?.illumination ?? 0, clouds }, 0, seaColour?.chlorophyll).level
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
    // 海底に居るあいだは、静かなまま
    resting: onSeabed,
    // 海底へ降りて、そのまま海底で過ごす（水面へ浮かぶ音の流れにしない）
    onSeabed: true,
    focusMix: true,
    diveFraction,
    // ピンクノイズと、その海の風・雨・雪だけ（2026-12-23 に聴き比べて決めた）
    plain: true,
    seaName: sea.port.name,
    harmonyEpoch: startedAt ?? dive.chosenAt,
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

  // 浮上する。数秒かけて明るくなり、潜ったのと同じ海の水面に出る。
  // 水面を抜けると、その海の音がゆっくり引き、入口のことばが戻る
  const [surfacePulse, setSurfacePulse] = useState(0)
  const [riseSeconds, setRiseSeconds] = useState(6)
  const riseTimersRef = useRef<number[]>([])
  const clearRiseTimers = useCallback(() => {
    riseTimersRef.current.forEach((id) => window.clearTimeout(id))
    riseTimersRef.current = []
  }, [])
  useEffect(() => clearRiseTimers, [clearRiseTimers])
  const leaveDive = () => {
    if (rising || !hasDescended) return
    const ms = dive.rise()
    setRiseSeconds(ms / 1000)
    setSurfacePulse((p) => p + 1)
    clearRiseTimers()
    const later = (at: number, run: () => void) => riseTimersRef.current.push(window.setTimeout(run, at))
    if (audio.running) later(ms - 900, () => audio.triggerSurfacing())
    later(ms + 1500, () => setVolume(0, 1.6))
    later(ms + 9500, () => void audio.suspend())
  }
  // 水面を抜けたら、入口の画面を戻す（ことばは、目の高さが戻ってから）
  const { surfacedAt } = dive
  const { reset: resetDescent } = descentCtl
  useEffect(() => {
    if (surfacedAt == null) return
    resetDescent()
    setBeaconLeaving(true)
    setBeaconMounted(true)
    const id = window.setTimeout(() => setBeaconLeaving(false), EMERGE_SECONDS * 1000)
    return () => window.clearTimeout(id)
  }, [resetDescent, surfacedAt])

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

  // 海底に着いた瞬間
  useEffect(() => {
    if (onSeabed) triggerResonance(0.8)
  }, [onSeabed, triggerResonance])

  const currentPortName = sea.port.name
  const currentPortLabel = sea.port.label

  // ロック画面に、いま潜っている海と、その海の様子を出す（「小笠原諸島から西へ 620 km の海 — いま穏やか」）。
  // 海を切り替えた直後は、新しい天気が届くまで海の名前だけにする（前の海の天気を出さない）。数字は出さない
  const nowPlayingPlace = currentPortLabel ? seaPlace(sea.port, sea.point) : SITE_NAME
  const nowPlayingTitle = seaWord ? `${nowPlayingPlace} — いま${seaWord}` : nowPlayingPlace
  const nowPlayingAlbum = onSeabed ? '海底' : '潜航'
  useEffect(() => {
    if (audio.running) setNowPlaying({ title: nowPlayingTitle, album: nowPlayingAlbum })
  }, [audio.running, nowPlayingTitle, nowPlayingAlbum])

  // 潜航 1 回ごとの記録（検証用の数字。画面には出さず、アプリの動きも変えない）
  const openedFromPush = useOpenedFromPush()
  // 時刻表はないので slotStart は空。mode の値は、データベースの制約に合わせて前のまま（docs/metrics.md）
  useDiveLog(hasDescended && settled && !onSeabed && !rising, {
    seed: selfId,
    mode: 'scheduled',
    port: currentPortName,
    slotStart: null,
    source: openedFromPush ? 'push' : null,
    // 海底に着いたら「最後まで潜った」。途中で浮上したら、そうは数えない
    completed: onSeabed,
  })

  // タブが裏にあるとき用の通知。海底に着いたことだけを知らせる（数字は出さない）
  const notifications = useDiveNotifications()
  const { notify } = notifications
  // 毎日の潜航通知。オンにすると、タブが裏にあるときの通知も一緒にオンになる
  const reminder = usePushReminder({ seed: selfId, onEnabled: notifications.enable, onDisabled: notifications.disable })
  // 通知の時刻を選ぶところの初期値（その人の時計で 22:00。ほかの時刻にも変えられる）
  const reminderSuggestion = 22 * 60
  // 鍵が未設定のあいだは、今までのタブ内の通知だけを出す
  const notifyToggle = PUSH_PUBLIC_KEY ? (
    <ReminderControl reminder={reminder} suggestedMinute={reminderSuggestion} />
  ) : (
    <NotifyToggle state={notifications.state} onEnable={() => void notifications.enable()} onDisable={notifications.disable} />
  )
  useEffect(() => {
    if (onSeabed) void notify('海底に着きました', nowPlayingPlace)
    // 着いたときに 1 回だけ。海は、潜っているあいだ替わらない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSeabed])

  // タブの名前に、いまの様子を出す（深さの数字も、残り時間も出さない）
  const defaultTitleRef = useRef<string | null>(null)
  useEffect(() => {
    if (defaultTitleRef.current == null) defaultTitleRef.current = document.title
    const prefix = depthMeters == null || rising ? null : onSeabed ? '(海底)' : '(潜航中)'
    document.title = prefix ? `${prefix} · ${SITE_NAME}` : defaultTitleRef.current
  })

  const leaveLanding = useCallback(() => {
    setBeaconLeaving(true)
    void audio.resume()
    triggerResonance(0.22)
    window.setTimeout(() => setBeaconMounted(false), 650)
  }, [audio, triggerResonance])

  // 潜る。いつ押しても、その海の水面から沈み始める
  const { start: startDive } = dive
  const [beaconTop, setBeaconTop] = useState<number | null>(null)
  const hudRef = useRef<HTMLDivElement>(null)
  const handleDive = useCallback((button: HTMLElement) => {
    if (hasDescended) return
    // 浮上のあとの、音が引いていく途中でも潜れるように
    clearRiseTimers()
    setVolume(DEFAULT_MASTER_VOLUME, 0.3)
    setBeaconTop(button.getBoundingClientRect().top - (hudRef.current?.getBoundingClientRect().top ?? 0))
    leaveLanding()
    startDive()
    beginDescent()
    startDiveMoment()
  }, [beginDescent, clearRiseTimers, hasDescended, leaveLanding, setVolume, startDive, startDiveMoment])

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
          surfaceOutro={surfaceOutro}
          snowAmount={snowAmount}
          fog={fog}
          sunAltitude={sunAltitude}
          seaReady={Boolean(seaNow) && !loading}
          sunAzimuth={sun?.azimuth ?? 180}
          atSurface={beaconMounted}
          divePulse={divePulse}
          surfacePulse={surfacePulse}
          riseSeconds={riseSeconds}
          riseSpeed={dive.riseSpeed}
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
          seabed={hasDescended ? { depthM: sea.seabedDepth, pointIndex: sea.pointIndex } : null}
          depthM={depthMeters}
          sinkSpeed={sinkSpeed}
          landing={landing}
        />
      </div>

      <div className="scene-vignette" />

      {/* 題字は入口だけ。潜っているあいだの画面は、海だけにする */}
      <div className="fathom-logo" style={{ opacity: hasDescended ? 0 : 1 }}>
        M I N A S O K O
      </div>

      {beaconMounted ? (
        <EntranceStage
          sea={sea}
          seaWord={seaWord}
          moonWord={moonWord}
          onDive={handleDive}
          isLeaving={beaconLeaving}
        />
      ) : null}

      <div ref={hudRef} className="hud-overlay" style={{ position: 'absolute', inset: 0, zIndex: 50, pointerEvents: 'none' }}>

        {onSeabed || rising ? (
          <div
            className="surface-panel is-lower"
            style={{
              opacity: onSeabed && seabedWords ? 1 : 0,
              visibility: onSeabed && seabedWords ? 'visible' : 'hidden',
              transition: 'opacity 3s ease, visibility 3s',
            }}
          >
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255, 255, 255,0.85)' }}>
              しばらく、何もしなくていい時間です。
            </p>
            <div style={{ pointerEvents: 'auto', display: 'inline-block', marginTop: 20 }}>{notifyToggle}</div>
          </div>
        ) : null}

        {/* 海の時計は止まらないので、一時停止は置かない。電話などで音が止まったときだけ「音を再開する」を出す */}
        {hasDescended && settled ? (
          <SurfaceControl
            topPx={beaconTop}
            leaving={rising}
            audioRunning={audio.running}
            onSurface={leaveDive}
            onResumeAudio={() => { beginDescent(); void audio.resume(); triggerResonance(0.18) }}
          />
        ) : null}
      </div>
    </main>
  )
}
