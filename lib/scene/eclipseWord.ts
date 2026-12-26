import { lunarEclipse, solarEclipse } from '@/lib/weather/eclipse'
import { moonState } from '@/lib/weather/moon'
import { sunPosition } from '@/lib/weather/sun'
import { ABOVE_VIEW, CLOUDY } from '@/lib/scene/moonWord'

// 日食と月食のとき、入口で、いつもの月の文の代わりに言う（docs/rules-draft.md「日食」「月食」）。
// 雲に隠れているときと、画面の上へ出ているときは、見えないわけを言う（言葉と画面が食い違わないように）

/** 太陽や月の直径のこれだけが欠けたら、日食や月食と言う（画面で欠けていると分かる大きさ。作り手が決めた） */
const SEEN = 0.1
/** 潜っている間に、欠けた割合がこれだけ変わったら言う（作り手が決めた） */
const STEP = 0.1

type Point = { lat: number, lon: number }

/** 太陽の高さ（度）と、直径のどれだけが隠れているか。日食でないときと、沈んでいるときは 0 */
function sunAt(point: Point, ms: number) {
  const altitude = sunPosition(ms, point.lat, point.lon).altitude
  return { altitude, missing: altitude > 0 ? solarEclipse(ms, point.lat, point.lon)?.magnitude ?? 0 : 0 }
}

/** 月の高さ（度）と、直径のどれだけが地球の影に入っているか（すっかり入る皆既なら 1 以上）。月食でないときと、沈んでいるときは 0 */
function moonAt(point: Point, ms: number) {
  const altitude = moonState(ms, point.lat, point.lon).altitude
  return { altitude, missing: altitude > 0 ? lunarEclipse(ms, point.lat, point.lon)?.magnitude ?? 0 : 0 }
}

/** いまの日食か月食。起きていなければ null。clouds が null なら、雲のことは分からない */
export function eclipseWord(point: Point, ms: number, clouds: number | null): string | null {
  const cloudy = clouds != null && clouds >= CLOUDY
  const sun = sunAt(point, ms)
  if (sun.missing >= SEEN) {
    if (cloudy) return '日食が起きていますが雲で見えません'
    return sun.altitude > ABOVE_VIEW ? '日食が起きていますが太陽は高く昇っています' : 'いま日食で太陽が欠けています'
  }
  const moon = moonAt(point, ms)
  if (moon.missing < SEEN) return null
  if (cloudy) return '月食が起きていますが雲で見えません'
  if (moon.altitude > ABOVE_VIEW) return '月食が起きていますが月は高く昇っています'
  return moon.missing >= 1 ? 'いま皆既月食で月が赤く見えます' : 'いま月食で月が欠けています'
}

/** fromMs に潜り、toMs に水面へ戻ったあいだの、日食か月食の変わりかた。visible は、いま雲にさえぎられずに見えるはずか */
export function eclipseChange(point: Point, fromMs: number, toMs: number, visible: boolean): string | null {
  return solarChange(point, fromMs, toMs, visible) ?? lunarChange(point, fromMs, toMs, visible)
}

function solarChange(point: Point, fromMs: number, toMs: number, visible: boolean): string | null {
  const now = sunAt(point, toMs)
  // 太陽が沈んだあとは、日食のことは言わない
  if (now.altitude <= 0) return null
  const before = sunAt(point, fromMs).missing, after = now.missing
  if (before >= SEEN && after < SEEN) return '日食が終わりました'
  if (after < SEEN || !visible || now.altitude > ABOVE_VIEW) return null
  if (before < SEEN) return '日食が始まりました'
  if (after - before >= STEP) return '太陽がさらに欠けました'
  if (before - after >= STEP) return '太陽が戻ってきました'
  return null
}

function lunarChange(point: Point, fromMs: number, toMs: number, visible: boolean): string | null {
  const now = moonAt(point, toMs)
  // 月が沈んだあとは、月食のことは言わない
  if (now.altitude <= 0) return null
  const before = moonAt(point, fromMs).missing, after = now.missing
  if (before >= SEEN && after < SEEN) return '月食が終わりました'
  if (after < SEEN || !visible || now.altitude > ABOVE_VIEW) return null
  if (before < 1 && after >= 1) return before < SEEN ? '月食で月が赤くなりました' : '月が赤くなりました'
  if (before < SEEN) return '月食が始まりました'
  if (after < 1 && after - before >= STEP) return '月がさらに欠けました'
  // 皆既が終わってすぐは、光っている所がまだ細くて分からない
  if (after <= 1 - STEP && before - after >= STEP) return '月の光が戻ってきました'
  return null
}
