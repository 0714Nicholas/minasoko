'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DIVE_MOMENT_SECONDS, EMERGE_SECONDS, ENTRY_AT } from '@/components/scene/SurfaceView'
import { RISE_SOUND_LEAD, SURFACE_SECONDS } from '@/lib/audio/passageSound'
import { Opening } from '@/components/Opening'
import { EntranceCue } from '@/components/EntranceCue'
import { SLEEP_MINUTES, SurfaceControl } from '@/components/SurfaceControl'
import { DeepSeaCanvas } from '@/components/scene/DeepSeaCanvas'
import { DEFAULT_MASTER_VOLUME, useDeepSeaAudio } from '@/hooks/useDeepSeaAudio'
import { useWeather } from '@/hooks/useWeather'
import { eclipseChange, eclipseWord as eclipseWordFor } from '@/lib/scene/eclipseWord'
import { showerWord as showerWordFor } from '@/lib/scene/meteors'
import { CLOUDY, moonHidden, moonWord as moonWordFor } from '@/lib/scene/moonWord'
import { moonChange, weatherChange } from '@/lib/scene/seaChange'
import { seaPlace, seaPlaceParts } from '@/lib/scene/seaPlace'
import { rememberShownSea } from '@/lib/scene/shownSea'
import { seaCondition, type WeatherInput } from '@/lib/weather/seaCondition'
import { sunPosition } from '@/lib/weather/sun'
import { moonState } from '@/lib/weather/moon'
import { lunarEclipse, solarEclipse } from '@/lib/weather/eclipse'
import { useFathomDescent } from '@/hooks/useFathomDescent'

import type { FathomPort } from '@/lib/scene/ports'
import { underwaterLight } from '@/lib/scene/light'
import { loadSeaColour, type SeaColour } from '@/lib/scene/seaColour'
import { SITE_NAME } from '@/lib/site'
import { restartLockScreenClock, setLockScreenTime, setNowPlaying } from '@/lib/audio/backgroundPlayback'
import { useOwnDive, type OwnDive } from '@/hooks/useOwnDive'
import { useDiveLog } from '@/hooks/useDiveLog'
import { useDiveNotifications } from '@/hooks/useDiveNotifications'
import { useOpening } from '@/hooks/useOpening'
import { useOpenedFromPush } from '@/hooks/usePushReminder'
import { useSelfSeed } from '@/hooks/useSelfSeed'

