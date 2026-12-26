import { PORTS, type FathomPort } from '@/lib/scene/ports'
import { OFFSHORE } from '@/lib/scene/offshoreData'
import { SEA_WEIGHTS, WEIGHTS_FROM } from '@/lib/schedule/seaWeights'
import { moonEquatorial, RISE_ALTITUDE, seenFromCentre } from '@/lib/weather/moon'

// 潜る海の決まり（docs/rules-draft.md「海の決め方」）：
// 1. 時間を 30 分ごとに区切る。その 30 分のあいだ、昇って間もない月が低く見える海を、全部の海の中から集める。
// 2. 集めた海の中から、くじで 1 つに決める。どの海も同じ割合で出るように、当たりやすさを変えてある（seaWeights.ts）。
// 3. その海の公海の候補点のうち、いま月が 2° 以上昇っていて、いちばん最近昇った点に潜る。
// くじの数は時刻と海の名前だけで決まるので、同じ 30 分に開いた人は、みんな同じ海になる。使う人は選べない。サーバーは要らない。

export type DiveSea = {
  port: FathomPort
  /** 潜る点（公海） */
  point: { lat: number; lon: number }
  /** その点の海底の水深（m、GEBCO 2026 Grid） */
  seabedDepth: number
  /** その点が、その海の候補点の何番目か（海の色のデータ public/seacolour/<slug>.bin の何番目か） */
  pointIndex: number
  /** その点の月の出が、潜り始める時刻の何分前か（マイナスの数）。さかのぼる 6 時間に月の出がなければ null */
  moonriseOffsetMin: number | null
}

const RAD = Math.PI / 180
/** 1 つの海が続く長さ。通知の時刻も 30 分きざみなので、通知の海と、開いたときの海がそろう */
export const SLOT_MS = 30 * 60_000

// ここからの 5 つは、作り手が決めた。高さは、海面から見た高さ（度）
// 月がこれより低い海は選ばない（月 4 つ分ほど）。昇ってすぐの月は水平線にかかっていて、入口の言葉と画面の月が合わないため
const MIN_ALTITUDE = 2
// 月がこれより高い海は、くじに入れない。スマホの入口では、月が 17° あたりから上の文字に重なり始める
const MAX_ALTITUDE = 19
// 昇ってから、これより長くたった海は、くじに入れない（分）
const FRESH_MIN = 100
// ただし、月がこれより低ければ、昇ってからこれだけ（分）たっていてもよい。極地の月は、低いまま、ゆっくり昇っていくため
const LOW_ALTITUDE = 9
const SLOW_MIN = 300

const SPAN_MIN = 360 // 6 時間前までさかのぼって月の出を探す（SLOW_MIN と、海が続く 30 分を足したより長くする）
const STEP_MIN = 5 // 5 分ごとに月の高さを見て、そのあいだは直線でつなぐ
const SIN_RISE = Math.sin(RISE_ALTITUDE * RAD)

type Sea = {
  port: FathomPort
  /** くじで使う、海ごとの決まった数と、当たりやすさ（年ごと） */
  key: number
  weights: number[]
  /** 候補点の向き（地球の中心から見た長さ 1 の矢印。x は経度 0、z は北極）。x, y, z の順に並べる */
  dirs: Float64Array
}

/** 名前から、いつも同じ 32 ビットの数を作る（FNV-1a） */
function keyOf(name: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193)
  return h
}

let seas: Sea[] | null = null
function allSeas(): Sea[] {
  if (seas) return seas
  seas = PORTS.filter((port) => OFFSHORE[port.name]).map((port) => {
    const { points } = OFFSHORE[port.name]
    const dirs = new Float64Array((points.length / 2) * 3)
    for (let i = 0, d = 0; i < points.length; i += 2) {
      const lat = points[i] * RAD, lon = points[i + 1] * RAD
      dirs[d++] = Math.cos(lat) * Math.cos(lon)
      dirs[d++] = Math.cos(lat) * Math.sin(lon)
      dirs[d++] = Math.sin(lat)
    }
    return { port, key: keyOf(port.name), weights: SEA_WEIGHTS[port.name] ?? [1], dirs }
  })
  return seas
}

/** 月の向き（候補点の矢印と同じ軸）と距離。候補点の矢印との内積が、地球の中心から見た月の高さの sin になる */
type Moon = { x: number; y: number; z: number; dist: number }
function moonAt(ms: number): Moon {
  const m = moonEquatorial(ms)
  const lon = m.ra - m.sidereal // 月の真下の経度
  return { x: Math.cos(m.dec) * Math.cos(lon), y: Math.cos(m.dec) * Math.sin(lon), z: Math.sin(m.dec), dist: m.dist }
}
/** 海面から見た高さ（度）を、地球の中心から見た高さの sin にする */
const sinSeen = (altitude: number, m: Moon) => Math.sin(seenFromCentre(altitude * RAD, m.dist))

