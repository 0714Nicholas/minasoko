import { PORTS, type FathomPort } from '@/lib/scene/ports'
import { OFFSHORE } from '@/lib/scene/offshoreData'
import { moonEquatorial, RISE_ALTITUDE } from '@/lib/weather/moon'

// 潜る海の決まり（docs/rules-draft.md「海の決め方」）：
// 潜り始める時刻に、月の出がいちばん近い点を、24 の海の沖の公海の候補点から選ぶ。
// 全員が同じ時計と同じ式で計算するので、同じ海になる。サーバーは要らない。

export type DiveSea = {
  port: FathomPort
  /** 潜る点（沖の公海） */
  point: { lat: number; lon: number }
  /** その点の海底の水深（m、GEBCO 2026 Grid） */
  seabedDepth: number
  /** その点が、その海の候補点の何番目か（海の色のデータ public/seacolour/<slug>.bin の何番目か） */
  pointIndex: number
  /** その点の月の出が、潜り始める時刻の何分前（-）・何分後（+）か。前後 3 時間に月の出がなければ null */
  moonriseOffsetMin: number | null
}

const RAD = Math.PI / 180
const SPAN_MIN = 180 // 前後 3 時間の中から月の出を探す
const STEP_MIN = 5 // 5 分ごとに月の高さを見て、そのあいだは直線でつなぐ
const SAMPLES = (2 * SPAN_MIN) / STEP_MIN + 1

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
  // 月の位置（赤経・赤緯と、経度 0 の恒星時）は場所によらないので、先に時刻ごとに求めておく
  const sinDec = new Float64Array(SAMPLES), cosDec = new Float64Array(SAMPLES), hourAt0 = new Float64Array(SAMPLES)
  for (let k = 0; k < SAMPLES; k++) {
    const m = moonEquatorial(startMs + (k * STEP_MIN - SPAN_MIN) * 60_000)
    sinDec[k] = Math.sin(m.dec)
    cosDec[k] = Math.cos(m.dec)
    hourAt0[k] = m.sidereal - m.ra
  }
  const sinRise = Math.sin(RISE_ALTITUDE * RAD)

  let best: Candidate | null = null
  let bestOffset = Infinity
  let fallback: Candidate | null = null
  let fallbackAlt = Infinity
  for (const c of allCandidates()) {
    const lonRad = c.lon * RAD
    // 月の高さの sin から、月の出の高さの sin を引いたもの。マイナスからプラスに変わる所が月の出
    let prev = c.sinLat * sinDec[0] + c.cosLat * cosDec[0] * Math.cos(hourAt0[0] + lonRad) - sinRise
    for (let k = 1; k < SAMPLES; k++) {
      const cur = c.sinLat * sinDec[k] + c.cosLat * cosDec[k] * Math.cos(hourAt0[k] + lonRad) - sinRise
      if (prev < 0 && cur >= 0) {
        const offset = (k - 1 + -prev / (cur - prev)) * STEP_MIN - SPAN_MIN
        if (Math.abs(offset) < Math.abs(bestOffset)) { bestOffset = offset; best = c }
      }
      prev = cur
    }
    // 前後 3 時間にどこも月が出ないときのため（起きないはずだが）、その時刻に地平線にいちばん近い点も覚えておく
    const k0 = SPAN_MIN / STEP_MIN
    const alt = Math.abs(c.sinLat * sinDec[k0] + c.cosLat * cosDec[k0] * Math.cos(hourAt0[k0] + lonRad) - sinRise)
    if (alt < fallbackAlt) { fallbackAlt = alt; fallback = c }
  }
  const chosen = best ?? fallback ?? nearestCandidate(PORTS[0])
  return {
    port: chosen.port,
    point: { lat: chosen.lat, lon: chosen.lon },
    seabedDepth: chosen.depth,
    pointIndex: chosen.index,
    moonriseOffsetMin: best ? Math.round(bestOffset) : null,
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
