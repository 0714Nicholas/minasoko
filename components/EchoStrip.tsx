'use client'

import { useEffect, useRef } from 'react'
import { sinkingDepth } from '@/lib/schedule/diveSchedule'
import { lastPingAt, SOUND_SPEED } from '@/lib/scene/sonar'

// 真下の海底までの距離を、音で測る帯（docs/rules-draft.md「海底（音で知る）」）。
// 本物の測深機（真下だけを測るもの）と同じ見せ方：横は時間（右が今、最後の 5 分）、縦は真下の海底までの距離。
// 音を出すたびに、その本当のこだまの時間のあとで、点が 1 つ足される（耳に聞こえるこだまと同じ時刻）。
// 沈むほど点は上がり（海底が近づく）、海底では目の高さ 2 m で平らになる。
// 枠や目盛りは付けない。色は、上の水深の文字と同じ
const WINDOW_MS = 5 * 60 * 1000
const WIDTH = 160
const HEIGHT = 40
const EYE_M = 2

export function EchoStrip({ startsAt, diveMs, seabedM, intervalMs }: {
  /** その潜航の始まり（音を出す時刻も、ここから数える） */
  startsAt: number
  /** 海底に着くまでの長さ */
  diveMs: number
  seabedM: number
  intervalMs: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let frame = 0
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== WIDTH * dpr) { canvas.width = WIDTH * dpr; canvas.height = HEIGHT * dpr }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, WIDTH, HEIGHT)
      ctx.fillStyle = getComputedStyle(canvas).color
      const now = Date.now()
      // 自分の位置（目の高さ）での、ある時刻の真下の海底までの距離
      const rangeAt = (ms: number) => seabedM - Math.min(sinkingDepth(ms - startsAt, seabedM, diveMs), seabedM - EYE_M)
      const latest = lastPingAt(now, startsAt, intervalMs)
      for (let ping = latest; ping >= Math.max(startsAt, now - WINDOW_MS); ping -= intervalMs) {
        const range = rangeAt(ping)
        // こだまが返ってくる時刻（行って帰る）
        const back = ping + (2 * range / SOUND_SPEED) * 1000
        if (back > now) continue
        const x = WIDTH - ((now - ping) / WINDOW_MS) * WIDTH
        const y = 2 + (range / seabedM) * (HEIGHT - 4)
        // 返ってきたばかりの点ほど濃く、古いほどうすい
        const age = (now - back) / WINDOW_MS
        ctx.globalAlpha = Math.max(0.15, 1 - age) * Math.min(1, (now - back) / 300)
        ctx.beginPath()
        ctx.arc(x, y, 1.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [startsAt, diveMs, seabedM, intervalMs])

  return <canvas ref={ref} className="echo-strip" style={{ width: WIDTH, height: HEIGHT }} aria-hidden="true" />
}
