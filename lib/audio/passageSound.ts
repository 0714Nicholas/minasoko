// 水に入るときと、水面に出るときの音。映像（components/scene/WaterPassage.tsx）の時刻に合わせて鳴らす。
// ほかの場所で録られた水の録音（CC0）から作った。作り方は scripts/make-passage-sound.py、出典は docs/credits.md。
//
// 鳴っている音にフィルターをかけてこもらせると、加工した音に聞こえる。
// 水の上の音と水の中の音を別々に持ち、体が水に当たる音のかげで入れ替える。音色は、途中で変えない
import { createSpacePanner } from '@/lib/audio/space'

// 端末は /audio/ のファイルを取っておき、次からは取りに行かない（public/sw.js）。音を替えるときは、フォルダの番号を上げる
const FOLDER = '/audio/passage-1'
const NAMES = ['dive', 'rise', 'swell', 'calm', 'rough'] as const
type Clip = typeof NAMES[number]

/** それぞれの音の中で、水面を通る時刻（秒） */
const DIVE_CROSSING = 0.2
const RISE_CROSSING = 4.5
const SWELL_CROSSING = 1.95
/** 浮上の音は、水面を抜けるこの秒数だけ前に始める */
export const RISE_SOUND_LEAD = 4.8
/** 水面に出てから、水の上の音が消えるまでの秒数。だんだん小さくしていく */
export const SURFACE_SECONDS = 60
/** 水の上にいるあいだの、潜航中の音（ピンクノイズ）の大きさ */
const BED_ABOVE = 0.1
/** 水に入った直後の、風と雨の音の大きさ */
const AIR_BELOW = 0.12
/** 波の録音の、はじめと終わりにある、立ち上がりと消えぎわ（秒）。つなぐときは使わない */
const WAVE_EDGE = 0.6
/** 波の録音をつないで長く鳴らすとき、前の波と次の波を重ねる秒数 */
const WAVE_OVERLAP = 3

const clips: Partial<Record<Clip, AudioBuffer>> = {}
let loading = false

/** 入口の画面が出てから、音を読み込んでおく（合わせて約 1.2 MB） */
export function loadPassageClips(): () => void {
  if (loading || typeof OfflineAudioContext === 'undefined') return () => {}
  const id = window.setTimeout(() => {
    loading = true
    const decoder = new OfflineAudioContext(2, 1, 48000)
    void Promise.all(NAMES.map(async (name) => {
      const response = await fetch(`${FOLDER}/${name}.mp3`, { priority: 'low' })
      if (!response.ok) throw new Error(`${name}: ${response.status}`)
      clips[name] = await decoder.decodeAudioData(await response.arrayBuffer())
    })).catch(() => { loading = false /* 読めなければ、前からの合成の音を使う */ })
  }, 1000)
  return () => window.clearTimeout(id)
}

export function passageReady(): boolean {
  return NAMES.every((name) => clips[name])
}

export type PassageParts = {
  ctx: AudioContext
  dest: AudioNode
  /** 潜っているあいだのピンクノイズの大きさ。水の上では小さくする */
  bed: AudioParam
  /** その海の風・雨・雪の大きさ。水の上の音なので、水に入ったら小さくする */
  air: AudioParam
  spatial: boolean
  /** その海の風の強さ 0..1（18 m/s で 1） */
  wind: number
}

/** sources は、鳴らしている録音と、それが鳴り始める時刻 */
type Passage = { ctx: AudioContext, out: GainNode, sources: Map<AudioBufferSourceNode, number> }
const playing = new Set<Passage>()

function open(p: PassageParts): Passage {
  const out = p.ctx.createGain()
  out.connect(p.dest)
  const passage = { ctx: p.ctx, out, sources: new Map<AudioBufferSourceNode, number>() }
  playing.add(passage)
  return passage
}

/** 鳴っているものがなくなったら、片づける */
function settle(passage: Passage) {
  if (passage.sources.size > 0) return
  passage.out.disconnect()
  playing.delete(passage)
}

const gainOf = (ctx: AudioContext, value: number, to: AudioNode) => {
  const gain = ctx.createGain()
  gain.gain.value = value
  gain.connect(to)
  return gain
}

