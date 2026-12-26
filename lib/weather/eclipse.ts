// 日食と月食（docs/rules-draft.md「日食」「月食」）。
// 日食：その海から見て、月が太陽をどれだけ、どちら側から隠しているか。
// 月食：月が地球の影にどれだけ、どちら側から入っているか。
//
// ふだんの月の位置（lib/weather/moon.ts）は 1° ほどずれることがあり、太陽や月の直径（約 0.5°）より大きい。
// それでは欠ける向きも時刻も合わないので、日食と月食のためだけに、細かい式で太陽と月の位置を計算し直す。
// 式は Meeus, Astronomical Algorithms（第 2 版）25 章と 47 章の主な項（誤差は 0.01〜0.03°）。
// 場所による見え方の違い（月は近いので、見る場所で位置が変わる）は、地球を少しつぶれた球として入れる

const RAD = Math.PI / 180
const s = (deg: number) => Math.sin(deg * RAD)
const c = (deg: number) => Math.cos(deg * RAD)
const EARTH_KM = 6378.14
const FLATTEN = 0.99664719
const SUN_KM = 695_700
const MOON_KM = 1737.4
const AU_KM = 149_597_870
/** 地球の自転のふらつきの分（秒）。2027〜2030 年ごろの見込み。1 秒ずれても、見え方は変わらない */
const DELTA_T = 71

/** 地球の影は、空気のぶんだけ少し大きい（Danjon の 1.01 倍）。極の方がつぶれているぶんも入れる（0.99834） */
const SHADOW = 1.01 * 0.99834

type Vec = [number, number, number]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** 地球の中心から見た太陽と月（赤道を基準にした向きと距離、km）と、グリニッジの恒星時（度） */
function places(ms: number): { sun: Vec, moon: Vec, sidereal: number } {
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

export type SolarEclipse = {
  /** 太陽の直径のうち、月に隠れている割合（0..1。皆既なら 1 を超える） */
  magnitude: number
  /** 太陽の面のうち、隠れている割合 0..1 */
  covered: number
  /** 太陽の真ん中から見た、月の真ん中の位置（太陽の半径を 1 とする。x は右、y は上） */
  x: number
  y: number
  /** 月の見かけの半径（太陽の半径を 1 とする） */
  size: number
}

/** 点 lat, lon に立つ人の目の位置（地球の中心から、km）。地球を少しつぶれた球とする */
function eyeAt(lat: number, here: number): Vec {
  const flat = Math.atan(FLATTEN * Math.tan(lat * RAD))
  return [EARTH_KM * Math.cos(flat) * c(here), EARTH_KM * Math.cos(flat) * s(here), EARTH_KM * FLATTEN * Math.sin(flat)]
}

/** 向き to（長さ distance）を真ん中に見たときの、前と右と上（右は、そちらを向いて右手。上は、天頂の方） */
function viewAxes(to: Vec, distance: number, lat: number, here: number): { f: Vec, right: Vec, up: Vec } {
  const f: Vec = [to[0] / distance, to[1] / distance, to[2] / distance]
  const zenith: Vec = [c(lat) * c(here), c(lat) * s(here), s(lat)]
  const lift = dot(zenith, f)
  const flatLen = Math.sqrt(Math.max(1e-9, 1 - lift * lift))
  const up: Vec = [(zenith[0] - lift * f[0]) / flatLen, (zenith[1] - lift * f[1]) / flatLen, (zenith[2] - lift * f[2]) / flatLen]
  return { f, up, right: [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]] }
}

