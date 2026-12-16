// 正直な光（docs/rules-draft.md「光」）。見せ方のために光を足さない。
//
// 1. 水面の明るさ（lux）は、その点の太陽の高さ・月の高さと満ち欠け・雲から、おおよその値で決める。
// 2. 水面で、斜めから来る光ほど跳ね返る（フレネルの式。水の屈折率 1.34）。
// 3. 水の中では、深さとともに同じ割合で減る。減り方は澄んだ外洋の青い光の値 1 つ（1 m あたり 0.023）。
//    これで、水面の光の 1% が届く深さが約 200 m になる。その海の本当の濁りのデータは使わない。
// 4. 画面の明るさは、光の量の対数にする（人の目は、明るさを対数で感じる）。
//    昼の水面（10 万 lux）で 1、暗さに慣れた人の目に見えなくなる量（100 万分の 1 lux）で 0。
//    そのため、昼でも 1,100 m ほどで、夜は 300 m ほどで真っ暗になる。

const KD_BLUE = 0.023 // 1/m
// 赤と緑は、青より先に吸われる（色を決めるだけに使う。おおよその値）
const KD_GREEN = 0.07
const KD_RED = 0.35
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
}

/** 水面のすぐ下の明るさ（lux）と、そのうち月の光の割合 */
export function lightBelowSurface({ sunAltitude, moonAltitude, moonIllumination, clouds }: SkyInput) {
  const cloud = 1 - 0.8 * Math.max(0, Math.min(1, clouds / 100))
  // 太陽：高いほど、まっすぐ来る光の割合が増える。空からの光（散らばった光）は 93% が水に入る
  const sky = Math.pow(10, interp(SUN_TABLE, sunAltitude))
  const direct = Math.max(0, Math.min(1, sunAltitude / 10)) * 0.8
  const sun = sky * ((1 - direct) * 0.93 + direct * waterTransmission(sunAltitude)) * cloud
  // 月：満月が真上にあって約 0.25 lux。欠けるほど急に暗くなる（おおよそ光っている割合の 3 乗）。
  // 地平線の近くでは、大気で弱まり、水面でほとんど跳ね返る
  const moon = moonAltitude > 0
    ? 0.25 * Math.pow(Math.max(0, Math.min(1, moonIllumination)), 3) * Math.sin((moonAltitude * Math.PI) / 180)
      * Math.pow(10, -0.4 * 0.2 * (airmass(moonAltitude) - 1)) * waterTransmission(moonAltitude) * cloud
    : 0
  return { lux: sun + moon, moonShare: moon / Math.max(1e-12, sun + moon) }
}

export type UnderwaterLight = {
  /** 水深 depthM の明るさ（lux） */
  lux: number
  /** 画面の明るさ 0..1（光の量の対数。人の目に見えなくなる量で 0） */
  level: number
  /** 光の色（深いほど青だけが残る）。いちばん明るい成分を 1 にしたもの */
  color: [number, number, number]
  /** そのうち月の光の割合 */
  moonShare: number
}

export function underwaterLight(sky: SkyInput, depthM: number): UnderwaterLight {
  const z = Math.max(0, depthM)
  const surface = lightBelowSurface(sky)
  const lux = surface.lux * Math.exp(-KD_BLUE * z)
  const level = Math.max(0, Math.min(1, (Math.log10(Math.max(lux, 1e-30)) - DARK_LOG) / (BRIGHT_LOG - DARK_LOG)))
  // 水面の光の色（白に近い水色）から、赤と、緑の多くが先に吸われ、
  // 深いところには、いちばん吸われにくい青（475 nm あたり。緑がかった青）だけが残る
  const r = 0.62 * Math.exp(-(KD_RED - KD_BLUE) * z)
  const g = 0.6 + (0.84 - 0.6) * Math.exp(-(KD_GREEN - KD_BLUE) * z)
  const b = 1.0
  return { lux, level, color: [r, g, b], moonShare: surface.moonShare }
}
