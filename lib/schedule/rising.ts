// 浮上のしかた（docs/rules-draft.md「浮上する」）。
// 本当に 1 秒 3 m で戻ると、沈むのと同じだけかかる。帰り道は、作り手が数秒に縮めている。
// 光と音は、いた深さから水面までを通る。雪と海底の見かけの動きは、目が回らないよう、ゆっくりにする。

/** 水面のすぐ近くから浮上するときの長さと、200 m より深い所から浮上するときの長さ（ms） */
const RISE_MIN_MS = 5000
const RISE_MAX_MS = 9000
const RISE_MAX_FROM_M = 200
/** 雪と海底が下へ流れて見える、いちばん速い速さ（m/秒） */
const RISE_LOOK_M_S = 5

/** その深さから、水面に着くまでの長さ（ms） */
export function riseLengthMs(fromM: number): number {
  const k = Math.min(1, Math.max(0, fromM) / RISE_MAX_FROM_M)
  return Math.round(RISE_MIN_MS + (RISE_MAX_MS - RISE_MIN_MS) * k)
}

/** 浮上し始めてからの深さ（m）。暗い所は速く、光のある所はゆっくり通る */
export function risingDepth(elapsedMs: number, fromM: number, riseMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / riseMs))
  return fromM * Math.pow(1 - Math.pow(t, 1.5), 4)
}

/** 雪と海底の見かけの速さ（m/秒）。止まった所から速くなり、水面の手前でまた遅くなる */
export function risingLookSpeed(elapsedMs: number, riseMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / riseMs))
  return RISE_LOOK_M_S * Math.sin(Math.PI * t)
}