/** 点 lat, lon から見た日食。月が太陽にかかっていなければ null。太陽が水平線の上にあるかは見ない */
export function solarEclipse(ms: number, lat: number, lon: number): SolarEclipse | null {
  const { sun, moon, sidereal } = places(ms)
  // 地球の中心から見て 2° より離れていれば、地球のどこからも日食は見えない
  if (dot(sun, moon) < Math.cos(2 * RAD) * Math.hypot(...sun) * Math.hypot(...moon)) return null

  const here = sidereal + lon
  const eye = eyeAt(lat, here)
  const toSun = minus(sun, eye), toMoon = minus(moon, eye)
  const sunKm = Math.hypot(...toSun), moonKm = Math.hypot(...toMoon)
  const sunRadius = Math.tan(Math.asin(SUN_KM / sunKm)), moonRadius = Math.tan(Math.asin(MOON_KM / moonKm))
  const { f, right, up } = viewAxes(toSun, sunKm, lat, here)
  const ahead = dot(toMoon, f)
  const x = dot(toMoon, right) / ahead / sunRadius, y = dot(toMoon, up) / ahead / sunRadius
  const size = moonRadius / sunRadius

  const apart = Math.hypot(x, y)
  if (apart >= 1 + size) return null
  let covered: number
  if (apart <= Math.abs(1 - size)) covered = Math.min(1, size * size)
  else {
    // 2 つの円の重なり
    const a = Math.acos((apart * apart + 1 - size * size) / (2 * apart))
    const b = Math.acos((apart * apart + size * size - 1) / (2 * apart * size))
    covered = (a - Math.sin(2 * a) / 2 + size * size * (b - Math.sin(2 * b) / 2)) / Math.PI
  }
  return { magnitude: (1 + size - apart) / 2, covered, x, y, size }
}

export type LunarEclipse = {
  /** 月の直径のうち、地球の影（本影）に入っている割合（0..1。すっかり入る皆既なら 1 を超える。半影だけなら 0） */
  magnitude: number
  /** 月にまっすぐ届いている太陽の光の割合 0..1（月の面の平均） */
  light: number
  /** 月の真ん中から見た、影の真ん中の位置（月の半径を 1 とする。x は右、y は上） */
  x: number
  y: number
  /** 影の半径（月の半径を 1 とする）。umbra は太陽がすっかり隠れる所（本影）、penumbra は一部だけ隠れる所（半影）の端 */
  umbra: number
  penumbra: number
}

/** 影の真ん中から d（月の半径を 1 とする）の所で、地球に隠れずに見えている太陽の割合 0..1 */
export function sunSeenFromMoon(d: number, umbra: number, penumbra: number): number {
  const t = Math.max(0, Math.min(1, (d - umbra) / (penumbra - umbra)))
  // 地球の縁を、太陽の前を横切るまっすぐな線とみなす（地球は太陽の 3.6 倍ほどに見えるので、ほとんどまっすぐ）
  const w = 1 - 2 * t
  return (Math.acos(w) - w * Math.sqrt(1 - w * w)) / Math.PI
}

/** 点 lat, lon から見た月食。月が地球の影にかかっていなければ null。月が水平線の上にあるかは見ない（月食は、月の見えるどこからでも同じように見える） */
export function lunarEclipse(ms: number, lat: number, lon: number): LunarEclipse | null {
  const { sun, moon, sidereal } = places(ms)
  const sunKm = Math.hypot(...sun), moonKm = Math.hypot(...moon)
  // 影は、太陽と反対の方へのびる
  const axis: Vec = [-sun[0] / sunKm, -sun[1] / sunKm, -sun[2] / sunKm]
  const along = dot(moon, axis)
  if (along < Math.cos(2 * RAD) * moonKm) return null
  const parallax = SHADOW * Math.asin(EARTH_KM / moonKm) + Math.asin(EARTH_KM / sunKm)
  const sunRadius = Math.asin(SUN_KM / sunKm)
  const umbra = (Math.tan(parallax - sunRadius) * moonKm) / MOON_KM
  const penumbra = (Math.tan(parallax + sunRadius) * moonKm) / MOON_KM
  const off = minus([axis[0] * along, axis[1] * along, axis[2] * along], moon)
  const apart = Math.hypot(...off) / MOON_KM
  if (apart >= penumbra + 1) return null

  const here = sidereal + lon
  const toMoon = minus(moon, eyeAt(lat, here))
  const { right, up } = viewAxes(toMoon, Math.hypot(...toMoon), lat, here)
  // 月の面を細かく分けて、届いている光を平均する
  let sum = 0, n = 0
  for (let i = -7; i <= 7; i += 2) {
    for (let j = -7; j <= 7; j += 2) {
      const u = i / 8, v = j / 8
      if (u * u + v * v > 1) continue
      sum += sunSeenFromMoon(Math.hypot(u - apart, v), umbra, penumbra); n++
    }
  }
  return { magnitude: Math.max(0, (umbra + 1 - apart) / 2), light: sum / n, x: dot(off, right) / MOON_KM, y: dot(off, up) / MOON_KM, umbra, penumbra }
}
