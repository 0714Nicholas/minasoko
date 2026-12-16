// ソナー（docs/rules-draft.md「海底（音で知る）」）。
// 音を出す間隔は人が決め（一定）、こだまが返る時間は物理が決める。
// 音を出す時刻は、潜航の始まりから数えるので、同じ潜航の人は全員同じ時刻に聞く。

/** 水の中の音の速さ（m/s） */
export const SOUND_SPEED = 1500
/** 音を出す間隔（ミリ秒）。聞いて決めるまでの案は 10 秒 */
export const DEFAULT_PING_MS = 10_000
/** 聞き比べのために、試すときだけ ?ping=8 のように選べる間隔（秒） */
const TRY_PING_S = [8, 10, 15]

export function pingIntervalMs(): number {
  if (typeof window === 'undefined') return DEFAULT_PING_MS
  const s = Number(new URLSearchParams(window.location.search).get('ping'))
  return TRY_PING_S.includes(s) ? s * 1000 : DEFAULT_PING_MS
}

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
