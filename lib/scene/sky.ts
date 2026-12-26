// 空の青を、物理で出す（docs/rules-draft.md「青」）。空の色を、作り手は塗らない。
//
// - 空が青いのは、空気が、波長の短い光ほど強く散らばらせるから（レイリー散乱。波長の 4 乗に反比例）。
// - 日が沈んだあとの深い青（ブルーアワー）は、オゾンが橙や赤を吸うから（シャピュイ帯）。
// - 海の上の薄いもや（海塩などの粒）は、太陽のまわりを白っぽく明るくする。
// 地球を丸い球として、太陽（と月）の光が一度だけ散らばる分を、400〜700 nm の 16 の波長で足し合わせる。
// 何度も散らばる分は、見えている空の平均の 2 割を、どの向きにも足すという、おおよその扱いにする
// （太陽と反対側の地平線が、真っ黒にならないように）。
// 波長ごとの光は、人の目が感じる色（CIE 1931 の等色関数の近似）に直してから、画面の色にする。
// 明るさと色の見え方は、人の目に合わせる（eyeDisplay）。

export const LAMBDAS = Array.from({ length: 16 }, (_, i) => 400 + i * 20) // nm
export const D_LAMBDA = 20
const EARTH_R = 6371 // km
const TOP = 100 // km
const H_RAYLEIGH = 8 // km
const H_AEROSOL = 1.2 // km
// 海の上のもや：550 nm での光学的厚さ 0.08、波長の -1.3 乗、散らばる割合 0.9、前へ散らばる強さ 0.76（典型的な値）
const AEROSOL_TAU_550 = 0.08
const AEROSOL_ALBEDO = 0.9
const AEROSOL_G = 0.76
// オゾン：300 DU。25 km を中心に、上下 15 km で 0 になる三角の分布
const OZONE_COLUMN = 300 * 2.687e16 // 分子 / cm²
const OZONE_PEAK = 25
const OZONE_HALF = 15
// オゾンの吸収断面積（10^-21 cm²、おおよその値。シャピュイ帯は 600 nm あたりが最大）
const OZONE_SIGMA = [0.01, 0.03, 0.12, 0.25, 0.55, 1.2, 1.9, 3.0, 3.9, 4.6, 5.0, 4.3, 3.0, 2.2, 1.6, 1.0].map((s) => s * 1e-21)
// 夜空そのものの明るさ（星と大気の光。おおよそ 0.0002 cd/m²）
const NIGHT_SKY = 2e-4

// 太陽の光（大気の外）：5,778 K の黒体を、太陽と地球の距離で薄めたもの（W/m²/nm）
export const SOLAR = LAMBDAS.map((nm) => {
  const l = nm * 1e-9
  const h = 6.626e-34, c = 2.998e8, k = 1.381e-23
  const b = (2 * h * c * c) / Math.pow(l, 5) / (Math.exp((h * c) / (l * k * 5778)) - 1)
  return Math.PI * b * 2.165e-5 * 1e-9
})
// レイリー散乱（海面の高さでの、1 km あたり）。光学的厚さは Hansen & Travis (1974) の式
const BETA_R = LAMBDAS.map((nm) => {
  const u = nm / 1000
  return (0.008569 * Math.pow(u, -4) * (1 + 0.0113 * Math.pow(u, -2) + 0.00013 * Math.pow(u, -4))) / H_RAYLEIGH
})
const BETA_A = LAMBDAS.map((nm) => (AEROSOL_TAU_550 * Math.pow(nm / 550, -1.3)) / H_AEROSOL)
const BETA_O = OZONE_SIGMA.map((s) => (s * OZONE_COLUMN) / OZONE_HALF) // 1 km あたり（分布の山で）
/** 真上へ向かう光が、大気の外までに弱まる分（光学的厚さ、波長ごと） */
export const VERTICAL_DEPTH = LAMBDAS.map((_, k) => BETA_R[k] * H_RAYLEIGH + BETA_A[k] * H_AEROSOL + BETA_O[k] * OZONE_HALF)

// CIE 1931 の等色関数の近似（Wyman, Sloan & Shirley 2013）
function g(x: number, mu: number, s1: number, s2: number) {
  const t = (x - mu) / (x < mu ? s1 : s2)
  return Math.exp(-0.5 * t * t)
}
const CMF = LAMBDAS.map((l) => [
  1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
  0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
  1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
])

