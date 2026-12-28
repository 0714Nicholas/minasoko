'use client'

import { useEffect, useRef, useState } from 'react'
import { CUE_MINUTES } from '@/components/SurfaceControl'

// 並びが変わった直後の二度押しで、同じ所に来た別のことばを押さないように、少しのあいだ受け付けない
const SWAP_MS = 400

/**
 * 入口の「時間を決める」。潜る前に、何分後に音で知らせるかを選べる（選ばなくても潜れる）。
 * ふだんは「時間を決める」とだけ書いておき、押すと 10・25・90 分後が出る。
 * ほかの所を押すと、選ばずに閉じる。数えはじめるのは、「潜る」を押してから
 */
export function EntranceCue({ minutes, onChoose }: {
  /** 選んだ長さ（分）。選んでいなければ null */
  minutes: number | null
  onChoose: (minutes: number | null) => void
}) {
  const [choosing, setChoosing] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const swappedAtRef = useRef(-Infinity)
  const swap = (run: () => void) => () => {
    if (performance.now() - swappedAtRef.current < SWAP_MS) return
    swappedAtRef.current = performance.now()
    run()
  }

  useEffect(() => {
    if (!choosing) return
    const onDown = (e: PointerEvent) => { if (!rowRef.current?.contains(e.target as Node)) setChoosing(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setChoosing(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [choosing])

  return (
    <div ref={rowRef} className="entrance-cue font-mincho">
      {choosing ? (
        <div key="choices" role="group" aria-label="何分後に音で知らせるか">
          {CUE_MINUTES.map((m) => (
            <button key={m} type="button" onClick={swap(() => { onChoose(m); setChoosing(false) })}>{m}分後</button>
          ))}
        </div>
      ) : minutes == null ? (
        <div key="closed">
          <button type="button" onClick={swap(() => setChoosing(true))}>時間を決める</button>
        </div>
      ) : (
        <div key="chosen">
          <span><span className="phrase">潜ってから{minutes}分後に</span><span className="phrase">音で知らせます</span></span>
          <button type="button" onClick={swap(() => onChoose(null))}>やめる</button>
        </div>
      )}
    </div>
  )
}
