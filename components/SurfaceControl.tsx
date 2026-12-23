'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// 画面に触れたり、マウスやキーを動かしたりしたあとに見せる長さ
const SHOW_MS = 5000
// 出はじめてから、押せるようになるまで（ゆっくり現れるので、見える前の二度目の一触れで浮上しないように）
const ARM_MS = 600

/**
 * 「浮上する」。潜っているあいだの画面には、ふだん何も出さない。
 * 画面に触れる・マウスを動かす・キーを押すと数秒だけ、入口の「潜る」と同じ高さに、同じ書体でゆっくり現れる。
 * 水に入った直後にも出さない（沈み始めた瞬間に、出口を見せない）。
 * 音が止まったとき（電話など）は、「音を再開する」と一緒に出したままにする
 */
export function SurfaceControl({ topPx, leaving, audioRunning, onSurface, onResumeAudio }: {
  /** 押したときの「潜る」の上の端の位置（潜航中の表示の枠の上から）。分からなければ CSS の初期値 */
  topPx: number | null
  /** 押したあと、浮上しているあいだ。文字は消えていく */
  leaving: boolean
  audioRunning: boolean
  onSurface: () => void
  onResumeAudio: () => void
}) {
  const [awake, setAwake] = useState(false)
  const shown = !leaving && (awake || !audioRunning)
  // 出はじめた時刻。見えていないあいだは null
  const shownAtRef = useRef<number | null>(null)
  useEffect(() => { shownAtRef.current = shown ? performance.now() : null }, [shown])
  // 見えていないときの一触れは、出すだけにする（気づかずに浮上しないように）
  const armedRef = useRef(false)

  useEffect(() => {
    let timer = 0
    let lastX = NaN
    let lastY = NaN
    const wake = () => {
      window.clearTimeout(timer)
      setAwake(true)
      timer = window.setTimeout(() => setAwake(false), SHOW_MS)
    }
    const onMove = (e: PointerEvent) => {
      // 画面の中身が変わっただけでも pointermove が届くことがあるので、本当に動いたときだけ
      const moved = !Number.isNaN(lastX) && Math.hypot(e.clientX - lastX, e.clientY - lastY) >= 3
      if (Number.isNaN(lastX) || moved) { lastX = e.clientX; lastY = e.clientY }
      if (moved) wake()
    }
    const onDown = () => {
      armedRef.current = shownAtRef.current != null && performance.now() - shownAtRef.current >= ARM_MS
      wake()
    }
    const onKey = () => wake()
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
      style={topPx == null ? undefined : { top: `min(${Math.round(topPx)}px, calc(100dvh - 80px))`, bottom: 'auto' }}
    >
      {!audioRunning ? (
        <button type="button" className="hud-btn landing-link surface-resume" disabled={leaving} onClick={onResumeAudio}>
          <span className="font-mincho">音を再開する</span>
        </button>
      ) : null}
      <button type="button" className="descend-beacon in-flow surface-button" disabled={leaving} onClick={handleSurface}>
        <span className="descend-word font-mincho">浮上する</span>
      </button>
    </div>
  )
}
