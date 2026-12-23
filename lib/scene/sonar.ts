// ソナー。アプリではもう鳴らさない。前の音との聴き比べ（/listen/compare）のために残している。
// 音を出す間隔は人が決め（一定）、こだまが返る時間は物理が決める。
// 音を出す時刻は、潜り始めから数える。

/** 水の中の音の速さ（m/s） */
export const SOUND_SPEED = 1500
/** 音を出す間隔（ミリ秒） */
export const DEFAULT_PING_MS = 10_000

/** 時刻 nowMs より前で、いちばん新しく音を出した時刻 */
export function lastPingAt(nowMs: number, epochMs: number, intervalMs: number): number {
  return epochMs + Math.floor((nowMs - epochMs) / intervalMs) * intervalMs
}

/** 距離 distanceM の所から、こだまが返ってくるまでの秒数（行って帰る） */
export function echoDelaySeconds(distanceM: number): number {
  return (2 * Math.max(0, distanceM)) / SOUND_SPEED
}

export type SonarState = {
  /** 音を数え始める時刻（その潜航の開始時刻） */
  epochMs: number
  intervalMs: number
  /** いまの水深（m） */
  depthM: number
  /** 真下の海底の水深（m） */
  seabedM: number
}
