import type { FathomPort } from './ports'
import { shortPlaceName } from '@/lib/weather/seaCondition'

// 潜る点を、目印の場所から見た方角で言う（「与那国の南東の海」）。
// 潜るのは目印のすぐ沖ではなく、ふつう 370〜750 km 先の公海なので、近くに聞こえる「沖」とは言わない。
// 方角は 8 方位。どれだけ離れているかは言わない

const DIRECTIONS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'] as const
const EARTH_KM = 6371

export function bearingAndKm(from: { lat: number; lon: number }, to: { lat: number; lon: number }): { bearingDeg: number; km: number } {
  const rad = Math.PI / 180
  const p1 = from.lat * rad
  const p2 = to.lat * rad
  const dl = (to.lon - from.lon) * rad
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  const km = 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  const bearingDeg = ((Math.atan2(y, x) / rad) + 360) % 360
  return { bearingDeg, km }
}

/** 「与那国の」と「南東の海」。狭い画面では、このあいだでだけ折り返す */
export function seaPlaceParts(port: FathomPort, point: { lat: number; lon: number }): [string, string] {
  const { bearingDeg, km } = bearingAndKm(port, point)
  const direction = DIRECTIONS[Math.round(bearingDeg / 45) % 8]
  // 目印そのものが公海の中にあるとき（ポイント・ネモ）は、真上に潜ることもある
  return [`${shortPlaceName(port.label)}の`, km < 10 ? '海' : `${direction}の海`]
}

/** 「与那国の南東の海」 */
export function seaPlace(port: FathomPort, point: { lat: number; lon: number }): string {
  return seaPlaceParts(port, point).join('')
}
