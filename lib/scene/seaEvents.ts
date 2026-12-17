// 音が鳴った瞬間を、映像へ知らせる小さな連絡路。
// 音（useDeepSeaAudio）と映像（DeepSeaCanvas）は別々に動いているので、ここを通して「いま泡が鳴った」などを伝える

export type SeaEvent =
  /** 泡が昇る音。side は左右（-1 が左、1 が右）、step は泡と泡の間の秒数 */
  | { type: 'bubbles', side: number, count: number, step: number }
  /** 水に入った瞬間。体のまわりに入っていた空気が、泡になって昇る */
  | { type: 'entry', count: number }
  /** 鯨の声。x は左右（-1..1）、front は前方なら 1・後方なら 0 に近い */
  | { type: 'whale', x: number, front: number, level: number }
  /** 海の和音が移った。degree は和音の根音が旋法の何度目か（0 が主和音）。-1 は和音が止まったとき */
  | { type: 'chord', degree: number }

type Listener = (event: SeaEvent) => void
const listeners = new Set<Listener>()

export function emitSeaEvent(event: SeaEvent) {
  for (const listener of listeners) listener(event)
}

export function onSeaEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
