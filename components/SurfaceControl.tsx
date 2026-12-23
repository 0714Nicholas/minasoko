'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// 水に入った直後に、戻り方を一度だけ見せる長さ
const FIRST_SHOW_MS = 6000
// 画面に触れたり、マウスやキーを動かしたりしたあとに見せる長さ
const SHOW_MS = 4000

/**
 * 「浮上する」。潜っているあいだの画面には、ふだん何も出さない。
 * 画面に触れる・マウスを動かす・キーを押すと数秒だけ、入口の「潜る」と同じ高さに、同じ書体で出る。
 * 音が止まったとき（電話など）は、「音を再開する」と一緒に出したままにする
 */
export function SurfaceControl({ bottomPx, audioRunning, onSurface, onResumeAudio }: {
  /** 押したときの「潜る」の下の端の、画面の下からの高さ。分からなければ CSS の初期値 */
  bottomPx: number | null
  audioRunning: boolean
  onSurface: () => void
  onResumeAudio: () => void
}) {
  const [awake, setAwake] = useState(true)
  const shown = awake || !audioRunning
  const shownRef = useRef(shown)
  shownRef.current = shown
  // 見えていないときの一触れは、出すだけにする（気づかずに浮上しないように）
  const armedRef = useRef(false)

  useEffect(() => {
    let timer = 0
    let lastX = NaN
    let lastY = NaN
    const wake = (ms: number) => {
      window.clearTimeout(timer)
      setAwake(true)
      timer = window.setTimeout(() => setAwake(false), ms)
    }
    const onMove = (e: PointerEvent) => {
      // 画面の中身が変わっただけでも pointermove が届くことがあるので、本当に動いたときだけ
      const moved = !Number.isNaN(lastX) && Math.hypot(e.clientX - lastX, e.clientY - lastY) >= 3
      if (Number.isNaN(lastX) || moved) { lastX = e.clientX; lastY = e.clientY }
      if (moved) wake(SHOW_MS)
    }
    const onDown = () => {
      armedRef.current = shownRef.current
      wake(SHOW_MS)
    }
    const onKey = () => wake(SHOW_MS)
    wake(FIRST_SHOW_MS)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // マウスを止めているあいだは、矢印も消す
  useEffect(() => {
    document.body.classList.toggle('is-still', !shown)
    return () => document.body.classList.remove('is-still')
  }, [shown])

  const handleSurface = useCallback((e: React.MouseEvent) => {
    // detail が 0 なのは、キーボードや読み上げソフトから押したとき
    if (e.detail !== 0 && !armedRef.current) return
    onSurface()
  }, [onSurface])

  return (
    <div
      className={`surface-control ${shown ? 'is-shown' : ''}`}
      style={bottomPx == null ? undefined : { bottom: `min(${Math.round(bottomPx)}px, 30vh)` }}
    >
      {!audioRunning ? (
        <button type="button" className="hud-btn landing-link surface-resume" onClick={onResumeAudio}>
          <span className="font-mincho">音を再開する</span>
        </button>
      ) : null}
      <button type="button" className="descend-beacon in-flow surface-button" onClick={handleSurface}>
        <span className="descend-word font-mincho">浮上する</span>
      </button>
    </div>
  )
}
