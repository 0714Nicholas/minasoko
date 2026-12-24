import { moonState } from '@/lib/weather/moon'
import { weatherToSound, type WeatherInput } from '@/lib/weather/seaCondition'

// 浮上したとき、潜っているあいだに海がどう変わったかを言う（docs/rules-draft.md「入口」）。
// 実際に変わったことだけを言う。変わっていなければ null（入口のいつもの文を出す）

/** 月がこれだけ高くなったら「高くなりました」と言う（度）。月 6 個ぶんほどで、画面でも分かる（作り手が決めた） */
const HIGHER_DEG = 3
/** 海面から見た月の高さがこれより低ければ、月の上の縁まで水平線の下にある（度）。上の縁がかかるのは -0.8° ほどなので、少し余裕を見る */
const SET_DEG = -1.1
/** 風がこれだけ変わったら言う（m/s）。境目をわずかに越えただけのときに、変わったと言わないため（作り手が決めた） */
const WIND_STEP = 2
/** 雲がこれだけ変わったら言う（%、作り手が決めた） */
const CLOUD_STEP = 25

/**
 * 月の変わりかた。fromMs に潜り、toMs に水面へ戻った。
 * moonriseMs はその海の月の出の時刻（分からないときは null）
 */
export function moonChange(point: { lat: number, lon: number }, moonriseMs: number | null, fromMs: number, toMs: number): string | null {
  if (moonriseMs == null || toMs < moonriseMs) return null
  const after = moonState(toMs, point.lat, point.lon).altitude
  if (after < SET_DEG) return '月が沈みました'
  if (fromMs < moonriseMs) return '月が昇りました'
  return after - moonState(fromMs, point.lat, point.lon).altitude >= HIGHER_DEG ? '月が高くなりました' : null
}

/** 天気の変わりかた。雪と雨、風、雲の順に見て、いちばん先に当てはまった 1 つだけを言う */
export function weatherChange(before: WeatherInput, after: WeatherInput): string | null {
  const a = weatherToSound(before)
  const b = weatherToSound(after)
  const falls = (v: number) => v >= 0.05 // 言葉にする強さ（lib/weather/seaCondition.ts と同じ）
  const none = (v: number) => v < 0.01 // 画面に雨や雪を描かない強さ
  const strong = (v: number) => v >= 0.6 // 荒れている風・強い雨

  if (falls(b.snow) && none(a.snow)) return strong(b.wind) ? '吹雪になりました' : '雪が降り始めました'
  if (falls(b.rain) && none(a.rain) && none(b.snow)) return strong(b.wind) ? '嵐になりました' : '雨が降り始めました'
  if (none(b.snow) && none(b.rain)) {
    if (falls(a.snow)) return '雪がやみました'
    if (falls(a.rain)) return '雨がやみました'
  }

  const wind = after.windSpeed - before.windSpeed
  if (wind >= WIND_STEP && strong(b.wind) && !strong(a.wind)) return '海が荒れてきました'
  if (wind >= WIND_STEP && b.wind >= 0.3 && a.wind < 0.3) return '風が出てきました'
  if (wind <= -WIND_STEP && ((strong(a.wind) && !strong(b.wind)) || (a.wind >= 0.3 && b.wind < 0.3))) return '風が弱くなりました'

  // 雨や雪のあいだは、雲のことは言わない
  if (!none(b.snow) || !none(b.rain)) return null
  const clouds = after.clouds - before.clouds
  if (clouds >= CLOUD_STEP && b.overcast >= 0.7 && a.overcast < 0.7) return '曇ってきました'
  if (clouds <= -CLOUD_STEP && a.overcast >= 0.7) return b.overcast <= 0.2 ? '晴れてきました' : '雲が減りました'
  return null
}
