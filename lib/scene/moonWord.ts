// 入口で、その海の月の出のことを言う（docs/rules-draft.md）。月の出は、この海が選ばれた理由なので、天気より先に言う。
// 「もうすぐ」「ばかり」と言うのは、月の出の前後 30 分まで（作り手が決めた）
const NEAR_MIN = 30

/** 月の出まで inMin 分（昇ったあとは負）。分からないときは null */
export function moonWord(inMin: number | null): string | null {
  if (inMin == null) return null
  if (inMin > NEAR_MIN) return 'これから月が昇ります'
  if (inMin >= 0) return 'もうすぐ月が昇ります'
  if (inMin >= -NEAR_MIN) return '月が昇ったばかりです'
  return '少し前に月が昇りました'
}
