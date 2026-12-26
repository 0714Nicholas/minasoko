// 正直な光（docs/rules-draft.md「光」「青」）。見せ方のために光を足さない。
import { colourVision, D_LAMBDA, LAMBDAS, SOLAR, toXYZ, xyzToLinearRGB } from './sky'
//
// 1. 水面の明るさ（lux）は、その点の太陽の高さ・月の高さと満ち欠け・雲から、おおよその値で決める。
// 2. 水面で、斜めから来る光ほど跳ね返る（フレネルの式。水の屈折率 1.34）。
// 3. 水の中では、波長ごとに、深さとともに同じ割合で減る（400〜700 nm の 16 の波長）。
//    減り方は、水そのものが光を吸う量（Pope & Fry 1997 の測定値）と、水が光を散らばらせる量（Morel 1974 の式）に、
//    植物プランクトンと、それと一緒にある溶けた有機物の分（Morel & Maritorena 2001 の式。値はおおよそ）を足したもの。
//    植物プランクトンの量は、その点の、いまの月のふだんの値（人工衛星で測った 10 年平均。lib/scene/seaColour.ts）。
//    データが届くまでは、外洋のふつうの値（クロロフィル 0.1 mg/m³）。
//    水がいちばん吸いにくいのは紫に近い青（420 nm あたり）なので、深いほど、紫がかった深い青だけが残る。
// 4. 画面の明るさは、光の量の対数にする（人の目は、明るさを対数で感じる）。
//    昼の水面（10 万 lux）で 1、暗さに慣れた人の目に見えなくなる量（100 万分の 1 lux）で 0。
//    そのため、昼でも 700 m ほどで、月のない夜は 150 m ほどで真っ暗になる。

// 水そのものの吸収（1/m）。Pope & Fry (1997) の表から、20 nm ごとに読んだ値
const WATER_ABSORPTION = [0.00663, 0.00454, 0.00635, 0.00982, 0.0150, 0.0204, 0.0477, 0.0505, 0.0619, 0.0896, 0.2224, 0.2755, 0.324, 0.41, 0.465, 0.624]
// 水の散乱（1/m、Morel 1974）。後ろへ散らばる半分だけが、下へ向かう光を減らす
const WATER_BACKSCATTER = LAMBDAS.map((l) => 0.5 * 0.0038 * Math.pow(400 / l, 4.32))
// 植物プランクトン（と、一緒にある溶けた有機物）の分：χ(λ)·Chl^e(λ)。Morel & Maritorena (2001) の表から 20 nm ごとに読んだ、おおよその値
const TYPICAL_CHLOROPHYLL = 0.1 // mg/m³（外洋のふつうの値）
const CHI = [0.110, 0.1125, 0.1078, 0.0950, 0.0835, 0.0682, 0.0567, 0.0468, 0.0397, 0.0375, 0.0397, 0.0356, 0.0327, 0.0356, 0.0526, 0.0215]
const EXPONENT = [0.668, 0.681, 0.676, 0.663, 0.645, 0.632, 0.623, 0.623, 0.620, 0.650, 0.690, 0.700, 0.720, 0.730, 0.720, 0.600]
/** クロロフィル chl（mg/m³）の海で、光が 1 m あたりどれだけ減るか（波長ごと） */
function kdOf(chl: number) {
  const c = Math.max(0.01, Math.min(60, chl))
  return LAMBDAS.map((_, k) => WATER_ABSORPTION[k] + WATER_BACKSCATTER[k] + CHI[k] * Math.pow(c, EXPONENT[k]))
}
const KD_TYPICAL = kdOf(TYPICAL_CHLOROPHYLL)
const BRIGHT_LOG = 5 // log10(100,000 lux)
const DARK_LOG = -6 // log10(0.000001 lux)
const WATER_N = 1.34

/** 太陽の高さ（度）と、晴れた空の水平面の明るさ（log10 lux）。夜空（星と大気の光）は 0.001 lux */
const SUN_TABLE: [number, number][] = [
  [-18, -3.0], [-12, -2.0], [-6, 0.5], [-3, 1.5], [0, 2.6], [5, 3.8], [10, 4.2], [20, 4.6], [40, 4.9], [90, 5.1],
]

function interp(table: [number, number][], x: number) {
  if (x <= table[0][0]) return table[0][1]
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i]
    if (x <= x1) {
      const [x0, y0] = table[i - 1]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return table[table.length - 1][1]
}

