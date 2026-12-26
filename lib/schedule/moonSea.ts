import { PORTS, type FathomPort } from '@/lib/scene/ports'
import { OFFSHORE } from '@/lib/scene/offshoreData'
import { moonEquatorial, RISE_ALTITUDE, seenFromSurface } from '@/lib/weather/moon'

// 潜る海の決まり（docs/rules-draft.md「海の決め方」）：
// 24 の海の沖の公海の候補点のうち、開いた時刻に月が水平線から 2° 以上昇っていて、いちばん最近昇った点を選ぶ。
// 時刻だけで決まる。使う人は選べない。サーバーは要らない。

export type DiveSea = {
  port: FathomPort
  /** 潜る点（沖の公海） */
  point: { lat: number; lon: number }
  /** その点の海底の水深（m、GEBCO 2026 Grid） */
  seabedDepth: number
  /** その点が、その海の候補点の何番目か（海の色のデータ public/seacolour/<slug>.bin の何番目か） */
  pointIndex: number
  /** その点の月の出が、潜り始める時刻の何分前か（マイナスの数）。さかのぼる 6 時間に月の出がなければ null */
  moonriseOffsetMin: number | null
}

const RAD = Math.PI / 180
// 月がこれより低い海は選ばない（海面から見た高さ、度。月 4 つ分ほど）。
// 昇ってすぐの月は水平線にかかっていて、入口の言葉と画面の月が合わないため（作り手が決めた）
const MIN_ALTITUDE = 2
const SPAN_MIN = 360 // 6 時間前までさかのぼって月の出を探す（いちばん長くても 4 時間ほど前に見つかる）
const STEP_MIN = 5 // 5 分ごとに月の高さを見て、そのあいだは直線でつなぐ
const SAMPLES = SPAN_MIN / STEP_MIN + 1

type Candidate = { port: FathomPort; index: number; lat: number; lon: number; depth: number; sinLat: number; cosLat: number }

let candidates: Candidate[] | null = null
function allCandidates(): Candidate[] {
  if (candidates) return candidates
  const list: Candidate[] = []
  for (const port of PORTS) {
    const sea = OFFSHORE[port.name]
    if (!sea) continue
    for (let i = 0; i < sea.points.length; i += 2) {
      const lat = sea.points[i], lon = sea.points[i + 1]
      list.push({ port, index: i / 2, lat, lon, depth: sea.depths[i / 2], sinLat: Math.sin(lat * RAD), cosLat: Math.cos(lat * RAD) })
    }
  }
  candidates = list
  return list
}

/** ひとりで潜るときの点：その港からいちばん近い公海の点（候補点の最後に入っている） */
export function nearestOffshorePoint(port: FathomPort): { lat: number; lon: number } {
  const sea = OFFSHORE[port.name]
  return sea ? { lat: sea.nearest[0], lon: sea.nearest[1] } : { lat: port.lat, lon: port.lon }
}

function nearestCandidate(port: FathomPort): Candidate {
  const sea = OFFSHORE[port.name]
  const lat = sea.nearest[0], lon = sea.nearest[1]
  return { port, index: sea.depths.length - 1, lat, lon, depth: sea.depths[sea.depths.length - 1], sinLat: Math.sin(lat * RAD), cosLat: Math.cos(lat * RAD) }
}

function choose(startMs: number): DiveSea {
  // 月の位置（赤経・赤緯と、経度 0 の恒星時）は場所によらないので、先に時刻ごとに求めておく。k = 0 が 6 時間前、最後がいま
  const sinDec = new Float64Array(SAMPLES), cosDec = new Float64Array(SAMPLES), hourAt0 = new Float64Array(SAMPLES)
  const now = SAMPLES - 1
  let distKm = 0
  for (let k = 0; k < SAMPLES; k++) {
    const m = moonEquatorial(startMs - (now - k) * STEP_MIN * 60_000)
    sinDec[k] = Math.sin(m.dec)
    cosDec[k] = Math.cos(m.dec)
    hourAt0[k] = m.sidereal - m.ra
    distKm = m.dist
  }
  const sinRise = Math.sin(RISE_ALTITUDE * RAD)

  let best: Candidate | null = null
  let bestAgo = Infinity
  let fallback: Candidate | null = null
  let fallbackGap = Infinity
  for (const c of allCandidates()) {
    const lonRad = c.lon * RAD
    const sinAlt = (k: number) => c.sinLat * sinDec[k] + c.cosLat * cosDec[k] * Math.cos(hourAt0[k] + lonRad)
    let cur = sinAlt(now)
    if (cur <= sinAlt(now - 1)) continue // もう沈んでいく途中
    const altitude = seenFromSurface(Math.asin(cur), distKm) / RAD
    // どの海の月も低すぎるときのため（起きないはずだが）、いちばん 2° に近い点も覚えておく
    const gap = Math.abs(altitude - MIN_ALTITUDE)
    if (gap < fallbackGap) { fallbackGap = gap; fallback = c }
    if (altitude < MIN_ALTITUDE) continue
    // いまからさかのぼって、月の出（下から上へ変わる所）を探す。もっと最近昇った点がもうあれば、そこでやめる
    for (let k = now; k > 0 && (now - k) * STEP_MIN < bestAgo; k--) {
      const prev = sinAlt(k - 1)
      if (prev < sinRise && cur >= sinRise) {
        const ago = (now - k + (cur - sinRise) / (cur - prev)) * STEP_MIN
        if (ago < bestAgo) { bestAgo = ago; best = c }
        break
      }
      cur = prev
    }
  }
  const chosen = best ?? fallback ?? nearestCandidate(PORTS[0])
  return {
    port: chosen.port,
    point: { lat: chosen.lat, lon: chosen.lon },
    seabedDepth: chosen.depth,
    pointIndex: chosen.index,
    moonriseOffsetMin: best ? -Math.round(bestAgo) : null,
  }
}

// 同じ時刻を何度も聞かれる（1 秒ごとの時計）ので、覚えておく
const cache = new Map<number, DiveSea>()
export function seaForDive(startMs: number): DiveSea {
  const hit = cache.get(startMs)
  if (hit) return hit
  const sea = choose(startMs)
  if (cache.size > 64) cache.clear()
  cache.set(startMs, sea)
  return sea
}
