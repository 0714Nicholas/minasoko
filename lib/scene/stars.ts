// 入口の夜空の星（docs/rules-draft.md「星」）。その海から、その時刻に、その方角に見える本物の星と惑星を、本当の位置に置く。
// 季節で見える星が変わるのも、南半球で星座が逆さに見えるのも、この計算から自然に出てくる。
//
// - 星の位置と明るさと色は lib/scene/starList.ts。地球の軸の向きのゆっくりした変化（歳差）を入れて、その日の向きに直す
// - 惑星は JPL の「Approximate Positions of the Planets」の表（1800〜2050 年）から計算する
// - 見えるかどうかは、そこの空の明るさ（lib/scene/sky.ts）と、空気で弱まった星の明るさで決める。
//   月が明るい夜や、明け方と夕方には、暗い星から消えていく
import { SKY_COLUMNS, SKY_ROWS, spectrumColour, VERTICAL_DEPTH } from './sky'
import { STAR_LIST } from './starList'
import { places, refraction, type Vec } from '@/lib/weather/places'

const RAD = Math.PI / 180
const J2000 = 2451545

/** 空の上の点（その日の赤道を基準にした、長さ 1 の向き）と、明るさ（等級）と、色を決める温度（K） */
type Body = { dir: Vec, magnitude: number, kelvin: number, planet: boolean }

/** 赤経と赤緯（ラジアン）を、向きにする */
export const turnTo = (ra: number, dec: number): Vec => [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)]
const daysOf = (ms: number) => ms / 86_400_000 + 2440587.5 - J2000

/** 2000 年の向きを、その日の向きに直す（IAU 1976 の歳差） */
export function precess(days: number): (v: Vec) => Vec {
  const t = days / 36525, arc = RAD / 3600
  const zeta = (2306.2181 * t + 0.30188 * t * t) * arc
  const z = (2306.2181 * t + 1.09468 * t * t) * arc
  const theta = (2004.3109 * t - 0.42665 * t * t) * arc
  const [cz, sz, ct, st, cg, sg] = [Math.cos(z), Math.sin(z), Math.cos(theta), Math.sin(theta), Math.cos(zeta), Math.sin(zeta)]
  return ([x, y, w]) => [
    (cz * ct * cg - sz * sg) * x - (cz * ct * sg + sz * cg) * y - cz * st * w,
    (sz * ct * cg + cz * sg) * x - (sz * ct * sg - cz * cg) * y - sz * st * w,
    st * cg * x - st * sg * y + ct * w,
  ]
}

/** 星の色（B−V）から、同じ色に光る物の温度（Ballesteros, 2012） */
const kelvinOf = (bv: number) => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62))

let list: Body[] | null = null
function catalogue(): Body[] {
  if (list) return list
  list = []
  for (const line of STAR_LIST.split('\n')) {
    const [, ra, dec, v, bv] = line.split(' ')
    if (!bv) continue
    const hours = Number(ra.slice(0, 2)) + Number(ra.slice(2, 4)) / 60 + Number(ra.slice(4, 6)) / 3600
    const degrees = (dec[0] === '-' ? -1 : 1) * (Number(dec.slice(1, 3)) + Number(dec.slice(3, 5)) / 60)
    list.push({ dir: turnTo(hours * 15 * RAD, degrees * RAD), magnitude: Number(v), kelvin: kelvinOf(Number(bv)), planet: false })
  }
  return list
}

// 惑星の軌道（JPL の表 1）。長い半径（天文単位）、つぶれ具合、傾き、平均の位置、太陽にいちばん近い所の向き、軌道が黄道を横切る向き（度）と、
// それぞれの 100 年あたりの変わり方
const EARTH = [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0]
const PLANETS: { orbit: number[], kelvin: number }[] = [
  { orbit: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.2503235, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081], kelvin: 5000 },
  { orbit: [0.72333566, 0.0000039, 0.00677672, -0.00004107, 3.39467605, -0.0007889, 181.9790995, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418], kelvin: 5400 },
  { orbit: [1.52371034, 0.00001847, 0.0933941, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343], kelvin: 3700 },
  { orbit: [5.202887, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106], kelvin: 5200 },
  { orbit: [9.53667594, -0.0012506, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794], kelvin: 4800 },
]