/** 高さ altitude（度）から来る光のうち、水の中へ入る割合（フレネルの式、偏りのない光） */
export function waterTransmission(altitude: number) {
  if (altitude <= 0) return 0
  const i = ((90 - altitude) * Math.PI) / 180
  const sinT = Math.sin(i) / WATER_N
  const cosI = Math.cos(i), cosT = Math.sqrt(1 - sinT * sinT)
  const rs = (cosI - WATER_N * cosT) / (cosI + WATER_N * cosT)
  const rp = (WATER_N * cosI - cosT) / (WATER_N * cosI + cosT)
  return 1 - (rs * rs + rp * rp) / 2
}

/** 大気の厚み（Kasten & Young 1989） */
function airmass(altitude: number) {
  return 1 / (Math.sin((altitude * Math.PI) / 180) + 0.50572 * Math.pow(altitude + 6.07995, -1.6364))
}

export type SkyInput = {
  sunAltitude: number
  moonAltitude: number
  /** 月の光っている割合 0..1 */
  moonIllumination: number
  /** 雲の量 0..100（%） */
  clouds: number
  /** 日食で隠れずに残っている、太陽の面の割合 0..1（ふだんは 1） */
  sunShare?: number
  /** 月食のあいだも月に届いている、太陽の光の割合 0..1（ふだんは 1） */
  moonLight?: number
}

/** 水面のすぐ下の明るさ（lux）と、そのうち月の光の割合 */
export function lightBelowSurface({ sunAltitude, moonAltitude, moonIllumination, clouds, sunShare = 1, moonLight = 1 }: SkyInput) {
  const cloud = 1 - 0.8 * Math.max(0, Math.min(1, clouds / 100))
  // 太陽：高いほど、まっすぐ来る光の割合が増える。空からの光（散らばった光）は 93% が水に入る
  const sky = Math.pow(10, interp(SUN_TABLE, sunAltitude))
  const direct = Math.max(0, Math.min(1, sunAltitude / 10)) * 0.8
  const sun = sky * ((1 - direct) * 0.93 + direct * waterTransmission(sunAltitude)) * cloud * sunShare
  // 月：満月が真上にあって約 0.25 lux。欠けるほど急に暗くなる（おおよそ光っている割合の 3 乗）。
  // 地平線の近くでは、大気で弱まり、水面でほとんど跳ね返る
  const moon = moonAltitude > 0
    ? 0.25 * Math.pow(Math.max(0, Math.min(1, moonIllumination)), 3) * Math.sin((moonAltitude * Math.PI) / 180)
      * Math.pow(10, -0.4 * 0.2 * (airmass(moonAltitude) - 1)) * waterTransmission(moonAltitude) * cloud * moonLight
    : 0
  return { lux: sun + moon, moonShare: moon / Math.max(1e-12, sun + moon) }
}

export type UnderwaterLight = {
  /** 水深 depthM の明るさ（lux） */
  lux: number
  /** 画面の明るさ 0..1（光の量の対数。人の目に見えなくなる量で 0） */
  level: number
  /** 光の色（深いほど青だけが残る）。いちばん明るい成分を 1 にしたもの。暗いと、目には色が見えず灰色になる */
  color: [number, number, number]
  /** 目が色を感じられる割合 0..1 */
  colour: number
  /** そのうち月の光の割合 */
  moonShare: number
}

// 水面の光の、波長ごとの形（lux あたり）。太陽の光と、少し赤い月の光
const SUN_SHAPE = normalise(SOLAR)
const MOON_SHAPE = normalise(SOLAR.map((s, k) => s * (LAMBDAS[k] / 550)))
/**
 * 光の XYZ を、画面の色（いちばん明るい成分を 1）にする。
 * 深い水の光は波長の幅がせまく、画面で出せる色の外にある。そのときは、色合いを変えずに、出せるところまで白に寄せる
 * （負の成分を 0 に切ると、青が紫にずれるため）
 */
function screenColour(xyz: [number, number, number]): [number, number, number] {
  const y = Math.max(1e-12, xyz[1])
  const lin = xyzToLinearRGB(xyz).map((v) => v / y)
  const lowest = Math.min(...lin)
  const k = lowest < 0 ? 1 / (1 - lowest) : 1 // 明るさ 1 の灰色に向けて、負の成分がちょうど 0 になるまで寄せる
  const fitted = lin.map((v) => 1 + k * (v - 1))
  const max = Math.max(...fitted, 1e-6)
  return fitted.map((v) => Math.max(0, v / max)) as [number, number, number]
}

