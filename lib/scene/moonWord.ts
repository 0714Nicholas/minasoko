// 入口で、その海の月のことを言う（docs/rules-draft.md）。月は、この海が選ばれた理由なので、天気より先に言う。
// 言葉と画面が食い違わないように、月が見えないはずのときは、見えないわけを言う。
// 境目の数字は、どれも作り手が決めた

/** 昇ってからこれより短ければ「ばかり」、RECENT_MIN までは「少し前」と言う（分） */
const FRESH_MIN = 30
const RECENT_MIN = 90
/** 光っている割合がこれより小さければ、見えないと言う（夜は新月の前後 2 日ほど、太陽が出ているあいだは 3 日ほど） */
const THIN = 0.05
const THIN_BY_DAY = 0.12
/** 雲がこれより多ければ、隠れていると言う（%）。「曇っています」と同じ境目（lib/weather/seaCondition.ts） */
export const CLOUDY = 70
export const MOON_BEHIND_CLOUDS = '月は雲に隠れています'
/** 月がこれより高ければ、入口の画面の上へ出ている（度。画面の上の端は約 26°） */
export const ABOVE_VIEW = 25

/** 月が見えないわけ。見えるはずのときは null。clouds が null なら、雲のことは分からない */
export function moonHidden(illumination: number, sunUp: boolean, clouds: number | null): string | null {
  if (illumination < (sunUp ? THIN_BY_DAY : THIN)) return '新月が近いので月はほとんど見えません'
  if (clouds != null && clouds >= CLOUDY) return MOON_BEHIND_CLOUDS
  return null
}

/** 月が昇ってから ago 分。altitude は海面から見た高さ（度） */
export function moonWord(ago: number, altitude: number): string {
  if (altitude > ABOVE_VIEW) return '月は高く昇っています'
  if (ago <= FRESH_MIN) return '月が昇ったばかりです'
  if (ago <= RECENT_MIN) return '少し前に月が昇りました'
  return '月が出ています'
}
