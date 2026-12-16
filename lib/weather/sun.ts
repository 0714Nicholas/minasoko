// その海で、いま太陽がどの高さにあるか。窓の空の明るさと「夕暮れ・極夜」のことばに使う

const RAD = Math.PI / 180

function solar(ms: number) {
  const d = ms / 86_400_000 + 2440587.5 - 2451545.0
  const g = (357.529 + 0.98560028 * d) * RAD
  const q = 280.459 + 0.98564736 * d
  const lambda = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD
  const e = (23.439 - 0.00000036 * d) * RAD
  const ra = Math.atan2(Math.cos(e) * Math.sin(lambda), Math.cos(lambda))
  const dec = Math.asin(Math.sin(e) * Math.sin(lambda))
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * RAD
  return { ra, dec, gmst }
}

/** 時角 h、緯度 phi、赤緯 dec（ラジアン）から、方位（度。北から時計回り） */
export function azimuthOf(h: number, phi: number, dec: number): number {
  const az = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(h)) / RAD
  return (az + 360) % 360
}

/** 太陽の高度（度）、方位（度。北から時計回り）、時角（-180..180 度、マイナスなら午前） */
export function sunPosition(ms: number, lat: number, lon: number): { altitude: number, azimuth: number, hourAngle: number } {
  const { ra, dec, gmst } = solar(ms)
  const h = gmst + lon * RAD - ra
  const hourAngle = Math.atan2(Math.sin(h), Math.cos(h)) / RAD
  const altitude = Math.asin(
    Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h),
  ) / RAD
  return { altitude, azimuth: azimuthOf(h, lat * RAD, dec), hourAngle }
}

/** その海の、いまの空をひとことで言う */
export function skyWord(ms: number, lat: number, lon: number): string {
  const { altitude, hourAngle } = sunPosition(ms, lat, lon)
  const dec = solar(ms).dec / RAD
  // 太陽が一日じゅう昇らない・沈まない日（-0.83 度は大気の屈折と太陽の大きさの分）
  if (90 - Math.abs(lat - dec) < -0.83) return '極夜'
  if (Math.abs(lat + dec) - 90 > -0.83) return '白夜'
  if (altitude > 8) return '昼'
  if (altitude > -0.83) return hourAngle < 0 ? '朝' : '夕方'
  if (altitude > -12) return hourAngle < 0 ? '夜明け前' : '日暮れ'
  return '夜'
}

/** 現地の時刻（例：15:48）。offsetSec は UTC からのずれ */
export function localClock(ms: number, offsetSec: number): string {
  return new Date(ms + offsetSec * 1000).toISOString().slice(11, 16)
}