/** 録音を 1 つ鳴らす。at を過ぎていたら、そのぶん先から鳴らす */
function play(passage: Passage, clip: Clip, at: number, dest: AudioNode, offset = 0, rate = 1) {
  const { ctx, sources } = passage
  const buffer = clips[clip]
  const late = Math.max(0, ctx.currentTime - at)
  if (!buffer || offset + late * rate >= buffer.duration) return
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate
  if (late > 0) {
    // 途中から鳴らすときは、プツッと言わないように、すばやく立ち上げる
    const soft = gainOf(ctx, 0, dest)
    soft.gain.setValueAtTime(0, at + late)
    soft.gain.linearRampToValueAtTime(1, at + late + 0.08)
    source.connect(soft)
  } else {
    source.connect(dest)
  }
  source.start(at + late, offset + late * rate)
  sources.set(source, at + late)
  source.onended = () => {
    sources.delete(source)
    source.disconnect()
    settle(passage)
  }
}

function stopAll(passage: Passage, at: number) {
  passage.sources.forEach((startsAt, source) => {
    source.stop(at)
    if (startsAt < at) return
    // まだ鳴り始めていないものは、鳴らさずに片づける
    source.onended = null
    source.disconnect()
    passage.sources.delete(source)
  })
  settle(passage)
}

/** at から seconds 秒で、大きさをなめらかに入れ替える。前と次を重ねても、聞こえる大きさが変わらない曲線 */
function swap(gain: AudioParam, at: number, seconds: number, rising: boolean) {
  const steps = 33
  gain.setValueCurveAtTime(Float32Array.from({ length: steps }, (_, i) => {
    const angle = i / (steps - 1) * Math.PI / 2
    return rising ? Math.sin(angle) : Math.cos(angle)
  }), at, seconds)
}

/**
 * 波の録音を鳴らす。1 本は 22 秒なので、until までの長さに足りないぶんは、同じ録音の別のところを重ねながらつなぐ。
 * つなぐたびに、始める所と速さを少し変えて、同じ波が決まった間隔で返ってこないようにする
 */
function playWaves(passage: Passage, clip: Clip, dest: AudioNode, offset: number, rate: number, until?: number) {
  const { ctx } = passage
  const buffer = clips[clip]
  if (!buffer) return
  if (until == null) {
    play(passage, clip, ctx.currentTime, dest, offset, rate)
    return
  }
  let at = ctx.currentTime
  for (let i = 0; at < until; i++) {
    const from = i === 0 ? offset : WAVE_EDGE + Math.random() * 3
    const speed = i === 0 ? rate : rate * (0.97 + Math.random() * 0.06)
    const end = at + (buffer.duration - WAVE_EDGE - from) / speed
    const part = gainOf(ctx, i === 0 ? 1 : 0, dest)
    if (i > 0) swap(part.gain, at, WAVE_OVERLAP, true)
    swap(part.gain, end - WAVE_OVERLAP, WAVE_OVERLAP, false)
    play(passage, clip, at, part, from, speed)
    at = end - WAVE_OVERLAP
  }
}

/**
 * その海の波を鳴らし始める。穏やかな海と荒れた海の録音を、風の強さで混ぜる。
 * 立体音では、後ろからも別の波が聞こえる。until を渡すと、その時刻まで続ける
 */
function waves(p: PassageParts, passage: Passage, to: AudioNode[], until?: number) {
  const { ctx } = p
  const front = ctx.createGain()
  for (const node of to) front.connect(node)

  let behind: ChannelSplitterNode | null = null
  if (p.spatial) {
    behind = ctx.createChannelSplitter(2)
    for (const [channel, x] of [[0, 2.2], [1, -2.2]]) {
      const panner = createSpacePanner(ctx, { x, y: 0.4, z: 2.2 })
      behind.connect(panner, channel)
      panner.connect(front)
    }
  }

  const storm = Math.max(0, Math.min(1, (p.wind - 0.15) / 0.6))
  const loudness = 0.8 + 0.3 * p.wind
  // 毎回、少し違う波から始める。前と後ろは、同じ波が重ならないように離す
  const start = Math.random() * 3
  for (const [clip, share] of [['calm', Math.cos(storm * Math.PI / 2)], ['rough', Math.sin(storm * Math.PI / 2)]] as const) {
    if (share < 0.02) continue
    playWaves(passage, clip, gainOf(ctx, share * loudness, front), WAVE_EDGE + start, 1, until)
    if (behind) playWaves(passage, clip, gainOf(ctx, share * loudness * 0.7, behind), 5 + start, 0.94, until)
  }
}

/** いまの大きさから、なめらかに変える。前の予約は取り消す */
function glideTo(param: AudioParam, value: number, now: number) {
  const level = param.value
  param.cancelScheduledValues(now)
  // 初めて潜るときは音が消えているので、すぐに変えてよい
  param.setValueAtTime(Math.min(level, value), now)
  param.setTargetAtTime(value, now, 0.3)
}

/**
 * 潜る。押したらすぐに波の音を鳴らし始める。
 * 返す関数に、水に入る時刻を渡すと「ざっぶーん」と水に入り、低い響きが尾を引いて静かになる
 */
