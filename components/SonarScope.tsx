'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { FathomPort } from '@/lib/scene/ports'

// ひとりで潜る海を選ぶソナー。日本から見た本当の方角と距離に、世界の果ての海が映る。
// 掃引線が回るたびに海の点が光り、選んだ海には方位線と探知の輪が出る

const HOME = { lat: 35.68, lon: 139.69 } // 東京
const EARTH_KM = 6371
const FARTHEST_KM = Math.PI * EARTH_KM // 地球の裏側
export const SWEEP_SEC = 6
const RAD = Math.PI / 180

/** 日本から見た方位（度、北が 0 で時計回り）と、大圏距離（km） */
export function bearingFromJapan(lat: number, lon: number): { bearing: number, km: number } {
  const p1 = HOME.lat * RAD, p2 = lat * RAD, dl = (lon - HOME.lon) * RAD
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  const bearing = (Math.atan2(y, x) / RAD + 360) % 360
  const c = Math.acos(Math.min(1, Math.max(-1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))))
  return { bearing, km: c * EARTH_KM }
}

// 画面上の位置（-100..100）。近い日本の海が中心に固まらないよう、距離は平方根で広げる
function scopePoint(port: FathomPort) {
  const { bearing, km } = bearingFromJapan(port.lat, port.lon)
  const r = 92 * (0.14 + 0.86 * Math.sqrt(km / FARTHEST_KM))
  return { x: r * Math.sin(bearing * RAD), y: -r * Math.cos(bearing * RAD), bearing, km }
}

/** 方位の順（北から時計回り）に並べた海。ダイヤルを回すと、ソナーの方位線も回る */
export function portsByBearing(ports: FathomPort[]): FathomPort[] {
  return [...ports].sort((a, b) => bearingFromJapan(a.lat, a.lon).bearing - bearingFromJapan(b.lat, b.lon).bearing)
}

export function SonarScope({ ports, selected, onPick, busy }: {
  ports: FathomPort[]
  selected: number
  onPick: (index: number) => void
  busy: boolean
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(0)

  // 窓（球）と同じ大きさにそろえる。窓は枠の短い辺の 0.96 倍で描かれる
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setSize(Math.floor(Math.min(box.clientWidth, box.clientHeight) * 0.96))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const points = useMemo(() => ports.map(scopePoint), [ports])
  const chosen = points[selected]

  // 指で点そのものを狙わなくていいように、触れたところに一番近い海を選ぶ
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * 200 - 100
    const y = ((e.clientY - rect.top) / rect.height) * 200 - 100
    let best = -1, bestDist = 24
    points.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.y - y)
      if (d < bestDist) { best = i; bestDist = d }
    })
    if (best >= 0) onPick(best)
  }

  return (
    <div ref={boxRef} className="sonar" aria-hidden="true">
      {size > 0 ? (
        <div className={`sonar-scope ${busy ? 'is-busy' : ''}`} style={{ width: size, height: size }}>
          <div className="sonar-sweep" />
          <svg viewBox="-100 -100 200 200" onPointerDown={handlePointerDown}>
            {[33, 63, 93].map((r) => <circle key={r} className="sonar-ring" r={r} />)}
            <line className="sonar-axis" x1={0} y1={-93} x2={0} y2={93} />
            <line className="sonar-axis" x1={-93} y1={0} x2={93} y2={0} />
            <circle className="sonar-home" r={1.6} />

            {chosen ? <line className="sonar-bearing" x1={0} y1={0} x2={chosen.x} y2={chosen.y} /> : null}

            {points.map((p, i) => (
              <circle
                key={ports[i].name}
                className={`sonar-blip ${i === selected ? 'is-selected' : ''}`}
                cx={p.x}
                cy={p.y}
                r={i === selected ? 2.2 : 1.7}
                // 掃引線がその方位を通る瞬間に光るよう、アニメーションの位相をずらす
                style={{ animationDelay: `${-(SWEEP_SEC - (p.bearing / 360) * SWEEP_SEC)}s` }}
              />
            ))}

            {chosen ? (
              <g transform={`translate(${chosen.x} ${chosen.y})`}>
                <circle className="sonar-lock" r={4.2} />
                <circle key={selected} className="sonar-ping" r={4.2} />
              </g>
            ) : null}
          </svg>
        </div>
      ) : null}
    </div>
  )
}

export const SONAR_CSS = `
  /* ソナーは、下の操作（モード・潜る・戻る）を並べたあとの残りの高さに収める。
     前は min(300px, 38vh) で固定していたため、iPhone では下の「みんなで潜る」が画面の外に出ていた。
     ふだんは前と同じ大きさで、足りないときだけ縮む。点を指で選ぶので 150px より小さくはしない */
  .sonar-slot { position: relative; flex: 1 1 min(300px, 38vh); min-height: 150px; }
  /* 足りないときは、まず下の余白を詰めて、ソナーはできるだけ大きく残す */
  .landing-stage:has(.sonar-slot)::after { flex-shrink: 20; }
  /* ツールバーが出ている iPhone（高さ 660px ほど）でも、いちばん下の「かつての座標から潜る」まで収める */
  @media (max-height: 680px) {
    .sonar-slot { min-height: 130px; }
    .landing-stage:has(.sonar-slot) { --landing-gap-m: 12px; --landing-gap-l: 14px; }
  }
  .sonar { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
  .sonar-scope { position: relative; border-radius: 50%; pointer-events: auto; }
  .sonar-scope svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; cursor: crosshair; touch-action: manipulation; }
  /* 掃引線：先端が明るく、後ろへ尾を引く */
  .sonar-sweep {
    position: absolute; inset: 0; border-radius: 50%;
    background: conic-gradient(from -64deg, rgba(255, 255, 255, 0) 0deg, rgba(255, 255, 255, 0.13) 63deg, rgba(200, 236, 255, 0.42) 64deg, rgba(255, 255, 255, 0) 64.6deg);
    animation: sonar-sweep ${SWEEP_SEC}s linear infinite;
  }
  @keyframes sonar-sweep { to { transform: rotate(360deg); } }
  .sonar-ring { fill: none; stroke: rgba(255, 255, 255, 0.16); stroke-width: 0.45; }
  .sonar-axis { stroke: rgba(255, 255, 255, 0.08); stroke-width: 0.4; }
  .sonar-home { fill: rgba(236, 236, 236, 0.7); }
  .sonar-bearing { stroke: rgba(255, 255, 255, 0.45); stroke-width: 0.45; stroke-dasharray: 1.6 2.2; }
  .sonar-blip { fill: rgb(255, 255, 255); animation: sonar-blip ${SWEEP_SEC}s linear infinite; }
  .sonar-blip.is-selected { fill: #fff; }
  @keyframes sonar-blip { 0% { opacity: 1; } 40% { opacity: 0.3; } 100% { opacity: 0.3; } }
  .sonar-lock { fill: none; stroke: rgba(236, 236, 236, 0.85); stroke-width: 0.5; }
  .sonar-ping {
    fill: none; stroke: rgba(255, 255, 255, 0.9); stroke-width: 0.5;
    transform-box: fill-box; transform-origin: center;
    animation: sonar-ping 2.6s ease-out infinite;
  }
  .sonar-scope.is-busy .sonar-ping { animation-duration: 1.1s; }
  @keyframes sonar-ping { from { transform: scale(1); opacity: 0.9; } to { transform: scale(4.5); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .sonar-sweep, .sonar-blip, .sonar-ping { animation: none; }
    .sonar-blip { opacity: 0.8; }
  }
`