export type Vec3 = [number, number, number]

function dirOf(elevation: number, azimuth: number): Vec3 {
  const e = (elevation * Math.PI) / 180, a = (azimuth * Math.PI) / 180
  // x：東、y：上、z：北
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)]
}

/** 点 o から向き d に進んで、半径 r の球に出るまでの距離（出ないなら -1） */
function exitDistance(o: Vec3, d: Vec3, r: number) {
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2]
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - r * r
  const disc = b * b - c
  if (disc < 0) return -1
  return -b + Math.sqrt(disc)
}

/** 点 o から向き d に、地面に当たるか（当たる距離。当たらなければ -1） */
function hitsGround(o: Vec3, d: Vec3) {
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2]
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - EARTH_R * EARTH_R
  const disc = b * b - c
  if (disc < 0) return -1
  const t = -b - Math.sqrt(disc)
  return t > 0 ? t : -1
}

function densities(p: Vec3): Vec3 {
  const h = Math.hypot(p[0], p[1], p[2]) - EARTH_R
  return [Math.exp(-h / H_RAYLEIGH), Math.exp(-h / H_AEROSOL), Math.max(0, 1 - Math.abs(h - OZONE_PEAK) / OZONE_HALF)]
}

/** 点 o から向き d の、大気の外までの光学的厚さ（波長ごと）。地面に当たるなら null */
function opticalDepthToSpace(o: Vec3, d: Vec3, steps = 10): number[] | null {
  if (hitsGround(o, d) > 0) return null
  const len = exitDistance(o, d, EARTH_R + TOP)
  const tau = new Array(LAMBDAS.length).fill(0)
  let r = 0, a = 0, oz = 0
  for (let i = 0; i < steps; i++) {
    const t0 = len * Math.pow(i / steps, 2), t1 = len * Math.pow((i + 1) / steps, 2)
    const t = (t0 + t1) / 2, ds = t1 - t0
    const den = densities([o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t])
    r += den[0] * ds; a += den[1] * ds; oz += den[2] * ds
  }
  for (let k = 0; k < LAMBDAS.length; k++) tau[k] = BETA_R[k] * r + BETA_A[k] * a + BETA_O[k] * oz
  return tau
}

const OBSERVER: Vec3 = [0, EARTH_R + 0.002, 0]

/** 向き view の空の明るさ（波長ごと、W/m²/sr/nm）。光源は向き source、強さは scale 倍 */
function skySpectrum(view: Vec3, source: Vec3, scale: number, redden: number, out: number[]) {
  const len = exitDistance(OBSERVER, view, EARTH_R + TOP)
  const steps = 18
  const cos = view[0] * source[0] + view[1] * source[1] + view[2] * source[2]
  const phaseR = (3 / (16 * Math.PI)) * (1 + cos * cos)
  const gg = AEROSOL_G
  const phaseA = (1 - gg * gg) / (4 * Math.PI * Math.pow(1 + gg * gg - 2 * gg * cos, 1.5))
  const tauView = new Array(LAMBDAS.length).fill(0)
  for (let i = 0; i < steps; i++) {
    const t0 = len * Math.pow(i / steps, 2), t1 = len * Math.pow((i + 1) / steps, 2)
    const t = (t0 + t1) / 2, ds = t1 - t0
    const p: Vec3 = [OBSERVER[0] + view[0] * t, OBSERVER[1] + view[1] * t, OBSERVER[2] + view[2] * t]
    const den = densities(p)
    const tauSun = opticalDepthToSpace(p, source)
    for (let k = 0; k < LAMBDAS.length; k++) {
      const segment = (BETA_R[k] * den[0] + BETA_A[k] * den[1] + BETA_O[k] * den[2]) * ds
      const mid = tauView[k] + segment / 2
      tauView[k] += segment
      if (!tauSun) continue
      const scatter = BETA_R[k] * den[0] * phaseR + BETA_A[k] * den[1] * AEROSOL_ALBEDO * phaseA
      const tint = Math.pow(LAMBDAS[k] / 550, redden)
      out[k] += SOLAR[k] * scale * tint * scatter * Math.exp(-mid - tauSun[k]) * ds
    }
  }
}