function normalise(spec: number[]) {
  const lux = toXYZ(spec)[1]
  return spec.map((s) => s / lux)
}

export function underwaterLight(sky: SkyInput, depthM: number, chlorophyll: number = TYPICAL_CHLOROPHYLL): UnderwaterLight {
  const KD = chlorophyll === TYPICAL_CHLOROPHYLL ? KD_TYPICAL : kdOf(chlorophyll)
  const z = Math.max(0, depthM)
  const surface = lightBelowSurface(sky)
  const spec = LAMBDAS.map((_, k) => surface.lux
    * ((1 - surface.moonShare) * SUN_SHAPE[k] + surface.moonShare * MOON_SHAPE[k])
    * Math.exp(-KD[k] * z))
  const xyz = toXYZ(spec)
  const lux = xyz[1]
  const level = Math.max(0, Math.min(1, (Math.log10(Math.max(lux, 1e-30)) - DARK_LOG) / (BRIGHT_LOG - DARK_LOG)))
  // 光の色：波長ごとに残った光を、人の目が感じる色に直したもの（いちばん明るい成分を 1 に）
  const [r, g, b] = lux > 0 ? screenColour(xyz as [number, number, number]) : [1, 1, 1]
  // 人の目：薄暗くなると色が薄れ、0.005 cd/m² より暗いと灰色（白い面の明るさを lux / π とみなす）
  const colour = colourVision(lux / Math.PI)
  const grey = 0.3 * r + 0.59 * g + 0.11 * b
  const mix = (c: number) => colour * c + (1 - colour) * grey
  return { lux, level, color: [mix(r), mix(g), mix(b)], colour, moonShare: surface.moonShare }
}

/** 水の中を distanceM 進んだ光が、波長ごとにどれだけ残るかで、灯りの色がどう変わるか（白い灯りなら、遠いほど青い） */
export function lampColour(base: [number, number, number], distanceM: number, chlorophyll: number = TYPICAL_CHLOROPHYLL): [number, number, number] {
  const KD = chlorophyll === TYPICAL_CHLOROPHYLL ? KD_TYPICAL : kdOf(chlorophyll)
  const spec = LAMBDAS.map((_, k) => SUN_SHAPE[k] * Math.exp(-KD[k] * Math.max(0, distanceM)))
  const c = screenColour(toXYZ(spec) as [number, number, number])
  return [base[0] * c[0], base[1] * c[1], base[2] * c[2]]
}

// --- 自分の灯り（docs/rules-draft.md「自分の灯り」） ---
// 潜る人はみな灯りを持っていて、見ている向きを照らす。強さと幅は作り手が決めた値で、
// ふつうの潜水用ライト（1,000 ルーメンを、幅 60° に）と同じくらいにする。
// 真ん中がいちばん強く、外へ行くほどなめらかに弱まって、幅 60° の縁では、真ん中の 3% ほどになる
export const LAMP_LUMENS = 1000
export const LAMP_BEAM_DEG = 60
const LAMP_FALL = 3.5
const LAMP_HALF = (LAMP_BEAM_DEG / 2) * Math.PI / 180
/** 灯りの真ん中から angle（ラジアン）離れた向きの光の強さ（真ん中を 1） */
export const lampProfile = (angle: number) => Math.exp(-LAMP_FALL * (angle / LAMP_HALF) ** 2)
/** 同じ形を、シェーダーの中で使うもの。cosA は、灯りの真ん中の向きとの角度の余弦 */
export const LAMP_BEAM_GLSL = `
  float lampBeam(float cosA) {
    float a = acos(clamp(cosA, -1.0, 1.0)) / ${LAMP_HALF.toFixed(5)};
    return exp(-${LAMP_FALL.toFixed(2)} * a * a);
  }
`
/** 灯りの真ん中の光度（カンデラ）。上の形で、ぜんぶ合わせて 1,000 ルーメンになる強さ */
export const LAMP_CANDELA = (() => {
  let sum = 0
  const step = 0.002
  for (let a = step / 2; a < Math.PI / 2; a += step) sum += lampProfile(a) * Math.sin(a) * step
  return LAMP_LUMENS / (2 * Math.PI * sum)
})()
export const LIGHT_DARK_LOG = DARK_LOG
export const LIGHT_BRIGHT_LOG = BRIGHT_LOG
/** 表の刻み（m）と数（0〜60 m） */
export const LAMP_TABLE_STEP_M = 2
export const LAMP_TABLE_SIZE = 31

