// 浮上のしかた（docs/rules-draft.md「浮上する」）。
// 本当に 1 秒 3 m で戻ると、沈むのと同じだけかかる。帰り道は、作り手が数秒に縮めている。
// 光と音は、いた深さから水面までを通る。雪と海底の見かけの動きは、目が回らないよう、ゆっくりにする。

/** 水面のすぐ近くから浮上するときの長さと、200 m より深い所から浮上するときの長さ（ms） */
const RISE_MIN_MS = 7000
const RISE_MAX_MS = 12000
const RISE_MAX_FROM_M = 200
/** 雪と海底が下へ流れて見える、いちばん速い速さ（m/秒） */
const RISE_LOOK_M_S = 5

/** その深さから、水面に着くまでの長さ（ms） */
export function riseLengthMs(fromM: number): number {
  const k = Math.min(1, Math.max(0, fromM) / RISE_MAX_FROM_M)
  return Math.round(RISE_MIN_MS + (RISE_MAX_MS - RISE_MIN_MS) * k)
}

/** 最後の、水面が見えてくる深さ（m）と、そこを昇る長さ（ms） */
const RISE_LAST_M = 30
const RISE_LAST_MS = 4800

/** 浮上し始めてからの深さ（m）。暗い所は速く、水面の見える最後の 30 m はゆっくり通る */
export function risingDepth(elapsedMs: number, fromM: number, riseMs: number): number {
  const last = Math.min(fromM, RISE_LAST_M)
  const lastMs = fromM > RISE_LAST_M ? Math.min(riseMs, RISE_LAST_MS) : riseMs
  const t = Math.min(riseMs, Math.max(0, elapsedMs))
  if (t < riseMs - lastMs) {
    // 深さの比で縮めていく（どの深さからでも、同じように明るくなり始める）
    const u = Math.pow(t / (riseMs - lastMs), 1.3)
    return last * Math.pow(fromM / last, 1 - u)
  }
  return last * Math.pow((riseMs - t) / lastMs, 1.15)
}

/** 雪と海底の見かけの速さ（m/秒）。止まった所から速くなり、水面の手前でまた遅くなる */
export function risingLookSpeed(elapsedMs: number, riseMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / riseMs))
  return RISE_LOOK_M_S * Math.sin(Math.PI * t)
}
