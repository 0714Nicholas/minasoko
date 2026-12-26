// 地球の中心から見た太陽と月の位置と、恒星時。
// 月の高さ・方角・満ち欠け（moon.ts）、日食と月食（eclipse.ts）、星（lib/scene/stars.ts）が、同じ計算を使う。
//
// 式は Meeus, Astronomical Algorithms（第 2 版）25 章と 47 章の主な項（誤差は 0.01〜0.03°）。
// 日食や月食の欠ける向きも、月と星の並びも、月の直径（約 0.5°）よりずっと細かい位置で決まるため

const RAD = Math.PI / 180
const s = (deg: number) => Math.sin(deg * RAD)
const c = (deg: number) => Math.cos(deg * RAD)
const AU_KM = 149_597_870
/** 地球の自転のふらつきの分（秒）。2027〜2030 年ごろの見込み。1 秒ずれても、見え方は変わらない */
const DELTA_T = 71

export type Vec = [number, number, number]

/** 地球の中心から見た太陽と月（赤道を基準にした向きと距離、km）と、グリニッジの恒星時（度） */
export function places(ms: number): { sun: Vec, moon: Vec, sidereal: number } {
  const jd = ms / 86_400_000 + 2440587.5
  const t = (jd + DELTA_T / 86400 - 2451545) / 36525
  // 月と太陽の動きを表す 5 つの角度（度）
  const L = 218.3164477 + 481267.88123421 * t
  const D = 297.8501921 + 445267.1114034 * t
  const M = 357.5291092 + 35999.0502909 * t
  const N = 134.9633964 + 477198.8675055 * t
  const F = 93.272095 + 483202.0175233 * t
  const lon = L + 1e-6 * (6288774 * s(N) + 1274027 * s(2 * D - N) + 658314 * s(2 * D) + 213618 * s(2 * N) - 185116 * s(M)
    - 114332 * s(2 * F) + 58793 * s(2 * D - 2 * N) + 57066 * s(2 * D - M - N) + 53322 * s(2 * D + N) + 45758 * s(2 * D - M)
    - 40923 * s(M - N) - 34720 * s(D) - 30383 * s(M + N) + 15327 * s(2 * D - 2 * F) - 12528 * s(N + 2 * F) + 10980 * s(N - 2 * F)
    + 10675 * s(4 * D - N) + 10034 * s(3 * N) + 8548 * s(4 * D - 2 * N) - 7888 * s(2 * D + M - N) - 6766 * s(2 * D + M)
    - 5163 * s(D - N) + 4987 * s(D + M) + 4036 * s(2 * D - M + N))
  const lat = 1e-6 * (5128122 * s(F) + 280602 * s(N + F) + 277693 * s(N - F) + 173237 * s(2 * D - F) + 55413 * s(2 * D - N + F)
    + 46271 * s(2 * D - N - F) + 32573 * s(2 * D + F) + 17198 * s(2 * N + F) + 9266 * s(2 * D + N - F) + 8822 * s(2 * N - F)
    + 8216 * s(2 * D - M - F) + 4324 * s(2 * D - 2 * N - F) + 4200 * s(2 * D + N + F))
  const moonKm = 385000.56 + 1e-3 * (-20905355 * c(N) - 3699111 * c(2 * D - N) - 2955968 * c(2 * D) - 569925 * c(2 * N) + 48888 * c(M)
    - 3149 * c(2 * F) + 246158 * c(2 * D - 2 * N) - 152138 * c(2 * D - M - N) - 170733 * c(2 * D + N) - 204586 * c(2 * D - M)
    - 129620 * c(M - N) + 108743 * c(D) + 104755 * c(M + N))
  const centre = (1.914602 - 0.004817 * t) * s(M) + 0.019993 * s(2 * M) + 0.000289 * s(3 * M)
  const e = 0.016708634
  // 光が届くまでのずれ（0.00569°）も引く
  const sunLon = 280.46646 + 36000.76983 * t + centre - 0.00569
  const sunKm = (AU_KM * 1.000001018 * (1 - e * e)) / (1 + e * c(M + centre))
  const tilt = 23.439291 - 0.0130042 * t
  const toEquator = (l: number, b: number, r: number): Vec => {
    const y = c(b) * s(l)
    return [r * c(b) * c(l), r * (y * c(tilt) - s(b) * s(tilt)), r * (y * s(tilt) + s(b) * c(tilt))]
  }
  return { sun: toEquator(sunLon, 0, sunKm), moon: toEquator(lon, lat, moonKm), sidereal: 280.46061837 + 360.98564736629 * (jd - 2451545) }
}

/** 大気の屈折で、見える高さが上がる量（度）。本当の高さから求める Sæmundsson (1986) の式、気温 10℃・1010 hPa のとき */
export function refraction(altDeg: number): number {
  const h = Math.max(-1.5, altDeg)
  return 1.02 / Math.tan(((h + 10.3 / (h + 5.11)) * Math.PI) / 180) / 60
}
