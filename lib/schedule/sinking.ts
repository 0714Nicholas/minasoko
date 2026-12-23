// 沈み方（docs/rules-draft.md「沈む速さ」）。
// 沈む速さは、どの海でも同じ（1 秒に 3 m）。海底に着くまでの長さは、月が選んだ海の深さで決まる。
// 潜航は、「潜る」を押した時に、水面から始まる。海底には、浮上するまで居られる。

/** 途中の沈む速さ（m/秒）。作り手が決めた値 */
export const SINK_SPEED_M_S = 3
/** 始めの 1 分はだんだん速く、最後の 1 分はだんだん遅く（浅い海では、潜る時間の半分ずつ） */
export const RAMP_MS = 60 * 1000
/**
 * その海の深さで、海底に着くまでの長さ（ms、1 秒単位に丸める）。
 * 始めと終わりの 1 分は、途中の速さの半分ずつ進むので、深さ ÷ 3 m/s ＋ 1 分。
 * 180 m より浅い海では、その 2 分のうちに着いてしまうので、前半で速くなり後半で遅くなる形にする（いちばん速いときで 3 m/s）
 */
export function diveLengthMs(seabedDepth: number): number {
  const rampDepth = SINK_SPEED_M_S * (RAMP_MS / 1000) // 180 m
  const sec = seabedDepth >= rampDepth
    ? seabedDepth / SINK_SPEED_M_S + RAMP_MS / 1000
    : (2 * seabedDepth) / SINK_SPEED_M_S
  return Math.max(1, Math.round(sec)) * 1000
}

/** 始めと終わりの、速さが変わっていく長さ（ふつうは 1 分。浅い海では潜る時間の半分） */
export function rampMs(diveMs: number): number {
  return Math.min(RAMP_MS, diveMs / 2)
}

/** 途中の一定の速さ（m/ms）。始めと終わりは、その半分ずつ進む */
function cruiseSpeed(seabedDepth: number, diveMs: number): number {
  return seabedDepth / (diveMs - rampMs(diveMs))
}

// 沈み方：止まった所から始めの 1 分でだんだん速くなり、同じ速さで沈み、
// 最後の 1 分で速さを 0 まで落として、ちょうど diveMs で海底に着く（始めと終わりは同じ形）
export function sinkingDepth(elapsedMs: number, seabedDepth: number, diveMs: number): number {
  const t = Math.max(0, Math.min(diveMs, elapsedMs))
  const r = rampMs(diveMs)
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - r
  if (t <= r) return v * (t * t) / (2 * r)
  if (t <= landingFrom) return v * (r / 2 + (t - r))
  const s = t - landingFrom
  return v * (r / 2 + (landingFrom - r) + s - (s * s) / (2 * r))
}

/** いまの沈む速さ（m/秒）。sinkingDepth を時間で微分したもの。潜る前と、海底に着いたあとは 0 */
export function sinkingSpeed(elapsedMs: number, seabedDepth: number, diveMs: number): number {
  if (elapsedMs < 0 || elapsedMs >= diveMs) return 0
  const r = rampMs(diveMs)
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - r
  const k = elapsedMs < r ? elapsedMs / r
    : elapsedMs <= landingFrom ? 1
    : 1 - (elapsedMs - landingFrom) / r
  return v * k * 1000
}

/** 最後の、だんだん遅くなるあいだの進み具合 0..1（見ている向きを、真下から前へ上げていく） */
export function landingProgress(elapsedMs: number, diveMs: number): number {
  const r = rampMs(diveMs)
  return Math.min(1, Math.max(0, (elapsedMs - (diveMs - r)) / r))
}