export function toXYZ(spec: number[]): Vec3 {
  let x = 0, y = 0, z = 0
  for (let k = 0; k < LAMBDAS.length; k++) {
    x += spec[k] * CMF[k][0]; y += spec[k] * CMF[k][1]; z += spec[k] * CMF[k][2]
  }
  return [683 * x * D_LAMBDA, 683 * y * D_LAMBDA, 683 * z * D_LAMBDA]
}

export function xyzToLinearRGB([x, y, z]: Vec3): Vec3 {
  return [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ]
}

const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

// 人の目（docs/rules-draft.md「青」）
// - 明るさは、光の量の対数で感じる。昼の空（3 万 cd/m²）で 1、暗さに慣れた目に見えなくなる量で 0
// - 薄暗い所（5〜0.005 cd/m²。CIE の薄明視の範囲）では、色を感じる細胞から、色の分からない細胞へ移っていく。
//   赤が先に暗く、青や緑は明るく残って見え（プルキンエ現象）、0.005 cd/m² より暗いと、色が消えて灰色になる
const BRIGHT_LOG = Math.log10(3e4)
const DARK_LOG = Math.log10(3e-7)
/** 目が慣れている明るさを、画面の光の量のどこに置くか。作り手が決めた値（文字が読みやすく、まぶしくない明るさ） */
const SCREEN_LIGHT = 0.55
const MESOPIC_HIGH = Math.log10(5)
const MESOPIC_LOW = Math.log10(0.005)
/** 慣れた目の明るさ（cd/m²）の、見え方の段階 0..1（eyeDisplay と同じ決まり） */
export function eyeLevel(adapt: number) {
  return Math.max(0, Math.min(1, (Math.log10(Math.max(adapt, 1e-12)) - DARK_LOG) / (BRIGHT_LOG - DARK_LOG)))
}

/** 明るさ luminance（cd/m²）に慣れた目が、色を感じられる割合 0..1（0 で灰色） */
export function colourVision(luminance: number) {
  return Math.max(0, Math.min(1, (Math.log10(Math.max(1e-12, luminance)) - MESOPIC_LOW) / (MESOPIC_HIGH - MESOPIC_LOW)))
}

/** 目が感じる明るさ（cd/m²）。薄暗いと、色の分からない細胞の感じ方に寄る */
function seenLuminance([x, y, z]: Vec3) {
  if (y <= 1e-12) return 0
  const scotopic = Math.max(0, y * (1.33 * (1 + (y + z) / Math.max(1e-12, x)) - 1.68)) / 2.573
  const colour = Math.max(0, Math.min(1, (Math.log10(y) - MESOPIC_LOW) / (MESOPIC_HIGH - MESOPIC_LOW)))
  return colour * y + (1 - colour) * scotopic
}

/**
 * 光の XYZ（cd/m²）を、人の目に見える画面の色（sRGB、0..1）にする。
 * adapt を渡すと、目はその明るさに慣れているとして、そこからの比で明るさを決める（ひとつの景色の中の明暗）
 */
export function eyeDisplay(xyz: Vec3, adapt?: number): { rgb: Vec3, level: number, colour: number } {
  const [x, y, z] = xyz
  if (y <= 1e-12) return { rgb: [0, 0, 0], level: 0, colour: 0 }
  // 色の分からない細胞が感じる明るさ（Larson ら 1997 の近似。昼の白で、ふつうの明るさと同じになるようそろえる）
  const scotopic = Math.max(0, y * (1.33 * (1 + (y + z) / Math.max(1e-12, x)) - 1.68)) / 2.573
  // 色が見えるかどうかは、目が慣れている明るさで決まる
  const colour = Math.max(0, Math.min(1, (Math.log10(adapt ?? y) - MESOPIC_LOW) / (MESOPIC_HIGH - MESOPIC_LOW)))
  const seen = colour * y + (1 - colour) * scotopic
  const reference = adapt ?? seen
  const level = Math.max(0, Math.min(1, (Math.log10(Math.max(reference, 1e-12)) - DARK_LOG) / (BRIGHT_LOG - DARK_LOG)))
  const lin = xyzToLinearRGB(xyz).map((v) => Math.max(0, v / y)) as Vec3
  // 感じる明るさ（対数）を、画面の光の量に戻す。暗い所が明るく浮かないよう、少し強めに曲げる
  // ひとつの景色の中の明暗は、比のまま見せると強すぎる（太陽のまわりで白く飛ぶ）ので、少しだけ縮める
  const target = Math.pow(level, 2.8) * SCREEN_LIGHT * Math.pow(seen / Math.max(1e-12, reference), 0.6)
  // 色が消えると、灰色（1, 1, 1）に近づく
  const c = lin.map((v) => (colour * v + (1 - colour)) * target)
  // 画面で出せる明るさを超えるときは、色合いを保ったまま全体を下げる（白く飛ばさない）
  const over = Math.max(1, ...c)
  const rgb = c.map((v) => encode(v / over)) as Vec3
  return { rgb, level, colour }
}

