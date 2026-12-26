// 入口の夜空の流れ星（docs/rules-draft.md「流星群」）。
// 地球は毎年同じ時期に、彗星などが残した砂粒の帯を横切る。砂粒が空気にぶつかって光るのが流星群の流れ星。
//
// - いつ、どの向きから、どれだけ来るか：下の表（IMO と Jenniskens, 1994）
// - その海で、その時刻に、いくつ見えるはずか：飛んでくる向きの高さと、画面に見えている空の明るさ（月明かりや薄明）から決める
// - 流れ星は、高さ 100 km ほどの所を、飛んでくる向きから遠ざかるように飛ばす。画面で見える長さと速さは、そこから決まる
// - 画面に入る空は、空全体のごく一部。そのままの数ではまず見られないので、空全体で見えるはずの数を画面の中に見せる
import { CLOUDY } from './moonWord'
import { computeSky } from './sky'
import { faintestStar, fromGround, luminanceAt, precess, turnTo } from './stars'
import { lunarEclipse } from '@/lib/weather/eclipse'
import { moonState } from '@/lib/weather/moon'
import { places, type Vec } from '@/lib/weather/places'
import { sunPosition } from '@/lib/weather/sun'

const RAD = Math.PI / 180

type Shower = {
  name: string
  /** いちばん多いときの、太陽の黄経（度、2000 年の向き） */
  peak: number
  /** そのとき、暗い空の真上から飛んでくるとしたら、1 時間にいくつ見えるか（ZHR） */
  most: number
  /** 飛んでくる向き（放射点）の赤経と赤緯（度）と、1 日にどれだけ動くか */
  from: [number, number, number, number]
  /** 速さ（km/秒） */
  speed: number
  /** 1 等級暗くなると、数が何倍になるか */
  faintMore: number
  /** 前後の増え減り：太陽の黄経 1° ごとに 10 の何乗になるか（いちばん多いときの前、あと）と、その分の割合。山が 2 つ重なるものは 2 行 */
  slopes: [share: number, before: number, after: number][]
}

// 時期・数・向き・速さは、IMO（国際流星機構）の表をもとにした Wikipedia の一覧（2026 年）。1 日の動きと増え減りは Jenniskens（1994）、
// 暗い流れ星の割合は Dutch Meteor Society の表（docs/rules-draft.md の 5 章）。1 時間に 10 個以上になるものだけを入れる
const SHOWERS: Shower[] = [
  { name: 'しぶんぎ座流星群', peak: 283.15, most: 80, from: [229.5, 49, 0.6, -0.3], speed: 41, faintMore: 2.5, slopes: [[110, 2.5, 2.5], [20, 0.37, 0.45]] },
  { name: '4月こと座流星群', peak: 32.32, most: 18, from: [271.5, 34, 1.2, 0.2], speed: 49, faintMore: 2.7, slopes: [[1, 0.22, 0.22]] },
  { name: 'みずがめ座エータ流星群', peak: 45.5, most: 50, from: [337.5, -1, 0.9, 0.3], speed: 66, faintMore: 2.7, slopes: [[1, 0.08, 0.08]] },
  { name: 'みずがめ座デルタ南流星群', peak: 128, most: 25, from: [340.5, -16, 0.8, 0.2], speed: 41, faintMore: 3.3, slopes: [[1, 0.091, 0.091]] },
  { name: 'ペルセウス座流星群', peak: 140, most: 100, from: [48, 58, 1.3, 0.1], speed: 59, faintMore: 2.5, slopes: [[70, 0.35, 0.35], [23, 0.05, 0.092]] },
  { name: 'オリオン座流星群', peak: 208, most: 20, from: [94.5, 16, 0.7, 0.1], speed: 66, faintMore: 3.1, slopes: [[1, 0.12, 0.12]] },
  { name: 'しし座流星群', peak: 235.27, most: 15, from: [151.5, 22, 1, -0.4], speed: 71, faintMore: 3.4, slopes: [[19, 0.55, 0.55], [4, 0.025, 0.15]] },
  { name: 'ふたご座流星群', peak: 262.2, most: 150, from: [112.5, 33, 1, 0.1], speed: 35, faintMore: 2.6, slopes: [[74, 0.59, 0.81], [18, 0.09, 0.31]] },
  { name: 'こぐま座流星群', peak: 270.7, most: 10, from: [217.5, 76, -0.2, -0.3], speed: 33, faintMore: 3.4, slopes: [[10, 0.9, 0.9], [2, 0.08, 0.2]] },
]

/** 太陽の黄経（度、2000 年の向き）。地球がその年の道のどこにいるかを表し、流星群の時期はこれで決まる */
export function sunLongitude(ms: number): number {
  const [x, y, z] = places(ms).sun, tilt = 23.4393 * RAD
  const centuries = (ms / 86_400_000 - 10957.5) / 36525
  return (Math.atan2(y * Math.cos(tilt) + z * Math.sin(tilt), x) / RAD - 1.39697 * centuries + 360) % 360
}

/** その日の、流星群の強さ（ZHR） */
function strength({ peak, most, slopes }: Shower, longitude: number): number {
  const away = ((longitude - peak + 540) % 360) - 180
  const total = slopes.reduce((sum, [share]) => sum + share, 0)
  return most * slopes.reduce((sum, [share, before, after]) => sum + (share / total) * Math.pow(10, -(away < 0 ? before : after) * Math.abs(away)), 0)
}

export type ShowerNow = {
  name: string
  /** 空に雲がなければ、空全体で 1 時間にいくつ見えるはずか */
  perHour: number
  /** 飛んでくる向き（東、北、上） */
  from: Vec
  speed: number
  faintMore: number
}

