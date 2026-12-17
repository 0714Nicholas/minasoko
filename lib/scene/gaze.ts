// 見ている向き（docs/rules-draft.md「見ている向き」）。水平から下へ何度傾いているか（ラジアン、下が正）。
// - 水面：月の方角の水平線（0）
// - 潜る瞬間：水面を抜けながら、真下へ傾く
// - 沈んでいるあいだ：真下（90°）。雪は下から近づき、ソナーの海底は降りていく先に見える
// - 最後の 1 分（沈む速さがゆっくりになるあいだ）：顔を上げていく
// - 海底：目の高さ 2 m から、海底に沿って少し下（10°）を見る
export const LOOK_DOWN = Math.PI / 2
export const SEABED_LOOK_DOWN = (10 * Math.PI) / 180

/** 水の中で、着地の進み具合 landing（0：まだ沈んでいる、1：海底）から決まる向き */
export function underwaterPitch(landing: number): number {
  const t = Math.min(1, Math.max(0, landing))
  const ease = t * t * (3 - 2 * t)
  return LOOK_DOWN + (SEABED_LOOK_DOWN - LOOK_DOWN) * ease
}

/**
 * 描画のあいだ、海面の眺めと水の中のものが同じものを使うための入れ物。
 * pitch：見ている向き。seaBody：その海から上がってくる光の色（海面の眺めが計算したもの。水の中の背景に使う）
 */
export type GazeRef = { current: { pitch: number, seaBody: [number, number, number] } }