/**
 * 灯りの光が、距離 d の雪に当たって目に戻ってくるまで（水の中を 2d 進む）に、どれだけ残るか。
 * d = 0, 2, 4, … 60 m の表で、ひとつぶん 4 つの数：色（いちばん明るい成分を 1）と、明るさの残る割合。
 * 減り方は、空から来る光と同じ水の決まり（波長ごと）。白い灯りなので、遠いほど青い
 */
export function lampTable(chlorophyll: number = TYPICAL_CHLOROPHYLL): Float32Array {
  const KD = chlorophyll === TYPICAL_CHLOROPHYLL ? KD_TYPICAL : kdOf(chlorophyll)
  const out = new Float32Array(LAMP_TABLE_SIZE * 4)
  const lux0 = toXYZ(SUN_SHAPE)[1]
  for (let i = 0; i < LAMP_TABLE_SIZE; i++) {
    const path = 2 * i * LAMP_TABLE_STEP_M
    const spec = LAMBDAS.map((_, k) => SUN_SHAPE[k] * Math.exp(-KD[k] * path))
    const xyz = toXYZ(spec) as [number, number, number]
    out.set([...screenColour(xyz), xyz[1] / lux0], i * 4)
  }
  return out
}

// 灯りの光は、水そのものにも散らされて、少しだけ目に戻ってくる。だから暗い海で灯りをつけると、向けた先の水がうっすら青く見える。
// 空が青いのと同じで、短い波長ほど強く散らばるため
/** 水が、来たほうへ光を返す割合（1/m/sr）。水そのもの（Morel 1974 の散乱の 0.114 倍）と、深い海にもある細かい粒（おおよその値） */
const RETURNED = LAMBDAS.map((l) => 0.0038 * Math.pow(400 / l, 4.32) * 0.114 + (0.0003 * (550 / l)) / (2 * Math.PI))
/** 目のすぐ前の水は照らされない（灯りは目から少し離れて付いている）。光が返り始める距離（m） */
const GLOW_FROM_M = 1

/** 灯りの真ん中の向きで、水から返ってくる光。luminance は明るさ（cd/m²）、color はその色（いちばん明るい成分を 1） */
export function lampGlow(chlorophyll: number = TYPICAL_CHLOROPHYLL): { luminance: number, color: [number, number, number] } {
  const KD = chlorophyll === TYPICAL_CHLOROPHYLL ? KD_TYPICAL : kdOf(chlorophyll)
  const spec = LAMBDAS.map((_, k) => {
    let sum = 0
    for (let r = GLOW_FROM_M; r < 60; r *= 1.04) sum += (Math.exp(-2 * KD[k] * r) / (r * r)) * r * 0.04
    return SUN_SHAPE[k] * LAMP_CANDELA * RETURNED[k] * sum
  })
  const xyz = toXYZ(spec) as [number, number, number]
  // 目は、灯りがよく当たっている近くの粒に慣れているので、色はそのまま見える
  return { luminance: xyz[1], color: screenColour(xyz) }
}

/** 生き物の光の色。peakNm にいちばん強い光が、水の中を distanceM 進んで目に届いたもの（いちばん明るい成分を 1） */
export function flashColour(peakNm: number, distanceM: number, chlorophyll: number = TYPICAL_CHLOROPHYLL): [number, number, number] {
  const KD = chlorophyll === TYPICAL_CHLOROPHYLL ? KD_TYPICAL : kdOf(chlorophyll)
  const spec = LAMBDAS.map((l, k) => Math.exp(-(((l - peakNm) / 38) ** 2)) * Math.exp(-KD[k] * distanceM))
  return screenColour(toXYZ(spec) as [number, number, number])
}

/** 灯りから 3 m 先の明るさ（lux）。まわりがこれより暗くなると、灯りのほうが目立ってくる */
export const LAMP_NEAR_LUX = LAMP_CANDELA / 9
/** 目に入る景色のうち、灯りがどれだけ主役か 0..1。水面の近くでは 0（潜る瞬間の景色を変えない） */
export function lampShare(ambientLux: number, depthM: number): number {
  const t = Math.min(1, Math.max(0, (depthM - 5) / 35))
  return t * t * (3 - 2 * t) * (LAMP_NEAR_LUX / (LAMP_NEAR_LUX + Math.max(0, ambientLux)))
}