// 海底のことばは、着いてから 5 分で消える。そのあとは、浮上するまで何も出さない
const SEABED_WORDS_MS = 5 * 60 * 1000
// 入口で海が替わったあと、天気が届かなくても、これだけ待ったらことばを出す
const WORDS_WAIT_MS = 4000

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

  /* 潜っているあいだの「浮上する」。入口の「潜る」と同じ書体・大きさ・高さ。ふだんは見えない */
  .surface-control {
    position: absolute; left: 0; width: 100%;
    /* iPhone では 100vh がバーの下まで含むので、見えている高さ（100dvh）から数える */
    bottom: calc(100vh - 100dvh + 16dvh);
    display: flex; flex-direction: column; align-items: center;
    opacity: 0; pointer-events: none; transition: opacity 2.5s ease;
  }
  /* 潜り始めの数秒だけ、「浮上する」が出る所に、出し方を書いておく */
  .surface-hint {
    position: absolute; left: 0; width: 100%; bottom: calc(100vh - 100dvh + 18dvh); margin: 0; padding: 0 20px;
    text-align: center; font-size: 13px; line-height: 1.8; letter-spacing: 0.08em; color: rgba(255, 255, 255, 0.62);
    opacity: 0; transition: opacity 2s ease; pointer-events: none;
  }
  .surface-hint.is-shown { opacity: 1; }
  .surface-control.is-shown, .surface-control:has(:focus-visible) { opacity: 1; pointer-events: auto; transition-duration: 1.5s; }
  /* 暗い海の中で、文字だけが手前に浮かないよう、まわりの雪に近い淡さにする */
  .surface-control .surface-button { padding: 14px 44px; text-transform: none; color: rgba(255, 255, 255, 0.55); text-shadow: none; }
  .surface-control .surface-button:focus-visible { color: rgba(255, 255, 255, 0.88); }
  @media (hover: hover) { .surface-control .surface-button:hover { color: rgba(255, 255, 255, 0.88); } }
  .surface-control .descend-word { font-size: 20px; letter-spacing: 0.4em; margin-right: -0.4em; }
  .surface-control .surface-resume { font-size: 13px; text-transform: none; letter-spacing: 0.1em; padding: 12px 16px; }
  /* 「浮上する」の上：潜り始めてからの時間。下：時間を決めたい人のための小さな入口 */
  .surface-above { position: absolute; bottom: 100%; display: flex; flex-direction: column; align-items: center; }
  .surface-time { margin: 0 0 6px; font-size: 14px; letter-spacing: 0.12em; color: rgba(255, 255, 255, 0.62); font-variant-numeric: tabular-nums; }
  .surface-cue, .surface-cue-choices { font-size: 13px; letter-spacing: 0.1em; color: rgba(255, 255, 255, 0.62); text-align: center; }
  .surface-cue { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; }
  .surface-cue-choices p { margin: 8px 0 4px; }
  .surface-cue-choices div { display: flex; justify-content: center; }
  .surface-cue-choices button.surface-sleep { padding: 8px 14px; font-size: 13px; }
  .surface-cue button, .surface-cue-choices button {
    min-height: 44px; min-width: 44px; padding: 8px 14px; border: none; background: none; cursor: pointer;
    font: inherit; letter-spacing: inherit; color: inherit; outline: none;
  }
  .surface-cue-choices button { padding: 8px 18px; font-size: 17px; color: rgba(255, 255, 255, 0.62); }
  .surface-cue button:focus-visible, .surface-cue-choices button:focus-visible { color: rgba(255, 255, 255, 0.88); text-decoration: underline; text-underline-offset: 6px; }
  @media (hover: hover) { .surface-cue button:hover, .surface-cue-choices button:hover { color: rgba(255, 255, 255, 0.88); } }
  .surface-control:not(.is-shown):not(:has(:focus-visible)) button { pointer-events: none; }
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
    padding-top: calc(72px + var(--safe-top));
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

  /* 入口：今夜の約束 → いまの海の窓 → 潜る、の順に縦へ並べる */
  .sea-landing { padding: calc(64px + var(--safe-top)) 0 max(20px, env(safe-area-inset-bottom)); }
  .sea-landing::after { content: none; }
  .nightly { flex-shrink: 0; padding: 0 20px; text-align: center; pointer-events: auto; text-shadow: 0 1px 3px rgba(2, 8, 16, 0.75), 0 0 22px rgba(2, 8, 16, 0.85); }
  .phrase { display: inline-block; }
  /* 港の名前がいちばん長い「トリスタン・ダ・クーニャから」も、幅 375px の画面で 1 行に収まる大きさ */
  .nightly-title { font-size: clamp(18px, 2.3vh, 24px); line-height: 1.6; letter-spacing: 0.12em; color: #fff; }
  .nightly-sub.is-late { animation: line-in 1.3s ease both; }
  @keyframes line-in { from { opacity: 0; } }
  .nightly-sub { margin-top: 4px; font-size: 13px; color: rgba(255, 255, 255, 0.86); }
  /* 窓は 3D 側で描く。ここは場所を空けるだけ */
  .window-slot { flex: 1 1 0; min-height: 130px; width: 100%; max-width: 600px; margin: 14px 0; }
  .sea-landing .landing-inner { gap: 0; }
  .sea-landing .descend-beacon { margin: 8px 0 2px; padding: 14px 44px; text-transform: none; }
  .sea-landing .descend-word { font-size: 20px; letter-spacing: 0.4em; margin-right: -0.4em; }
  .sea-landing .landing-link { position: relative; margin-top: 14px; font-size: 11px; text-transform: none; }
  /* 指で押しやすいように、見た目を変えずに、押せる範囲だけを 44px の高さに広げる（下の OpenWeather の文字にはかからない） */
  .sea-landing .landing-link::before { content: ''; position: absolute; inset: -12px -14px -8px; }
  /* 「潜る」の下：潜る前に時間を決めたい人のための行。中身が替わっても「潜る」が動かないように、高さは同じにしておく。
     押せる範囲は上下 44px で、下のリンクの範囲と重ならない */
  .entrance-cue { min-height: 44px; margin: 0 -24px -2px; font-size: 12px; letter-spacing: 0.08em; color: rgba(255, 255, 255, 0.72); text-shadow: 0 1px 3px rgba(2, 8, 16, 0.75), 0 0 22px rgba(2, 8, 16, 0.85); }
  .entrance-cue > div { display: flex; align-items: center; justify-content: center; animation: line-in 0.5s ease both; }
  .entrance-cue span { text-align: center; }
  .entrance-cue button { min-height: 44px; min-width: 44px; padding: 0 14px; border: none; background: none; cursor: pointer; font: inherit; letter-spacing: inherit; color: inherit; text-shadow: inherit; outline: none; }
  .entrance-cue [role='group'] button { font-size: 14px; color: rgba(255, 255, 255, 0.86); }
  .entrance-cue button:focus-visible { color: #fff; text-decoration: underline; text-underline-offset: 6px; }
  @media (hover: hover) { .entrance-cue button:hover { color: #fff; } }
  .data-credit { margin: 12px 0 0; font-size: 10px; letter-spacing: 0.04em; color: rgba(255, 255, 255, 0.58); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }
  .data-credit a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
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

  @media (max-width: 768px) {
    .landing-stage { padding-top: calc(48px + var(--safe-top)); }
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
    .landing-stage {
      --landing-gap-xs: 8px;
      --landing-gap-s: 6px;
      --landing-gap-m: 10px;
      --landing-gap-l: 12px;
      padding-top: calc(44px + var(--safe-top));
    }
    .landing-stage::after { min-height: 10px; }
    .sea-landing { padding-top: calc(42px + var(--safe-top)); padding-bottom: max(10px, env(safe-area-inset-bottom)); }
    .nightly-title { font-size: 18px; line-height: 1.4; }
    .nightly-sub { font-size: 11px; }
    .window-slot { min-height: 110px; margin: 6px 0; }
    .sea-landing .descend-beacon { margin: 2px 0 0; padding: 10px 36px; }
    .sea-landing .landing-link { margin-top: 4px; }
    .entrance-cue { margin-bottom: 10px; }
    .sea-landing .landing-link::before { inset: -14px -14px -5px; }
    .data-credit { margin-top: 6px; }
  }

  /* 横向きの短い画面では、操作を左右の2列に分ける */
  @media (max-height: 500px) and (orientation: landscape) {
    .landing-stage { padding-top: calc(36px + var(--safe-top)); }
    .landing-inner { flex-direction: row; justify-content: center; gap: 40px; max-width: 760px; }
    .sea-landing { display: grid; grid-template-columns: minmax(286px, 1fr) minmax(20px, 34vw) minmax(200px, 1fr); align-items: center; padding: calc(34px + var(--safe-top)) max(16px, var(--safe-right)) max(10px, env(safe-area-inset-bottom)) max(16px, var(--safe-left)); }
    /* いちばん長い港の名前が、途中で折れないようにする */
    .nightly { padding: 0; }
    .sea-landing .window-slot { height: 100%; margin: 0; }
    .sea-landing .landing-inner { flex-direction: column; padding: 0; }
    .entrance-cue { margin-inline: 0; }
    .entrance-cue button { padding-inline: 10px; white-space: nowrap; }

    /* 入口の「潜る」は右の列にあるので、潜航中は高さを合わせず、下の端に置く（海底のことばと重ねない） */
    .surface-control { top: auto !important; bottom: calc(100vh - 100dvh + max(16px, env(safe-area-inset-bottom))) !important; }
    .surface-panel, .surface-panel.is-lower { top: 46%; }
    .surface-panel-text { font-size: 13px; line-height: 1.8; }
  }

`

// 海の名前を、折り返してよい所（「与那国から」のあと）で分けて書く
function SeaPlaceText({ parts, after = '' }: { parts: [string, string], after?: string }) {
  return <><span className="phrase">{parts[0]}</span><span className="phrase">{parts[1]}{after}</span></>
}

// 天気の出典（OpenWeather の条件で、アプリの見える所に、この文で出すことが求められている）。
// ほかのデータの出典は、「このアプリについて」のページ（/rules）にまとめて書く
function DataCredit() {
  return (
    <p className="data-credit">
      Weather data provided by <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">OpenWeather</a>
    </p>
  )
}

// 入口で待つあいだに海が替わるとき、消しておくもの。
// slow：ことばと景色。now：同じだが、ゆっくりではなくすぐに消す。words：ことばだけ（同じ場所がまた当たったとき）
type Away = 'slow' | 'now' | 'words' | null

// 入口。画面いっぱいに、いま月が選んでいる海の海面を見せる。
// 見れば分かることは言葉にしない。書くのは、どの海か、その海の月、「潜る」と「時間を決める」だけ（docs/rules-draft.md）
function EntranceStage({ sea, chosenAt, seaLine, moonLine, cueMinutes, onChooseCue, onDive, isLeaving, isCovered, away }: {
  sea: OwnDive['sea']
  /** その海を選んだ時刻。「データの出典」に、同じ海の緯度と経度を出すために渡す */
  chosenAt: number
  /** 浮上したあとに、潜っている間に変わった天気。「雨がやみました」など。いまの天気は見れば分かるので、ふだんは null */
  seaLine: string | null
  /** 「月が昇ったばかりです」「月は雲に隠れています」、浮上したあとは「潜っている間に月が高くなりました」など。日食・月食・流星群のときは、そのこと。天気が届くまでは null */
  moonLine: string | null
  /** 潜ってから何分後に音で知らせるか。決めていなければ null */
  cueMinutes: number | null
  onChooseCue: (minutes: number | null) => void
  /** 押した「潜る」を渡す（「浮上する」を同じ高さに出すため） */
  onDive: (button: HTMLElement) => void
  isLeaving: boolean
  /** 入口の月に隠れているあいだ。見えないボタンを押せないようにする */
  isCovered: boolean
  away: Away
}) {
  // 天気が遅れて、月や天気の行がないまま入口が見えていたら、届いたときに、景色と同じ速さでゆっくり出す
  const hasLine = Boolean(seaLine || moonLine)
  const [lateLine, setLateLine] = useState(false)
  useEffect(() => {
    if (isCovered || away != null) setLateLine(false)
    else if (!hasLine) setLateLine(true)
  }, [away, hasLine, isCovered])
  return (
    <div
      aria-hidden={isLeaving || away != null}
      inert={isCovered || away != null}
      className="landing-stage sea-landing"
      style={{ opacity: isLeaving || away ? 0 : 1, transition: away === 'now' ? 'none' : undefined }}
    >
      <div className="nightly font-mincho">
        <div className="nightly-title">
          <SeaPlaceText parts={seaPlaceParts(sea.port, sea.point)} />
        </div>
        {hasLine ? (
          <div className={`nightly-sub${lateLine ? ' is-late' : ''}`}>
            {moonLine ? <div>{moonLine}</div> : null}
            {seaLine ? <div>{seaLine}</div> : null}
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
        <EntranceCue minutes={cueMinutes} onChoose={onChooseCue} />
        <a className="hud-btn landing-link" href="/rules" onClick={() => rememberShownSea(chosenAt)}><span className="font-mincho">このアプリについて</span></a>
        <DataCredit />
      </div>
    </div>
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
  const { data, loading, error: weatherError } = useWeather(weatherName, divePoint, dive.weatherAt)

  const windSpeed = data?.windSpeed ?? 4.2
  const rainAmount = (data?.rain1h ?? 0) + (data?.rain3h ?? 0)
  const snowAmount = data?.snow1h ?? 0
  const clouds = data?.clouds ?? 42

  const surfaceTemp = data?.temp ?? 15.0

  // いまの海をひとことで（音と同じ基準）。取得できないときに初期値の天気を言葉にしない
  const weatherNow = useMemo<WeatherInput | null>(() => {
    if (!data || data.temp == null) return null
    return { windSpeed, rainAmount, snowAmount, clouds, temp: data.temp }
  }, [clouds, data, rainAmount, snowAmount, windSpeed])
  const seaNow = useMemo(() => (weatherNow ? seaCondition(weatherNow) : null), [weatherNow])
  // 海が切り替わって新しい天気を受け取るまでは、前の海の天気を新しい海の名前で言わない
  const seaWord = loading || !seaNow ? null : seaNow.word

  // その海の月。入口で「月が昇ったばかりです」などと言う。新月のころや雲が多いときは、見えないわけを言う。
  // 雲の量で言葉が変わるので、天気が届くまでは言わない（出した言葉が、遅れて届いた天気で入れ替わらないように）
  // 空は 1 分に 0.25° 回る。水面では 5 秒ごとに少しずつ動かし、月と星が跳んで見えないようにする。水の中では 1 分ごとで足りる
  const skyStep = hasDescended ? 60_000 : 5_000
  const skyNow = Math.floor(Date.now() / skyStep) * skyStep
  const moonHere = moonState(skyNow, divePoint.lat, divePoint.lon)
  const sunUp = sunPosition(skyNow, divePoint.lat, divePoint.lon).altitude > 0
  const moonHiddenWord = moonHidden(moonHere.illumination, sunUp, data?.clouds ?? null)
  // 日食や月食のときと、流星群の夜は、いつもの月の文の代わりに、そのことを言う
  const eclipse = solarEclipse(skyNow, divePoint.lat, divePoint.lon)
  const lunar = lunarEclipse(skyNow, divePoint.lat, divePoint.lon)
  const specialWord = eclipseWordFor(divePoint, skyNow, data?.clouds ?? null) ?? showerWordFor(divePoint, skyNow, data?.clouds ?? null)
  const weatherPending = loading || (!data && !weatherError)
  const moonWord = loading || !data || sea.moonriseOffsetMin == null ? null
    : specialWord ?? moonHiddenWord ?? moonWordFor((skyNow - dive.chosenAt) / 60_000 - sea.moonriseOffsetMin, moonHere.altitude)

  // 潜ったときの時刻と天気。浮上したら、入口の 2 行で、そのあいだに海がどう変わったかを言う。
  // 変わっていなければ、いつもの文のまま。30 分たって海が選び直されたら、もう言わない
  const [divedFrom, setDivedFrom] = useState<{ at: number, weather: WeatherInput | null } | null>(null)
  const back = dive.surfacedAt != null ? divedFrom : null
  const moonChanged = back && dive.surfacedAt != null
    ? eclipseChange(divePoint, back.at, dive.surfacedAt, (data?.clouds ?? 0) < CLOUDY) ?? moonChange(divePoint, back.at, dive.surfacedAt, moonHiddenWord == null)
    : null
  const seaChanged = back?.weather && weatherNow && !loading ? weatherChange(back.weather, weatherNow) : null
  const moonLine = moonChanged ? `潜っている間に${moonChanged}` : moonWord
  const seaLine = seaChanged ? (moonChanged ? seaChanged : `潜っている間に${seaChanged}`) : null

  // 入口で待つあいだに海が替わるときは、ことばを消し、景色を霧に入れてから替えて、新しい海の天気が届いたら出す。
  // 同じ場所がまた当たったときは、景色はそのまま続ける。ことばも、「潜っている間に〜」をやめるときだけ消す
  const leaving: Away = dive.changing !== 'same' ? dive.changing : moonChanged || seaChanged ? 'words' : null
  const [away, setAway] = useState<Away>(leaving)
  useEffect(() => {
    if (leaving) { setAway(leaving); return }
    if (!away) return
    const id = window.setTimeout(() => setAway(null), weatherPending ? WORDS_WAIT_MS : 0)
    return () => window.clearTimeout(id)
  }, [away, leaving, weatherPending])
  const entranceAway = leaving ?? away

  // 窓と光に使う、その海の空
  // 太陽と月の場所は、天気が届いていなくても分かる。天気がないまま潜っても、水の中をその海の昼や夜の明るさにする
  const skyPoint = data?.coord ?? divePoint
  const sun = sunPosition(skyNow, skyPoint.lat, skyPoint.lon)
  const sunAltitude = sun.altitude
  const moon = moonState(skyNow, skyPoint.lat, skyPoint.lon)
  // 北半球では満ちていく月の右側が光る（南半球では逆）
  const moonSide = (moon.waxing ? 1 : -1) * (skyPoint.lat >= 0 ? 1 : -1)
  // 視程 10km で霧なし、500m 以下でいちばん濃い
  const fog = data?.visibility != null ? Math.max(0, Math.min(1, (10_000 - data.visibility) / 9_500)) : 0

  // 日食で隠れずに残っている、太陽の面の割合（ふだんは 1）
  const sunShare = eclipse ? 1 - eclipse.covered : 1
  // 月食のあいだも月に届いている、太陽の光の割合（ふだんは 1）
  const moonLight = lunar?.light ?? 1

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
  const [colourSettled, setColourSettled] = useState(false)
  useEffect(() => {
    setSeaColour(null)
    if (!colourKey) return
    const [name, index, month] = colourKey.split('|')
    let alive = true
    void loadSeaColour(name, Number(index), Number(month)).then((c) => { if (alive) { setSeaColour(c); setColourSettled(true) } })
    return () => { alive = false }
  }, [colourKey])
  // 正直な光：その点の空と、いまの水深と、その海の植物プランクトンの量で決まる
  const honestLight = depthMeters != null
    ? underwaterLight({
      sunAltitude,
      moonAltitude: moon.altitude,
      moonIllumination: moon.illumination,
      clouds,
      sunShare,
      moonLight,
    }, depthMeters, seaColour?.chlorophyll)
    : null
  const seabedWords = dive.onSeabedMs < SEABED_WORDS_MS
  // 水面のすぐ下の光の明るさ（水の中の背景の明るさを、ここからの比で決める）
  const surfaceLightLevel = underwaterLight({ sunAltitude, moonAltitude: moon.altitude, moonIllumination: moon.illumination, clouds, sunShare, moonLight }, 0, seaColour?.chlorophyll).level
  // 画面の端を沈める紺色は、まわりが暗くなるにつれて薄くする。
  // 真っ暗な海では、黒より明るい紺色が端に残って、真ん中を照らす灯りと逆に見えるため（水の中の背景と同じ割合で暗くする）
  const edgeShade = honestLight && surfaceLightLevel > 0
    ? Math.min(1, Math.pow(honestLight.level / surfaceLightLevel, 2.8 / 2.2))
    : 1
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
    sunAltitude,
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

  // 時間を決めたいときだけ：決めた時刻に、音で一度だけ知らせる。知らせるだけで、勝手には浮上しない
  const [cue, setCue] = useState<{ at: number, minutes: number } | null>(null)
  const [cueDone, setCueDone] = useState<number | null>(null)
  const { scheduleCue } = audio
  const setDiveCue = useCallback((minutes: number | null) => {
    const next = minutes == null ? null : { at: Date.now() + minutes * 60_000, minutes }
    setCue(next)
    setCueDone(null)
    scheduleCue(next?.at ?? null)
  }, [scheduleCue])
  // 潜る前に、入口で決めた長さ。「潜る」を押したときから数える。長さは毎回選ぶので、浮上したら忘れる
  const [entranceCue, setEntranceCue] = useState<number | null>(null)
  const cueIsDue = cue != null && !rising && Date.now() >= cue.at

  // 寝るとき：決めた時間をかけて音を消していき、消えたら止める。知らせの音は鳴らさず、浮上もしない
  const [sleep, setSleep] = useState<{ at: number, done: boolean } | null>(null)
  const { scheduleFade, suspend: suspendAudio } = audio
  const setSleepFade = useCallback((on: boolean) => {
    setSleep(on ? { at: Date.now() + SLEEP_MINUTES * 60_000, done: false } : null)
    scheduleFade(on ? SLEEP_MINUTES : null)
  }, [scheduleFade])
  const sleepIsDue = sleep != null && !sleep.done && !rising && Date.now() >= sleep.at
  useEffect(() => {
    if (!sleepIsDue) return
    setSleep((s) => (s ? { ...s, done: true } : s))
    void suspendAudio()
  }, [sleepIsDue, suspendAudio])
  // 消えたあとに音を再開したら、いつもの潜航に戻る
  useEffect(() => {
    if (sleep?.done && audio.running) setSleep(null)
  }, [audio.running, sleep])

  // 浮上する。数秒かけて明るくなり、潜ったのと同じ海の水面に出る。
  // 水面を抜けると、入口のことばが戻る。その海の波と風の音は、1 分ほどかけて消えていく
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
    scheduleCue(null)
    setSleepFade(false)
    const ms = dive.rise()
    setRiseSeconds(ms / 1000)
    setSurfacePulse((p) => p + 1)
    clearRiseTimers()
    const later = (at: number, run: () => void) => riseTimersRef.current.push(window.setTimeout(run, at))
    const outAt = performance.now() + ms
    let waves = false
    if (audio.running) later(ms - RISE_SOUND_LEAD * 1000, () => { waves = audio.triggerRise(outAt) })
    // 波の録音を使えないときは、すぐに音を引かせる
    later(ms + 2500, () => { if (!waves) setVolume(0, 1.6) })
    later(ms + 9500, () => { if (!waves) void audio.suspend() })
    later(ms + (SURFACE_SECONDS + 1.5) * 1000, () => void audio.suspend())
  }
  // 水面を抜けたら、入口の画面を戻す（ことばは、目の高さが戻ってから）
  const { surfacedAt } = dive
  const { reset: resetDescent } = descentCtl
  const wasSurfaced = useRef(false)
  useEffect(() => {
    if (surfacedAt == null) {
      // 目の高さが戻る前に海が選び直された（浮上してすぐ画面を消して、30 分以上たったとき）。ことばを戻しておく
      if (wasSurfaced.current) setBeaconLeaving(false)
      wasSurfaced.current = false
      return
    }
    wasSurfaced.current = true
    setCue(null)
    setCueDone(null)
    setEntranceCue(null)
    resetDescent()
    setBeaconLeaving(true)
    setBeaconMounted(true)
    const id = window.setTimeout(() => setBeaconLeaving(false), EMERGE_SECONDS * 1000)
    return () => window.clearTimeout(id)
  }, [resetDescent, surfacedAt])

  // 水面に出たあとの波の音は、入口の画面を見ているあいだだけ鳴らす。画面を消したり、ほかへ移ったりしたら止めて、戻っても鳴らさない
  const wavesLinger = surfacedAt != null && audio.running
  useEffect(() => {
    if (!wavesLinger) return
    let id: number | undefined
    const hush = () => {
      if (document.visibilityState !== 'hidden' || id != null) return
      setVolume(0, 0.12)
      id = window.setTimeout(() => void suspendAudio(), 600)
    }
    hush()
    document.addEventListener('visibilitychange', hush)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('visibilitychange', hush)
    }
  }, [setVolume, suspendAudio, wavesLinger])

  // 潜っているあいだは、画面が勝手に消えないようにする。寝るときは、スマホの設定どおりに消えてよい
  const keepScreenOn = audio.running && hasDescended && sleep == null
  useEffect(() => {
    const nav = navigator as any
    let wakeLock: any = null
    const requestWakeLock = async () => {
      if ('wakeLock' in nav && keepScreenOn) {
        try { wakeLock = await nav.wakeLock.request('screen') } catch (err: any) {}
      }
    }
    const releaseWakeLock = async () => {
      if (wakeLock !== null) {
        try { await wakeLock.release(); wakeLock = null } catch (err: any) {}
      }
    }
    if (keepScreenOn) { requestWakeLock() } else { releaseWakeLock() }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && keepScreenOn) requestWakeLock()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      releaseWakeLock()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [keepScreenOn])

  const triggerResonance = useCallback((energy: number) => {
    setResonanceEnergy(energy)
    setResonancePulse((p) => p + 1)
  }, [])

  // 潜る瞬間。水に入る時刻に、水の音を合わせる
  const { triggerDive } = audio
  const [divePulse, setDivePulse] = useState(0)
  const startDiveMoment = useCallback(() => {
    setDivePulse((p) => p + 1)
    triggerDive(performance.now() + DIVE_MOMENT_SECONDS * 1000 * ENTRY_AT)
  }, [triggerDive])

  const currentPortName = sea.port.name
  const currentPortLabel = sea.port.label

  // ロック画面に、いま潜っている海と、その海の様子を出す（「小笠原諸島の西の海（いまは穏やかです）」）。
  // 海を切り替えた直後は、新しい天気が届くまで海の名前だけにする（前の海の天気を出さない）。数字は出さない
  const nowPlayingPlace = currentPortLabel ? seaPlace(sea.port, sea.point) : SITE_NAME
  const nowPlayingTitle = seaWord ? `${nowPlayingPlace}（いまは${seaWord}）` : nowPlayingPlace
  const nowPlayingAlbum = !hasDescended ? '水面' : onSeabed ? '海底' : '潜航'
  useEffect(() => {
    if (audio.running) setNowPlaying({ title: nowPlayingTitle, album: nowPlayingAlbum })
  }, [audio.running, nowPlayingTitle, nowPlayingAlbum])

  // ロック画面の再生バー：時間を決めたときは、知らせるまで（寝るときは、音が消えるまで）の進み具合。
  // 決めていないときは、潜ってからの時間
  useEffect(() => {
    if (!audio.running && !cue && !sleep) return
    setLockScreenTime(cue ? { startedAt: cue.at - cue.minutes * 60_000, endsAt: cue.at }
      : sleep ? { startedAt: sleep.at - SLEEP_MINUTES * 60_000, endsAt: sleep.at }
        : null)
  }, [audio.running, cue, sleep])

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
  // 知らせの設定は、決まりのページにある（components/ReminderSettings.tsx）
  const { notify } = useDiveNotifications()
  useEffect(() => {
    // 寝ている人は起こさない
    if (onSeabed && !sleep) void notify('海底に着きました', nowPlayingPlace)
    // 着いたときに 1 回だけ。海は、潜っているあいだ替わらない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSeabed])

  // 決めた時間が来た。音は音の側で先に予約してあるので、ここでは文字と（裏にあるときの）通知だけ
  useEffect(() => {
    if (!cueIsDue || !cue) return
    setCueDone(cue.minutes)
    setCue(null)
    void notify(`${cue.minutes}分たちました`, nowPlayingPlace)
  }, [cue, cueIsDue, notify, nowPlayingPlace])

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
    restartLockScreenClock()
    leaveLanding()
    setDivedFrom({ at: Date.now(), weather: loading ? null : weatherNow })
    startDive()
    if (entranceCue != null) setDiveCue(entranceCue)
    beginDescent()
    startDiveMoment()
  }, [beginDescent, clearRiseTimers, entranceCue, hasDescended, leaveLanding, loading, setDiveCue, setVolume, startDive, startDiveMoment, weatherNow])

  // 開いたときは、景色と文字がそろい、水の中を描く準備ができるまで、Minasoko の月を出しておく
  const [entranceDrawn, setEntranceDrawn] = useState(false)
  const [allPrepared, setAllPrepared] = useState(false)
  const opening = useOpening(entranceDrawn, allPrepared && colourSettled)
  const handleDrawn = useCallback(() => setEntranceDrawn(true), [])
  const handlePrepared = useCallback(() => setAllPrepared(true), [])
  // 月と題字は、どちらの画面でもいちばん初めに置く（途中で作り直されて、動きがはじめに戻らないように）
  const openingMoon = opening === 'gone' ? null : <Opening key="opening" leaving={opening === 'leaving'} />
  // 題字は入口だけ。潜っているあいだの画面は、海だけにする
  const title = <div key="title" className="fathom-logo" style={{ opacity: hasDescended ? 0 : 1 }}>M I N A S O K O</div>

  if (isSeedLoading || !selfId) return <main className="scene-root" style={{ background: '#02050a' }}>{openingMoon}{title}</main>

  return (
    <main className="scene-root" style={{ background: '#02050a' }}>
      {openingMoon}
      {title}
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
          seaReady={Boolean(seaNow) && !loading && (!entranceAway || entranceAway === 'words')}
          covered={opening === 'covered' || entranceAway === 'now'}
          complete={!weatherPending}
          onDrawn={handleDrawn}
          onPrepared={handlePrepared}
          sunAzimuth={sun.azimuth}
          atSurface={beaconMounted}
          divePulse={divePulse}
          surfacePulse={surfacePulse}
          riseSeconds={riseSeconds}
          riseSpeed={dive.riseSpeed}
          windDeg={data?.windDeg ?? 0}
          moonAltitude={moon.altitude}
          moonAzimuth={moon.azimuth}
          moonIllumination={moon.illumination}
          moonSide={moonSide}
          moonPoleAltitude={moon.poleAltitude}
          moonPoleAzimuth={moon.poleAzimuth}
          skyPlace={data ? data.coord : null}
          skyMs={skyNow}
          eclipse={data ? eclipse : null}
          lunar={data ? lunar : null}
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

      <div className="scene-vignette" style={{ opacity: edgeShade }} />
      {/* 暗い海底では、同じ形のまま黒で沈める（足もとが明るくなりすぎないように） */}
      <div className="scene-vignette is-black" style={{ opacity: hasDescended ? landing * landing * (1 - edgeShade) : 0 }} />

      {beaconMounted ? (
        <EntranceStage
          sea={sea}
          chosenAt={dive.chosenAt}
          seaLine={seaLine}
          moonLine={moonLine}
          cueMinutes={entranceCue}
          onChooseCue={setEntranceCue}
          onDive={handleDive}
          isLeaving={beaconLeaving}
          isCovered={opening === 'covered'}
          away={entranceAway}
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
              しばらく何もしなくていい時間です
            </p>
          </div>
        ) : null}

        {/* 海の時計は止まらないので、一時停止は置かない。電話などで音が止まったときだけ「音を再開する」を出す */}
        {hasDescended && settled ? (
          <SurfaceControl
            topPx={beaconTop}
            leaving={rising}
            audioRunning={audio.running}
            startedAt={startedAt}
            cueAt={cue?.at ?? null}
            cueDone={cueDone}
            onSetCue={setDiveCue}
            sleepAt={sleep && !sleep.done ? sleep.at : null}
            onSetSleep={setSleepFade}
            onSurface={leaveDive}
            onResumeAudio={() => { beginDescent(); void audio.resume(); triggerResonance(0.18) }}
          />
        ) : null}
      </div>
    </main>
  )
}
