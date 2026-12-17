import type { FathomPort } from './ports'
import { shortPlaceName } from '@/lib/weather/seaCondition'

// 潜る点を、目印の港から見た方角と距離で言う（「与那国から南東へ 490 km の海」）。
// 潜るのは港の沖ではなく、ずっと先の公海なので、「沖」とは言わない。
// 方角は 8 方位、距離は 10 km 単位（大圏距離）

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

/** 「与那国から」と「南東へ 490 km の海」。狭い画面では、このあいだでだけ折り返す */
export function seaPlaceParts(port: FathomPort, point: { lat: number; lon: number }): [string, string] {
  const { bearingDeg, km } = bearingAndKm(port, point)
  const direction = DIRECTIONS[Math.round(bearingDeg / 45) % 8]
  const rounded = Math.max(10, Math.round(km / 10) * 10)
  return [`${shortPlaceName(port.label)}から`, `${direction}へ ${rounded.toLocaleString('ja-JP')} km の海`]
}

/** 「与那国から南東へ 490 km の海」 */
export function seaPlace(port: FathomPort, point: { lat: number; lon: number }): string {
  return seaPlaceParts(port, point).join('')
}