export function diveSound(p: PassageParts): (at: number) => void {
  const { ctx, bed, air } = p
  const pressed = ctx.currentTime
  // 浮上のあとの波がまだ聞こえていたら、新しい波と入れ替える
  for (const old of playing) {
    if (old.ctx !== ctx) { playing.delete(old); continue }
    old.out.gain.setTargetAtTime(0, pressed, 0.3)
    stopAll(old, pressed + 2)
  }
  glideTo(bed, BED_ABOVE, pressed)
  glideTo(air, 1, pressed)

  const passage = open(p)
  const above = gainOf(ctx, 0, passage.out)
  above.gain.setValueAtTime(0, pressed)
  above.gain.linearRampToValueAtTime(0.7, pressed + 0.8)
  waves(p, passage, [above])

  return (at) => {
    const now = ctx.currentTime
    const crossing = Math.max(now + 0.05, at)
    const { gain } = above
    if (crossing < pressed + 1.2) {
      // 音の時計の動き出しが遅れたときは、立ち上がりの途中から下げる
      gain.cancelScheduledValues(now)
      gain.setValueAtTime(0.7 * Math.min(1, (now - pressed) / 0.8), now)
    }
    gain.linearRampToValueAtTime(0.75, Math.max(now + 0.02, crossing - 0.3))
    gain.linearRampToValueAtTime(0.65, crossing)
    gain.linearRampToValueAtTime(0, crossing + 0.14)
    stopAll(passage, crossing + 0.3)
    // ひとつ大きな波が来て、そこへ飛び込む
    play(passage, 'swell', at - SWELL_CROSSING, gainOf(ctx, 0.65 + 0.35 * p.wind, passage.out))
    play(passage, 'dive', at - DIVE_CROSSING, passage.out)
    air.setTargetAtTime(AIR_BELOW, crossing, 0.05)
    // 水の中の響きが消えていくあいだに、潜航中の音が戻ってくる
    for (const level of [bed, air]) level.setTargetAtTime(1, crossing + 1.8, 2.2)
  }
}

/**
 * 浮上する。こもった波の音が近づき、「ざばっ」と水面を抜けて、水の上の波が残る。at は水面を抜ける時刻。
 * 残った波と風と雨は、1 分ほどかけて小さくなって消える。画面の時計が遅れても音が乱れないように、終わりまで先に予約しておく
 */
export function riseSound(p: PassageParts, at: number) {
  const { ctx, bed, air } = p
  const now = ctx.currentTime
  const crossing = Math.max(now + 0.1, at)
  const passage = open(p)
  const above = gainOf(ctx, 0, passage.out)
  above.gain.setValueAtTime(0, crossing - 0.04)
  above.gain.linearRampToValueAtTime(0.75, crossing + 0.12)
  above.gain.linearRampToValueAtTime(0.7, crossing + 1)
  above.gain.linearRampToValueAtTime(0.6, crossing + 2.5)
  above.gain.linearRampToValueAtTime(0.4, crossing + 10)
  above.gain.linearRampToValueAtTime(0, crossing + SURFACE_SECONDS)
  // 水の中で聞く波。こもり方は決まっていて、近づくにつれて大きくなるだけ
  const below = gainOf(ctx, 0, passage.out)
  below.gain.setValueAtTime(0, now)
  below.gain.linearRampToValueAtTime(1.1, crossing)
  below.gain.linearRampToValueAtTime(0, crossing + 0.15)
  const water = ctx.createBiquadFilter()
  water.type = 'lowpass'
  water.frequency.value = 420
  water.Q.value = 0.5
  water.connect(below)
  waves(p, passage, [above, water], crossing + SURFACE_SECONDS)
  stopAll(passage, crossing + SURFACE_SECONDS + 0.5)
  play(passage, 'rise', at - RISE_CROSSING, passage.out)
  // 潜航中の音は、しぶきのかげで小さくする
  bed.setTargetAtTime(BED_ABOVE * 0.8, crossing - 0.05, 0.06)
  air.setTargetAtTime(1, crossing - 0.05, 0.06)
  // 入口に戻ったら、潜航中の音は消し、風と雨は波と一緒に小さくしていく
  bed.setValueAtTime(BED_ABOVE * 0.8, crossing + 2.5)
  bed.linearRampToValueAtTime(0, crossing + 10)
  air.setValueAtTime(1, crossing + 2.5)
  air.linearRampToValueAtTime(0.65, crossing + 10)
  air.linearRampToValueAtTime(0, crossing + SURFACE_SECONDS)
}