export type SkyInput = {
  sunAltitude: number
  sunAzimuth: number
  moonAltitude: number
  moonAzimuth: number
  moonIllumination: number
  clouds: number
  /** 見ている向き（方位、度） */
  viewAzimuth: number
  /** 画面の左右の端の、見ている向きからの角度（度） */
  halfWidthDeg: number
  /** その海から出てくる光の割合（Rrs、sr⁻¹）。lib/scene/seaColour.ts の RRS_BANDS の波長ごと。ないときは外洋のふつうの値 */
  rrs?: number[] | null
  /** 日食で隠れずに残っている、太陽の面の割合 0..1（ふだんは 1） */
  sunShare?: number
  /** 月食のあいだも月に届いている、太陽の光の割合 0..1（ふだんは 1） */
  moonLight?: number
}

// 日食では、隠れた面積のぶんだけ、画面の光の量を減らす。目は暗さに慣れるので、どんなに欠けても 15% より暗くはしない（作り手が決めた）
const DARKEST_ECLIPSE = 0.15

export const SKY_COLUMNS = 5
export const SKY_ROWS = 10
/** 空の行 j の高さ（度）。地平線のそばを細かく */
export function skyRowElevation(j: number) {
  return 90 * Math.pow(j / (SKY_ROWS - 1), 2)
}

export type SkyView = {
  /** 画面の色（sRGB）の小さな表。列は左から右、行は地平線から天頂。RGBA */
  texture: Uint8Array
  /** 地平線のあたりの明るさ 0..1 */
  horizonLevel: number
  /** 色の見え方 0..1（0 で色が消えて灰色） */
  colour: number
  /** 太陽と月の円盤の色（大気を通ったあと。目に見える色） */
  sunDisc: Vec3
  moonDisc: Vec3
  /** 海そのものの色（海から出てくる光。目に見える色、sRGB） */
  seaBody: Vec3
  /** 日食で弱まった、太陽の光の割合（ふだんは 1）。空と海の色には、もう入っている */
  sunLight: number
  /** 空の明るさ（cd/m²）の表。並びは texture と同じ。どの星が見えるかを決めるのに使う */
  luminance: Float32Array
}

// 海から出てくる光の割合（Rrs）を測った波長と、データが届くまでに使う、外洋のふつうの値（クロロフィル 0.1 mg/m³ のころ）
const RRS_BANDS = [412, 443, 490, 510, 560, 665]
const TYPICAL_RRS = [0.0085, 0.0078, 0.0058, 0.0038, 0.0016, 0.0002]

/** 6 つの波長の Rrs を、16 の波長に広げる（あいだは直線でつなぎ、端はとなりの値のまま） */
function rrsSpectrum(rrs: number[]) {
  return LAMBDAS.map((l) => {
    if (l <= RRS_BANDS[0]) return rrs[0]
    for (let i = 1; i < RRS_BANDS.length; i++) {
      if (l <= RRS_BANDS[i]) {
        const f = (l - RRS_BANDS[i - 1]) / (RRS_BANDS[i] - RRS_BANDS[i - 1])
        return rrs[i - 1] + f * (rrs[i] - rrs[i - 1])
      }
    }
    return rrs[rrs.length - 1]
  })
}

