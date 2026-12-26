import { solarEclipse } from '@/lib/weather/eclipse'
import { sunPosition } from '@/lib/weather/sun'
import { CLOUDY } from '@/lib/scene/moonWord'

// 日食のとき、入口で月のことの代わりに言う（docs/rules-draft.md「日食」）。
// 新月のころの月はふだん見えないので、日食は、月がそこにあると分かるめずらしい時間になる

/** 太陽の直径のこれだけが隠れたら、日食と言う（画面で欠けていると分かる大きさ。作り手が決めた） */
const SEEN = 0.1
/** 潜っている間に、隠れた割合がこれだけ変わったら言う（作り手が決めた） */
const STEP = 0.1

type Point = { lat: number, lon: number }

/** 太陽が水平線の上にあるとき、直径のどれだけが隠れているか。日食でなければ 0 */
function hidden(point: Point, ms: number): number {
  if (sunPosition(ms, point.lat, point.lon).altitude <= 0) return 0
  return solarEclipse(ms, point.lat, point.lon)?.magnitude ?? 0
}

/** いまの日食。起きていなければ null。clouds が null なら、雲のことは分からない */
export function eclipseWord(point: Point, ms: number, clouds: number | null): string | null {
  if (hidden(point, ms) < SEEN) return null
  return clouds != null && clouds >= CLOUDY ? '日食が起きていますが雲で見えません' : 'いま日食で太陽が欠けています'
}

/** fromMs に潜り、toMs に水面へ戻ったあいだの、日食の変わりかた。visible は、いま雲にさえぎられずに見えるはずか */
export function eclipseChange(point: Point, fromMs: number, toMs: number, visible: boolean): string | null {
  // 太陽が沈んだあとは、日食のことは言わない
  if (sunPosition(toMs, point.lat, point.lon).altitude <= 0) return null
  const before = hidden(point, fromMs), after = hidden(point, toMs)
  if (before >= SEEN && after < SEEN) return '日食が終わりました'
  if (after < SEEN || !visible) return null
  if (before < SEEN) return '日食が始まりました'
  if (after - before >= STEP) return '太陽がさらに欠けました'
  if (before - after >= STEP) return '太陽が戻ってきました'
  return null
}