/** その時刻に、昇って間もない月が低く見える点が、それぞれの海にあるか */
function lowMoonSeas(ms: number): boolean[] {
  const now = moonAt(ms), fresh = moonAt(ms - FRESH_MIN * 60_000), past = moonAt(ms - SLOW_MIN * 60_000)
  const min = sinSeen(MIN_ALTITUDE, now), low = sinSeen(LOW_ALTITUDE, now), max = sinSeen(MAX_ALTITUDE, now)
  return allSeas().map(({ dirs }) => {
    for (let i = 0; i < dirs.length; i += 3) {
      const x = dirs[i], y = dirs[i + 1], z = dirs[i + 2]
      const s = x * now.x + y * now.y + z * now.z
      if (s < min || s > max) continue
      if (y * now.x - x * now.y >= 0) continue // もう沈んでいく途中（月の真下より東にある）
      // 前の時刻に水平線の下にあったなら、そのあとに昇った
      const before = s <= low ? past : fresh
      if (x * before.x + y * before.y + z * before.z < SIN_RISE) return true
    }
    return false
  })
}

/** その 30 分のくじに入る海（PORTS の何番目か）。30 分の初めにも終わりにも、低い月が見えるもの */
export function seasInSlot(slot: number): number[] {
  const start = lowMoonSeas(slot * SLOT_MS), end = lowMoonSeas((slot + 1) * SLOT_MS)
  return start.flatMap((ok, i) => (ok && end[i] ? [i] : []))
}

/** 30 分の区切りと海から、0 と 1 のあいだの決まった数を作る（くじ）。並びに偏りが出ないように、よくかき混ぜる */
function draw(slot: number, key: number): number {
  let h = (key + Math.imul(slot, 0x9e3779b1)) | 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return ((h >>> 0) + 0.5) / 2 ** 32
}

/** 渡した海の候補点のうち、いま月が 2° 以上昇っていて、いちばん最近昇った点 */
function latestRise(list: Sea[], ms: number): { sea: Sea; index: number; agoMin: number } | null {
  // k = 0 がいま。月の位置は場所によらないので、先に時刻ごとに求めておく
  const moons = Array.from({ length: SPAN_MIN / STEP_MIN + 1 }, (_, k) => moonAt(ms - k * STEP_MIN * 60_000))
  const min = sinSeen(MIN_ALTITUDE, moons[0])
  let best: { sea: Sea; index: number; agoMin: number } | null = null
  for (const sea of list) {
    for (let i = 0; i < sea.dirs.length; i += 3) {
      const x = sea.dirs[i], y = sea.dirs[i + 1], z = sea.dirs[i + 2]
      const sinAlt = (m: Moon) => x * m.x + y * m.y + z * m.z
      let cur = sinAlt(moons[0])
      if (cur < min || cur <= sinAlt(moons[1])) continue // まだ低いか、もう沈んでいく途中
      // いまからさかのぼって、月の出（下から上へ変わる所）を探す。もっと最近昇った点がもうあれば、そこでやめる
      for (let k = 0; k + 1 < moons.length && k * STEP_MIN < (best?.agoMin ?? Infinity); k++) {
        const prev = sinAlt(moons[k + 1])
        if (prev < SIN_RISE && cur >= SIN_RISE) {
          const agoMin = (k + (cur - SIN_RISE) / (cur - prev)) * STEP_MIN
          if (!best || agoMin < best.agoMin) best = { sea, index: i / 3, agoMin }
          break
        }
        cur = prev
      }
    }
  }
  return best
}

const slotCache = new Map<number, Sea>()
/** その 30 分の海を、くじで決める。当たりやすさが 2 倍の海は、2 倍選ばれやすい */
function seaOfSlot(slot: number): Sea {
  const hit = slotCache.get(slot)
  if (hit) return hit
  const all = allSeas()
  const year = new Date(slot * SLOT_MS).getUTCFullYear() - WEIGHTS_FROM
  let chosen: Sea | null = null
  let first = Infinity
  for (const i of seasInSlot(slot)) {
    const { key, weights } = all[i]
    const t = -Math.log(draw(slot, key)) / weights[((year % weights.length) + weights.length) % weights.length]
    if (t < first) { first = t; chosen = all[i] }
  }
  // 低い月が見える海が 1 つもない 30 分（多い年で 200 回に 1 回ほど）は、全部の海の中で、いちばん最近昇った点のある海にする
  const sea = chosen ?? latestRise(all, slot * SLOT_MS)?.sea ?? all[0]
  if (slotCache.size > 64) slotCache.clear()
  slotCache.set(slot, sea)
  return sea
}

/** その海の候補点のうち、いま月がいちばん高く見える点 */
function highestMoon({ dirs }: Sea, ms: number): number {
  const m = moonAt(ms)
  let best = 0, top = -2
  for (let i = 0; i < dirs.length; i += 3) {
    const s = dirs[i] * m.x + dirs[i + 1] * m.y + dirs[i + 2] * m.z
    if (s > top) { top = s; best = i / 3 }
  }
  return best
}

function choose(startMs: number): DiveSea {
  const sea = seaOfSlot(Math.floor(startMs / SLOT_MS))
  const rise = latestRise([sea], startMs)
  const { points, depths } = OFFSHORE[sea.port.name]
  const index = rise?.index ?? highestMoon(sea, startMs) // 月の出が見つからないことは、まずない。そのときも、月は見えるようにする
  return {
    port: sea.port,
    point: { lat: points[index * 2], lon: points[index * 2 + 1] },
    seabedDepth: depths[index],
    pointIndex: index,
    moonriseOffsetMin: rise ? -Math.round(rise.agoMin) : null,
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