/** 海面に降りそそぐ光（波長ごとの放射照度）：まっすぐ届く太陽と月の光と、空からの光 */
function downwelling(sun: Vec3, moon: Vec3, moonScale: number, out: number[]) {
  const direct = (dir: Vec3, scale: number, redden: number) => {
    if (dir[1] <= 0 || scale <= 0) return
    const tau = opticalDepthToSpace(OBSERVER, dir, 16)
    if (!tau) return
    for (let k = 0; k < LAMBDAS.length; k++) out[k] += SOLAR[k] * scale * Math.pow(LAMBDAS[k] / 550, redden) * Math.exp(-tau[k]) * dir[1]
  }
  direct(sun, 1, 0)
  direct(moon, moonScale, MOON_REDDEN)
  // 空からの光：空を高さ 3 段 × 方角 6 つに分け、それぞれの明るさに、真上からの傾き（cos）と広さを掛けて足す
  const bands: [number, number][] = [[0, 20], [20, 50], [50, 90]]
  const sky = new Array(LAMBDAS.length).fill(0)
  for (const [e1, e2] of bands) {
    const r = (Math.PI / 180)
    const weight = (Math.PI / 3) * (Math.sin(e2 * r) ** 2 - Math.sin(e1 * r) ** 2) / 2
    const e = (e1 + e2) / 2
    for (let a = 0; a < 6; a++) {
      const spec = new Array(LAMBDAS.length).fill(0)
      const view = dirOf(e, a * 60)
      skySpectrum(view, sun, 1, 0, spec)
      if (moonScale > 0 && moon[1] > -0.09) skySpectrum(view, moon, moonScale, MOON_REDDEN, spec)
      for (let k = 0; k < LAMBDAS.length; k++) sky[k] += spec[k] * weight
    }
  }
  // 何度も散らばる分（空の明るさと同じ、おおよその 2 割増し）
  for (let k = 0; k < LAMBDAS.length; k++) out[k] += sky[k] * 1.2
}

// 満月が真上にあるときの明るさは、昼の太陽の約 50 万分の 1。欠けるほど急に暗い（光っている割合のおおよそ 3 乗）。
// 月の光は、太陽の光より少し赤い（月の表面は、長い波長ほどよく返す）
const MOON_SCALE = 2.0e-6
const MOON_REDDEN = 1.0

