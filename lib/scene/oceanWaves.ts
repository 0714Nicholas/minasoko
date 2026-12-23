import { swellFromWind } from './swell'

// 入口の海の波（docs/rules-draft.md「入口の海の波」）。
// 波の高さのデータは無いので、風の速さだけから決める。その風が長く吹き続けて、十分に育った海（Pierson–Moskowitz の式）とみなす。
// - 長さ 0.7〜800 m の波を、風の向きを中心に散らばらせて足し合わせる。それぞれの波の高さは式から、進む速さは深い海の波の決まりから出す
// - 波の数と、散らばり方は、作り手が決めた
//
// 波の向きは「風の進む向き」を x とした座標で持つ（風の向きが変わっても、波の組み合わせは変わらない）
const G = 9.81
const ALPHA = 0.0081
const BETA = 0.74

/** 波を長さで 3 組に分け、それぞれ正方形の絵にして、くり返し並べる（tile：1 辺の長さ m） */
export const WAVE_SETS = [
  { tile: 1600, longest: 800, shortest: 60, spread: 0.45 },
  { tile: 149, longest: 60, shortest: 8, spread: 0.55 },
  { tile: 19, longest: 8, shortest: 0.7, spread: 0.8 },
] as const
const BANDS = 8
const PER_BAND = 3
export const WAVES_PER_SET = BANDS * PER_BAND

type Wave = { nx: number, ny: number, k: number, omega: number, phase: number, from: number, to: number }

/** 山がとがり、谷が平らな波の形（平均 0、ばらつきは sin と同じ） */
const SHAPE = 0.8593
const SHAPE_MEAN = 1.2661
const shape = (theta: number) => SHAPE * (Math.exp(Math.sin(theta)) - SHAPE_MEAN)

function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SETS: Wave[][] = WAVE_SETS.map(({ tile, longest, shortest, spread }, set) => {
  const rand = random(20261223 + set)
  const used = new Set<string>()
  const waves: Wave[] = []
  const step = Math.pow(longest / shortest, 1 / BANDS)
  for (let b = 0; b < BANDS; b++) {
    const long = longest / Math.pow(step, b)
    const short = long / step
    for (let i = 0; i < PER_BAND; i++) {
      let nx = 1, ny = 0
      // 絵の端がつながるように、1 辺にちょうど整数個の波が入る向きと長さを選ぶ
      for (let tries = 0; tries < 40; tries++) {
        const n = tile / (short * Math.pow(step, (i + rand()) / PER_BAND))
        const angle = ((i - 1) * 0.9 + (rand() - 0.5) * 1.2) * spread * (1 + tries * 0.06)
        nx = Math.round(n * Math.cos(angle))
        ny = Math.round(n * Math.sin(angle))
        if ((nx || ny) && !used.has(`${nx},${ny}`)) break
      }
      used.add(`${nx},${ny}`)
      const k = (2 * Math.PI * Math.hypot(nx, ny)) / tile
      waves.push({
        nx, ny, k, omega: Math.sqrt(G * k), phase: rand() * 2 * Math.PI,
        from: Math.sqrt((G * 2 * Math.PI) / long), to: Math.sqrt((G * 2 * Math.PI) / short),
      })
    }
  }
  return waves
})

/** 角振動数 from〜to の波の、高さのばらつき（分散、m²） */
function bandVariance(u: number, from: number, to: number) {
  const part = (w: number) => Math.exp(-BETA * Math.pow(G / (u * w), 4))
  return ((ALPHA * Math.pow(u, 4)) / (4 * BETA * G * G)) * (part(to) - part(from))
}

export type Sea = {
  wind: number
  /** 組ごとの、波の振幅（m） */
  amplitudes: Float32Array[]
  /** 組ごとの、高さの標準偏差（m）と、傾きの分散 */
  height: [number, number, number]
  slope: [number, number, number]
}

export function seaFromWind(windSpeed: number): Sea {
  const u = Math.min(25, Math.max(1.5, windSpeed))
  const height: number[] = [], slope: number[] = []
  const amplitudes = SETS.map((waves) => {
    let h = 0, s = 0
    const amps = new Float32Array(waves.length)
    waves.forEach((w, i) => {
      const variance = bandVariance(u, w.from, w.to) / PER_BAND
      amps[i] = Math.sqrt(2 * variance)
      h += variance
      s += variance * w.k * w.k
    })
    height.push(Math.sqrt(h)); slope.push(s)
    return amps
  })
  return { wind: u, amplitudes, height: height as Sea['height'], slope: slope as Sea['slope'] }
}

/** 描くための波の一覧。1 本につき、横と縦の波の数、振幅、いまの位相 */
export function writeWaves(sea: Sea, set: number, time: number, out: Float32Array) {
  SETS[set].forEach((w, i) => {
    out[i * 4] = w.nx
    out[i * 4 + 1] = w.ny
    out[i * 4 + 2] = sea.amplitudes[set][i]
    out[i * 4 + 3] = (w.phase - w.omega * time) % (2 * Math.PI)
  })
}

/** 自分のいる所の、長い波（8 m より長いもの）の高さ（m） */
export function heightHere(sea: Sea, time: number): number {
  let h = 0
  for (let set = 0; set < 2; set++) {
    SETS[set].forEach((w, i) => { h += sea.amplitudes[set][i] * shape(w.phase - w.omega * time) })
  }
  return h
}

/** 有義波高（m）。水の中の雪の揺れ（lib/scene/swell.ts）と同じ、十分に育った海の値 */
export const significantHeight = (windSpeed: number) => swellFromWind(windSpeed).amplitude * 2

export const WAVE_SHAPE_GLSL = `
  // 山がとがり、谷が平らな波。x：高さ、y：傾きのもと
  vec2 waveShape(float theta) {
    float e = ${SHAPE.toFixed(4)} * exp(sin(theta));
    return vec2(e - ${(SHAPE * SHAPE_MEAN).toFixed(4)}, e * cos(theta));
  }
`