/** 太陽から見た位置（2000 年の黄道を基準、天文単位） */
function aroundSun(orbit: number[], days: number): Vec {
  const t = days / 36525
  const at = (i: number) => orbit[i * 2] + orbit[i * 2 + 1] * t
  const a = at(0), e = at(1), tilt = at(2) * RAD, peri = at(4), node = at(5)
  const mean = ((((at(3) - peri) % 360) + 540) % 360 - 180) * RAD
  // ケプラーの式を解く
  let k = mean + e * Math.sin(mean)
  for (let i = 0; i < 6; i++) k -= (k - e * Math.sin(k) - mean) / (1 - e * Math.cos(k))
  const x = a * (Math.cos(k) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(k)
  const w = (peri - node) * RAD, n = node * RAD
  const [cw, sw, cn, sn, ci, si] = [Math.cos(w), Math.sin(w), Math.cos(n), Math.sin(n), Math.cos(tilt), Math.sin(tilt)]
  return [(cw * cn - sw * sn * ci) * x - (sw * cn + cw * sn * ci) * y, (cw * sn + sw * cn * ci) * x - (sw * sn - cw * cn * ci) * y, sw * si * x + cw * si * y]
}

/** 惑星の明るさ（等級）。r は太陽から、d は地球からの距離、i は太陽と地球のあいだの角度（度）。Meeus 41 章の式 */
function planetMagnitude(index: number, r: number, d: number, i: number, ringTilt: number): number {
  const far = 5 * Math.log10(r * d)
  switch (index) {
    case 0: return -0.42 + far + 0.038 * i - 0.000273 * i * i + 0.000002 * i ** 3
    case 1: return -4.4 + far + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i ** 3
    case 2: return -1.52 + far + 0.016 * i
    case 3: return -9.4 + far + 0.005 * i
    default: return -8.88 + far + 0.044 * i - 2.6 * ringTilt + 1.25 * ringTilt * ringTilt
  }
}

/** 地球から見た惑星（水星・金星・火星・木星・土星） */
export function planets(ms: number): Body[] {
  const days = daysOf(ms), turn = precess(days)
  const earth = aroundSun(EARTH, days)
  const tilt = 23.43928 * RAD
  return PLANETS.map(({ orbit, kelvin }, index) => {
    let from: Vec = [0, 0, 0], away = 0, sunTo: Vec = [0, 0, 0]
    // 光が届くまでのあいだに、惑星は少し進んでいる（0.0057755 日／天文単位）
    for (let step = 0; step < 2; step++) {
      sunTo = aroundSun(orbit, days - away * 0.0057755)
      from = [sunTo[0] - earth[0], sunTo[1] - earth[1], sunTo[2] - earth[2]]
      away = Math.hypot(...from)
    }
    const r = Math.hypot(...sunTo)
    const phase = Math.acos(Math.max(-1, Math.min(1, (from[0] * sunTo[0] + from[1] * sunTo[1] + from[2] * sunTo[2]) / (r * away)))) / RAD
    // 土星の輪の傾き（輪が大きく開いて見えるほど、明るい）
    const lon = Math.atan2(from[1], from[0]), lat = Math.asin(from[2] / away)
    const ringTilt = Math.abs(Math.sin(28.07 * RAD) * Math.cos(lat) * Math.sin(lon - 169.51 * RAD) - Math.cos(28.07 * RAD) * Math.sin(lat))
    const [x, y, z] = from.map((v) => v / away)
    return {
      dir: turn([x, Math.cos(tilt) * y - Math.sin(tilt) * z, Math.sin(tilt) * y + Math.cos(tilt) * z]),
      magnitude: planetMagnitude(index, r, away, phase, ringTilt), kelvin, planet: true,
    }
  })
}

let turned: { month: number, stars: Body[] } | null = null
/** その月の向きに直した星（軸の向きは 1 年に 0.014° しか変わらないので、月に 1 回でよい） */
function starsOf(ms: number): Body[] {
  const month = Math.floor(daysOf(ms) / 30)
  if (turned?.month !== month) {
    const turn = precess(daysOf(ms))
    turned = { month, stars: catalogue().map((s) => ({ ...s, dir: turn(s.dir) })) }
  }
  return turned!.stars
}

/** その日の赤道を基準にした向きを、その場所に立って見た向き（東、北、上）にする */
export function fromGround(ms: number, lat: number, lon: number): (v: Vec) => Vec {
  const here = (places(ms).sidereal + lon) * RAD
  const [sl, cl, sh, ch] = [Math.sin(lat * RAD), Math.cos(lat * RAD), Math.sin(here), Math.cos(here)]
  return ([x, y, z]) => {
    const toMeridian = x * ch + y * sh
    return [y * ch - x * sh, z * cl - toMeridian * sl, toMeridian * cl + z * sl]
  }
}

/** 高さ h（度、見える高さ）で、星の光が通る空気の厚さ。真上を 1 とする（Kasten & Young, 1989） */
const airMass = (h: number) => 1 / (Math.sin(h * RAD) + 0.50572 * Math.pow(h + 6.07995, -1.6364))
/** 空気の厚さ 1 で、何等級暗くなるか（空の色の計算と同じ、海の上の空気） */
const DIMMING = (2.5 / Math.LN10) * VERTICAL_DEPTH[Math.round((550 - 400) / 20)]

/**
 * 明るさ L（cd/m²）の空で、肉眼に見えるいちばん暗い星（等級）。
 * 暗い空と明るい空で値を替える Hecht（1947）の式（Schaefer, 1990 が星の見え方に使ったもの）
 */
export function faintestStar(L: number): number {
  const sky = L / 3.183e-6 // ナノランベルト
  const [c, k] = sky < 1500 ? [10 ** -9.8, 10 ** -1.9] : [10 ** -8.35, 10 ** -5.9]
  return -16.57 - 2.5 * Math.log10(c * (1 + Math.sqrt(k * sky)) ** 2)
}

// ここから下の 5 つは、画面でどう見せるかの値（作り手が決めた）
/** やっと見える星の、画面の光の強さ */
const FAINTEST_LIGHT = 0.2
/** 1 等級明るいと、光が何倍になるか（10 の何乗か）。本当は 0.4 だが、画面では明るい星と暗い星の差が大きすぎるので縮める */
const STEP = 0.145
/** 星の光の広がり（ポイント）。これより明るくできないときは、大きさを広げる */
const SPREAD = 0.62
/** 色が分かるのは、これより明るい星だけ（等級）。目は、暗い光の色を感じない */
const COLOUR_FROM = 2.8
const COLOUR_FULL = 0.3

/** やっと見える星より over 等級明るい光の、画面の強さ（0..1）と広がり（ポイント） */
export function shine(over: number, share = 1): { peak: number, spread: number } {
  const light = FAINTEST_LIGHT * Math.pow(10, STEP * over) * share, peak = Math.min(1, light)
  return { peak, spread: SPREAD * Math.sqrt(light / peak) }
}

export type StarField = {
  count: number
  /** 見ている向きから見た、星の向き（右、上、前）。屈折で持ち上がった、見える向き */
  direction: Float32Array
  /** 画面の色（明るさを掛けたもの） */
  colour: Float32Array
  /** 光の広がり（ポイント）、またたきの強さ、またたきの時期 0..1 */
  shape: Float32Array
}

export type StarInput = {
  ms: number
  lat: number
  lon: number
  /** 見ている向き（方位、度）と、画面の左右の端までの角度（度） */
  viewAzimuth: number
  halfWidthDeg: number
  /** 空の明るさの表（cd/m²。computeSky の luminance） */
  luminance: ArrayLike<number>
  /** 月の見える高さと方位（度）と、満月を 1 とした月の光 */
  moonAltitude: number
  moonAzimuth: number
  moonLight: number
}

/** その海の空に、いま見えている星と惑星 */
export function starField(input: StarInput): StarField {
  const { viewAzimuth, halfWidthDeg } = input
  const stand = fromGround(input.ms, input.lat, input.lon)
  const [sv, cv] = [Math.sin(viewAzimuth * RAD), Math.cos(viewAzimuth * RAD)]
  // 月のまぶしさ：目の中で散らばった月の光が、まわりの空を明るく見せる（Stiles と Holladay の式）。満月で約 0.27 ルクス
  const moonDir = lookAt(input.moonAltitude, input.moonAzimuth - viewAzimuth)
  const moonLux = input.moonAltitude > -0.5 ? 0.27 * input.moonLight * Math.pow(10, -0.4 * DIMMING * airMass(Math.max(0, input.moonAltitude))) : 0

  const dirs: number[] = [], colours: number[] = [], shapes: number[] = []
  let index = 0
  for (const body of [...planets(input.ms), ...starsOf(input.ms)]) {
    index++
    const [east, north, up] = stand(body.dir)
    if (up < -0.02) continue
    const ahead = north * cv + east * sv
    if (ahead < 0.2) continue
    const right = east * cv - north * sv
    const altitude = Math.asin(Math.min(1, up)) / RAD
    const seen = altitude + refraction(altitude)
    if (seen < 0) continue
    // 屈折で持ち上がったぶん、上へずらす
    const flat = Math.cos(seen * RAD) / Math.max(1e-6, Math.hypot(ahead, right))
    const dir: Vec = [right * flat, Math.sin(seen * RAD), ahead * flat]

    const air = airMass(seen)
    const magnitude = body.magnitude + DIMMING * air
    let sky = luminanceAt(input.luminance, seen, Math.atan2(right, ahead) / RAD, halfWidthDeg)
    if (moonLux > 0) {
      const apart = Math.acos(Math.max(-1, Math.min(1, dir[0] * moonDir[0] + dir[1] * moonDir[1] + dir[2] * moonDir[2]))) / RAD
      sky += (10 * moonLux) / Math.max(1, apart) ** 2
    }
    const over = faintestStar(sky) - magnitude
    if (over < -0.4) continue
    const edge = Math.min(1, (over + 0.4) / 0.9)
    const { peak, spread } = shine(over, edge * edge * (3 - 2 * edge))
    const tint = spectrumColour(body.kelvin, air)
    const vivid = Math.max(0, Math.min(1, (COLOUR_FROM - magnitude) / (COLOUR_FROM - COLOUR_FULL)))
    dirs.push(...dir)
    for (let k = 0; k < 3; k++) colours.push(peak * (1 + (tint[k] - 1) * vivid))
    // またたき：空気の厚い低い所ほど強い。惑星は点ではなく小さな円なので、ほとんどまたたかない
    const flicker = (0.10 + 0.28 * Math.exp(-seen / 10)) * (body.planet ? 0.15 : 1)
    shapes.push(spread, flicker, (index * 0.61803) % 1)
  }
  return { count: shapes.length / 3, direction: new Float32Array(dirs), colour: new Float32Array(colours), shape: new Float32Array(shapes) }
}

/** 高さと、見ている向きからの角度（度）を、向き（右、上、前）にする */
function lookAt(alt: number, az: number): Vec {
  return [Math.sin(az * RAD) * Math.cos(alt * RAD), Math.sin(alt * RAD), Math.cos(az * RAD) * Math.cos(alt * RAD)]
}

/** 空の明るさの表（列は左から右、行は地平線から天頂）を、高さと横の角度で読む */
export function luminanceAt(table: ArrayLike<number>, alt: number, side: number, halfWidth: number): number {
  const row = Math.sqrt(Math.max(0, alt) / 90) * (SKY_ROWS - 1)
  const column = Math.max(0, Math.min(1, (side / halfWidth) * 0.5 + 0.5)) * (SKY_COLUMNS - 1)
  const r = Math.min(SKY_ROWS - 2, Math.floor(row)), c = Math.min(SKY_COLUMNS - 2, Math.floor(column))
  const u = row - r, v = column - c
  const at = (i: number, j: number) => table[i * SKY_COLUMNS + j]
  return (at(r, c) * (1 - v) + at(r, c + 1) * v) * (1 - u) + (at(r + 1, c) * (1 - v) + at(r + 1, c + 1) * v) * u
}