type Point = { lat: number, lon: number }

let last: { key: string, showers: ShowerNow[] } | null = null
/** その海から、いま流れ星が見えるはずの流星群。多い順 */
export function showersNow(point: Point, ms: number, clouds: number): ShowerNow[] {
  const minute = Math.floor(ms / 60_000) * 60_000
  const key = `${point.lat},${point.lon},${minute},${clouds}`
  if (last?.key !== key) last = { key, showers: findShowers(point, minute, clouds) }
  return last.showers
}

function findShowers({ lat, lon }: Point, ms: number, clouds: number): ShowerNow[] {
  const sun = sunPosition(ms, lat, lon)
  if (sun.altitude > -6) return []
  const longitude = sunLongitude(ms), days = ms / 86_400_000 - 10957.5
  const turn = precess(days), stand = fromGround(ms, lat, lon)
  const coming = SHOWERS.map((shower) => {
    const [ra, dec, raStep, decStep] = shower.from
    const away = ((longitude - shower.peak + 540) % 360) - 180
    return { shower, now: strength(shower, longitude), from: stand(turn(turnTo((ra + raStep * away) * RAD, (dec + decStep * away) * RAD))) }
  }).filter(({ now, from }) => now >= 1 && from[2] > 0.02)
  if (!coming.length) return []
  // 画面に見えている空（月の方角）の、高さ 20° あたりの明るさで数える。画面の空が夜明けで明るければ、星と同じように、流れ星も見えない
  const moon = moonState(ms, lat, lon)
  const { luminance } = computeSky({
    sunAltitude: sun.altitude, sunAzimuth: sun.azimuth, moonAltitude: moon.altitude, moonAzimuth: moon.azimuth, moonIllumination: moon.illumination,
    clouds, viewAzimuth: moon.azimuth, halfWidthDeg: 5, moonLight: lunarEclipse(ms, lat, lon)?.light ?? 1,
  })
  const faintest = Math.min(6.5, faintestStar(luminanceAt(luminance, 20, 0, 5)))
  return coming
    .map(({ shower, now, from }) => ({ name: shower.name, perHour: now * from[2] * Math.pow(shower.faintMore, faintest - 6.5), from, speed: shower.speed, faintMore: shower.faintMore }))
    .sort((a, b) => b.perHour - a.perHour)
}

/** 1 時間にこれより多く見えるはずなら、入口でそのことを言う（10 分に 1 つほど。作り手が決めた） */
const WORTH_SAYING = 6
/** 流星群の夜に、入口で、いつもの月の文の代わりに言う。言うほど見えないときは null。clouds が null なら、雲のことは分からない */
export function showerWord(point: Point, ms: number, clouds: number | null): string | null {
  if (clouds == null || clouds >= CLOUDY) return null
  const [top] = showersNow(point, ms, clouds)
  return top && top.perHour * (1 - clouds / 100) >= WORTH_SAYING ? `${top.name}が見える時期です` : null
}

/** この長さごとに、流れ星が出るかどうかを決める */
export const SLOT_MS = 10_000

export type Meteor = {
  shower: ShowerNow
  /** 光り始める時刻 */
  at: number
  /** 道の真ん中が、画面の空のどこに来るか（左から右、水平線から上の端。0..1） */
  across: number
  up: number
  /** やっと見える星より、何等級明るいか */
  over: number
}

/** slot 番目の 10 秒に出る流れ星。時刻と海だけで決まるので、同じ海を開いている人には、同じ時刻に流れる */
export function meteorIn(slot: number, showers: ShowerNow[], { lat, lon }: Point): Meteor | null {
  const roll = dice(`${lat},${lon},${slot}`)
  let pick = (roll() * 3_600_000) / SLOT_MS
  const shower = showers.find((s) => (pick -= s.perHour) < 0)
  if (!shower) return null
  // 目に入るのは、やっと見える星より 2〜5 等級明るいものが多い（暗いものほど数は多いが、気づきにくい）
  const over = 1 - (0.69 / Math.log(shower.faintMore)) * Math.log(Math.max(1e-9, roll() * roll() * roll()))
  return { shower, at: slot * SLOT_MS + roll() * (SLOT_MS - 1500), across: roll(), up: roll(), over: Math.min(9, over) }
}

/** 文字の並びから決まる、0..1 のばらばらの数 */
function dice(text: string): () => number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return () => {
    h = (h + 0x6d2b79f5) | 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EARTH_KM = 6371

/**
 * 流れ星の道。middle は道の真ん中が見える向き、from は飛んでくる向き、steep は飛んでくる向きの高さの sin。
 * 光り始める高さと消える高さは、速いものほど高い（35 km/秒で 99〜86 km、66 km/秒で 111〜97 km）
 */
export function flight(middle: Vec, from: Vec, steep: number, speed: number): { start: Vec, end: Vec, seconds: number } {
  const top = 85 + 0.4 * speed, bottom = 74 + 0.35 * speed
  // 低い角度で入るものほど、長く飛ぶ
  const length = (top - bottom) / Math.max(0.2, steep)
  const height = (top + bottom) / 2, rise = EARTH_KM * middle[1]
  const distance = Math.sqrt(rise * rise + 2 * EARTH_KM * height + height * height) - rise
  const at = (k: number): Vec => [0, 1, 2].map((i) => middle[i] * distance - from[i] * length * k) as Vec
  return { start: at(-0.5), end: at(0.5), seconds: length / speed }
}