export function computeSky(input: SkyInput): SkyView {
  const sun = dirOf(input.sunAltitude, input.sunAzimuth)
  const moon = dirOf(input.moonAltitude, input.moonAzimuth)
  const moonScale = MOON_SCALE * Math.pow(Math.max(0, Math.min(1, input.moonIllumination)), 3) * (input.moonLight ?? 1)
  const cloud = 1 - 0.75 * Math.max(0, Math.min(1, input.clouds / 100))
  const texture = new Uint8Array(SKY_COLUMNS * SKY_ROWS * 4)
  const spec = new Array(LAMBDAS.length).fill(0)
  const cells: Vec3[] = []
  for (let j = 0; j < SKY_ROWS; j++) {
    for (let i = 0; i < SKY_COLUMNS; i++) {
      spec.fill(0)
      const az = input.viewAzimuth + ((i / (SKY_COLUMNS - 1)) * 2 - 1) * input.halfWidthDeg
      const view = dirOf(Math.max(0.5, skyRowElevation(j)), az)
      skySpectrum(view, sun, 1, 0, spec)
      if (moonScale > 0 && input.moonAltitude > -5) skySpectrum(view, moon, moonScale, MOON_REDDEN, spec)
      const xyz = toXYZ(spec).map((v) => v * cloud) as Vec3
      // 夜空そのものの明るさ（色は白とみなす。暗すぎて、どのみち色は見えない）
      xyz[0] += NIGHT_SKY * 0.9505; xyz[1] += NIGHT_SKY; xyz[2] += NIGHT_SKY * 1.089
      cells.push(xyz)
    }
  }
  // 何度も散らばる分（おおよそ）：空の平均の 2 割を、どの向きにも足す
  const mean: Vec3 = [0, 0, 0]
  for (const c of cells) { mean[0] += c[0] / cells.length; mean[1] += c[1] / cells.length; mean[2] += c[2] / cells.length }
  for (const c of cells) { c[0] += mean[0] * 0.2; c[1] += mean[1] * 0.2; c[2] += mean[2] * 0.2 }
  // 目は、見えている空全体の明るさ（対数の平均）に慣れている
  let logSum = 0
  for (const c of cells) logSum += Math.log(Math.max(1e-12, seenLuminance(c)))
  const adapt = Math.exp(logSum / cells.length)
  // 海そのものの色：降りそそぐ光 × 海から出てくる光の割合（Rrs）。空と同じ目で見る
  const ed = new Array(LAMBDAS.length).fill(0)
  downwelling(sun, moon, moonScale, ed)
  const rrs = rrsSpectrum(input.rrs && input.rrs.length === RRS_BANDS.length ? input.rrs : TYPICAL_RRS)
  const lw = toXYZ(ed.map((e, k) => e * rrs[k])).map((v) => v * cloud) as Vec3
  // 夜空の光も、同じ割合で返る
  const meanRrs = rrs.reduce((s, v) => s + v, 0) / rrs.length
  lw[0] += Math.PI * NIGHT_SKY * meanRrs * 0.9505; lw[1] += Math.PI * NIGHT_SKY * meanRrs; lw[2] += Math.PI * NIGHT_SKY * meanRrs * 1.089
  // 日食の暗さ。画面の色は sRGB なので、光の量の割合を 2.2 乗根にして掛ける
  const sunLight = Math.max(DARKEST_ECLIPSE, Math.min(1, input.sunShare ?? 1))
  const dim = Math.pow(sunLight, 1 / 2.2)
  const seaBody = eyeDisplay(lw, adapt).rgb.map((v) => v * dim) as Vec3
  let horizonLevel = 0, colourSum = 0, n = 0
  for (let j = 0; j < SKY_ROWS; j++) {
    for (let i = 0; i < SKY_COLUMNS; i++) {
      const seen = eyeDisplay(cells[j * SKY_COLUMNS + i], adapt)
      const o = (j * SKY_COLUMNS + i) * 4
      texture[o] = Math.round(seen.rgb[0] * dim * 255)
      texture[o + 1] = Math.round(seen.rgb[1] * dim * 255)
      texture[o + 2] = Math.round(seen.rgb[2] * dim * 255)
      texture[o + 3] = 255
      if (j <= 1) { horizonLevel += seen.level; colourSum += seen.colour; n++ }
    }
  }
  return {
    texture,
    horizonLevel: horizonLevel / n,
    colour: colourSum / n,
    sunDisc: discColour(sun, 1, 0),
    moonDisc: discColour(moon, MOON_SCALE, MOON_REDDEN),
    seaBody,
    sunLight,
    // 皆既日食のあいだも、影の外の空気が光って、空は真っ暗にはならない（ふだんの昼の 3,000 分の 1 ほど）
    luminance: new Float32Array(cells.map((c) => c[1] * Math.max(3e-4, input.sunShare ?? 1))),
  }
}

/** 太陽や月の円盤の色：大気を通って弱まり、赤くなった光。円盤そのものはとても明るいので、明るさは 1 にそろえる */
function discColour(dir: Vec3, scale: number, redden: number): Vec3 {
  const tau = opticalDepthToSpace(OBSERVER, dir.map((v, i) => (i === 1 ? Math.max(v, 0.002) : v)) as Vec3, 16)
  if (!tau) return [0, 0, 0]
  const spec = LAMBDAS.map((l, k) => SOLAR[k] * scale * Math.pow(l / 550, redden) * Math.exp(-tau[k]) * 1e5)
  return hueOf(spec)
}

/** 光（波長ごと）の色合い。明るさは、いちばん強い色を 1 にそろえる */
function hueOf(spec: number[]): Vec3 {
  const xyz = toXYZ(spec)
  const y = xyz[1]
  if (y <= 0) return [0, 0, 0]
  const lin = xyzToLinearRGB(xyz).map((v) => Math.max(0, v / y))
  const max = Math.max(...lin, 1e-6)
  return lin.map((v) => encode(v / max)) as Vec3
}

/** 温度 kelvin で光る星の、空気を通ったあとの色。air は光が通る空気の厚さ（真上を 1 とする）。低い星ほど赤くなる */
export function spectrumColour(kelvin: number, air: number): Vec3 {
  return hueOf(LAMBDAS.map((nm, k) => 1 / Math.pow(nm / 550, 5) / (Math.exp(1.4388e7 / (nm * kelvin)) - 1) * Math.exp(-VERTICAL_DEPTH[k] * air) * 1e6))
}
