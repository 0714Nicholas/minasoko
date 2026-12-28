'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// 画面に触れたり、マウスやキーを動かしたりしたあとに見せる長さ
const SHOW_MS = 5000
// 何分後に知らせるかを選んでいるあいだと、時間が来たときは、少し長く見せる
const LONG_SHOW_MS = 10_000
// 出はじめてから、押せるようになるまで（ゆっくり現れるので、見える前の二度目の一触れで浮上しないように）
const ARM_MS = 600
// 潜り始めに、「画面に触れると…」と出しておく長さ
const HINT_MS = 9_000
// 選べる長さ（分）。瞑想などの短い時間、25 分ごとに休む集中、長い集中
export const CUE_MINUTES = [10, 25, 90]
// 寝るときに、音を消すのにかける長さ（分）
export const SLEEP_MINUTES = 30

/** 潜り始めてからの長さ。秒は出さない */
function elapsedText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000)
  if (min < 1) return '潜り始めたところです'
  const h = Math.floor(min / 60)
  return `潜り始めて${h ? `${h}時間` : ''}${min % 60 || !h ? `${min % 60}分` : ''}`
}

function clockText(at: number): string {
  const d = new Date(at)
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * 「浮上する」と、潜り始めてからの時間。潜っているあいだの画面には、ふだん何も出さない。
 * 画面に触れる・マウスを動かす・キーを押すと数秒だけ、入口の「潜る」と同じ高さに、同じ書体でゆっくり現れる。
 * 水に入った直後にも出さない（沈み始めた瞬間に、出口を見せない）。
 * 音が止まったとき（電話など）は、「音を再開する」と一緒に出したままにする。
 * 時間を決めたい人は、ここから 10・25・90 分後に音で知らせるようにできる。残り時間は出さず、勝手に浮上もしない。
 * 寝る人は、知らせの音を鳴らさずに、30 分かけて音を消していくこともできる
 */
export function SurfaceControl({ topPx, leaving, audioRunning, startedAt, cueAt, cueDone, onSetCue, sleepAt, onSetSleep, onSurface, onResumeAudio }: {
  /** 押したときの「潜る」の上の端の位置（潜航中の表示の枠の上から）。分からなければ CSS の初期値 */
  topPx: number | null
  /** 押したあと、浮上しているあいだ。文字は消えていく */
  leaving: boolean
  audioRunning: boolean
  /** 「潜る」を押した時刻 */
  startedAt: number
  /** 音で知らせる時刻。決めていなければ null */
  cueAt: number | null
  /** 決めた時間が来たとき、その長さ（分）。まだなら null */
  cueDone: number | null
  /** 何分後に知らせるか。null でやめる */
  onSetCue: (minutes: number | null) => void
  /** 寝るときに、音が消え終わる時刻。決めていないときと、消えたあとは null */
  sleepAt: number | null
  onSetSleep: (on: boolean) => void
  onSurface: () => void
  onResumeAudio: () => void
}) {
  const [awake, setAwake] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const choosingRef = useRef(false)
  choosingRef.current = choosing
  const shown = !leaving && (awake || !audioRunning)
  // 出はじめた時刻。見えていないあいだは null
  const shownAtRef = useRef<number | null>(null)
  useEffect(() => { shownAtRef.current = shown ? performance.now() : null }, [shown])
  // 見えていないときの一触れは、出すだけにする（気づかずに浮上しないように）
  const armedRef = useRef(false)
  const hideTimerRef = useRef(0)
  // 「N分たちました」を、触れて見たか。見たら、次からは出さない
  const [seenDone, setSeenDone] = useState(false)

  const wake = useCallback((ms: number, byTouch = false) => {
    window.clearTimeout(hideTimerRef.current)
    setAwake(true)
    hideTimerRef.current = window.setTimeout(() => {
      setAwake(false)
      if (byTouch) setSeenDone(true)
    }, ms)
  }, [])

  useEffect(() => {
    let lastX = NaN
    let lastY = NaN
    const touch = () => wake(choosingRef.current ? LONG_SHOW_MS : SHOW_MS, true)
    const onMove = (e: PointerEvent) => {
      // 画面の中身が変わっただけでも pointermove が届くことがあるので、本当に動いたときだけ
      const moved = !Number.isNaN(lastX) && Math.hypot(e.clientX - lastX, e.clientY - lastY) >= 3
      if (Number.isNaN(lastX) || moved) { lastX = e.clientX; lastY = e.clientY }
      if (moved) touch()
    }
    const onDown = () => {
      armedRef.current = shownAtRef.current != null && performance.now() - shownAtRef.current >= ARM_MS
      touch()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', touch)
    return () => {
      window.clearTimeout(hideTimerRef.current)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', touch)
    }
  }, [wake])

  // 時間が来たら、音と一緒に少しのあいだ文字でも知らせる。
  // 画面を消していた人には、画面に戻ったときに出す。見逃しても、次に触れたときにもう一度だけ出る
  useEffect(() => {
    if (cueDone == null) return
    setSeenDone(false)
    setChoosing(false)
    const show = () => {
      if (document.visibilityState !== 'visible') return
      document.removeEventListener('visibilitychange', show)
      wake(LONG_SHOW_MS)
    }
    document.addEventListener('visibilitychange', show)
    show()
    return () => document.removeEventListener('visibilitychange', show)
  }, [cueDone, wake])

  // 触れると「浮上する」が出ることは、見ただけでは分からない。潜り始めに、毎回数秒だけ書いておく。触れたら消す
  const [hint, setHint] = useState(false)
  useEffect(() => {
    // 出し終えてから変えると、ゆっくり現れる
    const show = window.setTimeout(() => setHint(true), 300)
    const hide = window.setTimeout(() => setHint(false), HINT_MS)
    return () => { window.clearTimeout(show); window.clearTimeout(hide) }
  }, [])
  useEffect(() => { if (shown) setHint(false) }, [shown])

  // 消えたら、選ぶ途中でも元に戻す
  useEffect(() => { if (!shown) setChoosing(false) }, [shown])

  // マウスを止めているあいだは、矢印も消す
  useEffect(() => {
    document.body.classList.toggle('is-still', !shown)
    return () => document.body.classList.remove('is-still')
  }, [shown])

  // detail が 0 なのは、キーボードや読み上げソフトから押したとき
  const whenArmed = (run: () => void) => (e: React.MouseEvent) => {
    if (e.detail !== 0 && !armedRef.current) return
    run()
  }
  const choose = (open: boolean) => {
    setChoosing(open)
    // 並びが変わった直後の二度押しで、同じ所に来た別のことばを押さないように
    shownAtRef.current = performance.now()
    wake(open ? LONG_SHOW_MS : SHOW_MS)
  }

  return (
    <>
    <p className={`surface-hint font-mincho ${hint && !shown && !leaving ? 'is-shown' : ''}`} aria-hidden={!hint}>
      <span className="phrase">画面に触れると</span><span className="phrase">浮上したり時間を決めたりできます</span>
    </p>
    <div
      className={`surface-control ${shown ? 'is-shown' : ''}`}
      style={topPx == null ? undefined : { top: `min(${Math.round(topPx)}px, calc(100dvh - 116px))`, bottom: 'auto' }}
    >
      <div className="surface-above">
        {!audioRunning ? (
          <button type="button" className="hud-btn landing-link surface-resume" disabled={leaving} onClick={onResumeAudio}>
            <span className="font-mincho">音を再開する</span>
          </button>
        ) : null}
        <p className="surface-time font-mincho">
          {cueDone != null && !seenDone ? `${cueDone}分たちました` : elapsedText(Date.now() - startedAt)}
        </p>
      </div>
      {choosing ? (
        <div className="surface-cue-choices font-mincho" role="group" aria-label="時間を決める">
          <p>何分後に音で知らせますか</p>
          <div>
            {CUE_MINUTES.map((m) => (
              <button key={m} type="button" disabled={leaving} onClick={whenArmed(() => { onSetCue(m); choose(false) })}>{m}分</button>
            ))}
          </div>
          <button type="button" className="surface-sleep" disabled={leaving} onClick={whenArmed(() => { onSetSleep(true); choose(false) })}>
            寝るときは{SLEEP_MINUTES}分かけて音を消す
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="descend-beacon in-flow surface-button" disabled={leaving} onClick={whenArmed(onSurface)}>
            <span className="descend-word font-mincho">浮上する</span>
          </button>
          <div className="surface-cue font-mincho">
            {sleepAt != null ? (
              <>
                <span>{clockText(sleepAt)}までに音が消えます</span>
                <button type="button" disabled={leaving} onClick={whenArmed(() => { onSetSleep(false); choose(false) })}>やめる</button>
              </>
            ) : cueAt == null ? (
              <button type="button" disabled={leaving} onClick={whenArmed(() => choose(true))}>時間を決める</button>
            ) : (
              <>
                <span>{clockText(cueAt)}に音で知らせます</span>
                <button type="button" disabled={leaving} onClick={whenArmed(() => { onSetCue(null); choose(false) })}>やめる</button>
              </>
            )}
          </div>
        </>
      )}
    </div>
    </>
  )
}
