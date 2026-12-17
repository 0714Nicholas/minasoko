'use client'

import { useEffect, useRef } from 'react'
import { sinkingDepth } from '@/lib/schedule/diveSchedule'
import { lastPingAt, SOUND_SPEED } from '@/lib/scene/sonar'

// 真下の海底までの距離を、音で測る帯（docs/rules-draft.md「海底（音で知る）」）。
// 本物の測深機と同じ向き：いちばん上が水面、いちばん下がその海の海底の深さ。横は潜り始めから今まで（右端が今）。
// 描くのは 3 つだけ：
//   ・海底のこだま：こだまが本当の時間で返るたびに、点が 1 つ。返った瞬間に明るく光り、ゆっくりほかの点と同じうすさに戻る（残光）
//   ・自分の深さ：上から下りていく、うすい線（水深の数字と同じ値。音で測ったものではないので、目立たせない）
//   ・海底まで ◯ m：こだまが返った瞬間にだけ変わる（こだまの時間 × 音の速さ ÷ 2）。
//     海底に着いたら出さない（上に「海底」と出ていて、二つの線が重なるので、着いたことは分かる）
// 枠や目盛りは付けない。色は、上の水深の文字と同じ
const WIDTH = 150
const HEIGHT = 40
const EYE_M = 2
// 残光が消えていく速さ（ミリ秒）。こだまが返った瞬間を 1 として、この時間で 1/e になる
const AFTERGLOW_MS = 12_000

export function EchoStrip({ startsAt, diveMs, seabedM, intervalMs, landed = false }: {
  /** その潜航の始まり（音を出す時刻も、ここから数える） */
  startsAt: number
  /** 海底に着くまでの長さ */
  diveMs: number
  seabedM: number
  intervalMs: number
  /** 海底に着いたか */
  landed?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const label = labelRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let frame = 0
    let shown: string | null = null
    // ある時刻の、自分の深さ（目の高さ）と、真下の海底までの距離
    const depthAt = (ms: number) => Math.min(sinkingDepth(ms - startsAt, seabedM, diveMs), seabedM - EYE_M)
    const yOf = (depth: number) => 1 + (depth / seabedM) * (HEIGHT - 4)
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== WIDTH * dpr) { canvas.width = WIDTH * dpr; canvas.height = HEIGHT * dpr }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, WIDTH, HEIGHT)
      const colour = getComputedStyle(canvas).color
      ctx.fillStyle = colour
      ctx.strokeStyle = colour
      const now = Date.now()
      const span = Math.max(1, now - startsAt)
      const xOf = (ms: number) => ((ms - startsAt) / span) * (WIDTH - 3)

      // 自分の深さ
      ctx.globalAlpha = 0.3
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let x = 0; x <= WIDTH - 3; x += 2) {
        const y = yOf(depthAt(startsAt + (x / (WIDTH - 3)) * span))
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()

      // 海底のこだま。点が重なるほど多いときは、1 ピクセルに 1 つだけ描く
      const latest = lastPingAt(now, startsAt, intervalMs)
      let latestRange: number | null = null
      let lastX = Infinity
      for (let ping = latest; ping >= startsAt; ping -= intervalMs) {
        const range = seabedM - depthAt(ping)
        const back = ping + (2 * range / SOUND_SPEED) * 1000
        if (back > now) continue
        if (latestRange == null) latestRange = range
        const x = xOf(ping)
        const glow = Math.exp(-(now - back) / AFTERGLOW_MS)
        if (lastX - x < 1 && glow < 0.05) continue
        lastX = x
        ctx.globalAlpha = 0.4 + 0.6 * glow
        ctx.beginPath()
        ctx.arc(x, yOf(depthAt(ping) + range), 0.9 + 1.4 * glow, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1

      // 海底まで ◯ m（こだまが返った瞬間にだけ変わる）
      // 海底に着いたら（目の高さまで下りたら）出さない
      const text = latestRange == null || landed || latestRange <= EYE_M + 0.5 ? '' : `海底まで ${Math.round(latestRange).toLocaleString('ja-JP')} m`
      if (label && text !== shown) { label.textContent = text; shown = text }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [startsAt, diveMs, seabedM, intervalMs, landed])

  return (
    <div className="echo-strip">
      <canvas ref={canvasRef} style={{ width: WIDTH, height: HEIGHT }} aria-hidden="true" />
      <span ref={labelRef} className="echo-strip-range font-mincho" />
    </div>
  )
}
