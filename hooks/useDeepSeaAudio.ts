'use client'

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { pauseBackgroundPlayback, restoreBackgroundPlayback, startBackgroundPlayback } from '@/lib/audio/backgroundPlayback'
import { weatherToSound } from '@/lib/weather/seaCondition'
import { warmSpacePanner, createSpacePanner, glide, placeAt, surfaceHeight } from '@/lib/audio/space'
import { cueClip, loadCueClip, strikeWhale } from '@/lib/audio/cueSound'
import { diveSound, loadPassageClips, passageReady, riseSound, type PassageParts } from '@/lib/audio/passageSound'
import { pinkNoiseBuffer, prepareNoise, reverbBuffer } from '@/lib/audio/preparedNoise'
import { chordAt, midiToHz, seaKey } from '@/lib/audio/harmony'
import { emitSeaEvent } from '@/lib/scene/seaEvents'
import { echoDelaySeconds, lastPingAt, type SonarState } from '@/lib/scene/sonar'

export const DEFAULT_MASTER_VOLUME = 0.8

const LIMITER_TRIM = 0.82

// 休憩中の音の深さ。波と風がはっきり聞こえる、水面のすぐ下
const REST_DEPTH = 0.2

// 水面の音を置くパンナー。潜るほど上へ遠ざかる
type SurfacePanner = { panner: PannerNode, x: number, z: number }

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

type SoundKnobs = ReturnType<typeof weatherToSound>

// 雨粒・氷の粒に使う、短く減衰するノイズ。attackSec を与えると、いきなり鳴らずに丸く立ち上がる
function createDropBuffer(ctx: AudioContext, durationSec: number = 0.03, attackSec: number = 0) {
  const length = Math.floor(ctx.sampleRate * durationSec)
  const rise = Math.floor(ctx.sampleRate * attackSec)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) {
    const attack = i < rise ? 0.5 - 0.5 * Math.cos(Math.PI * i / rise) : 1
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 4) * attack
  }
  return buffer
}

function hashCode(str: string) {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i)
    hash |= 0
  }
  return hash
}

// 水面を抜ける・水に入るときの「ざっ」という水の音。左右で中身の違うノイズにして、顔のまわりに広がるようにする
function waterSwash(ctx: AudioContext, dest: AudioNode, at: number, opts: { from: number, to: number, peak: number, rise: number, length: number }) {
  const length = Math.floor(ctx.sampleRate * opts.length)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  }
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.Q.value = 0.7
  filter.frequency.setValueAtTime(opts.from, at)
  filter.frequency.exponentialRampToValueAtTime(opts.to, at + opts.length * 0.6)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(opts.peak, at + opts.rise)
  gain.gain.setTargetAtTime(0, at + opts.rise, (opts.length - opts.rise) / 4)
  src.connect(filter).connect(gain).connect(dest)
  src.start(at)
  src.stop(at + opts.length)
  src.onended = () => gain.disconnect()
}

// 鉢を鳴らしたような、澄んで長く残る音。倍音は鉢に近い整数でない比にし、
// それぞれに少しだけ高さのずれた音を重ねて、ゆっくりうなるようにする。
// partials は [基音に対する比, 大きさ, 消えるまでの秒数]。最後の音が止まる時刻を返す
function ringBowl(ctx: AudioContext, dest: AudioNode, at: number, f0: number, partials: [number, number, number][]): number {
  let lastStop = at
  for (const [ratio, peak, decay] of partials) {
    const freq = f0 * ratio
    for (const [detune, weight] of [[0, 0.7], [0.8 * Math.sqrt(ratio), 0.3]] as const) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = freq + detune
      const gain = ctx.createGain()
      // 柔らかいばちで叩いたように、ごく短く立ち上げる（いきなり立ち上げるとプチッと鳴る）
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(peak * weight, at + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + decay)
      osc.connect(gain).connect(dest)
      osc.start(at)
      osc.stop(at + decay + 0.1)
      osc.addEventListener('ended', () => gain.disconnect())
    }
    lastStop = Math.max(lastStop, at + decay + 0.1)
  }
  return lastStop
}

// 決めた時間を知らせる音：何秒後に、どの大きさで打つか
const CUE_STRIKES = [
  { after: 0, level: 0.8 },
  { after: 6, level: 1.2 },
  { after: 12, level: 1.6 },
]
// そのあいだの海の音の大きさ（ふだんを 1 として）
const CUE_DUCK = 0.5
// クジラの音の大きさ（大きさ 1 で打つとき）。聴き比べて選んだものに合わせた
const CUE_WHALE = 0.32

// 素の音のピンクノイズの広がり（2026-12-25 に聴き比べて選んだ）。
// まわり一面から来る音は、低いほど両耳に同じように届く。だから低い音は左右で同じにし、高くなるほど別々にする。
// 左右で違う分（side）を SIDE_HZ より下で弱め、そのぶん左右で同じ分（mid）を MID_HZ より下で足して、音色は変えない
const PLAIN_SIDE_HZ = 300
const PLAIN_SIDE_Q = -6
const PLAIN_MID_HZ = 475
// 耳にほとんど聞こえない低さ。音の力の 4 割以上を占めていたので切る
const PLAIN_LOWEST_HZ = 30
// こもらせる所に、ふくらみを作らない形（Q は dB）
const FLAT_Q = -3.01
// 上の 2 つで小さく聞こえる分（約 2.8 dB）を戻す
const PLAIN_LEVEL = 1.37

// 素の音で、海底でも残すピンクノイズの高さ
const PLAIN_SEABED_HZ = 500
// 海底に着いたら、1 分ほどかけてこの高さと大きさ（潜っているあいだを 1 として）まで静かにする。
// 別の音には切り替えない（2026-12-24 に聴き比べて決めた。耳の感じで約 3 dB 小さい）
const PLAIN_RESTING_HZ = 400
const PLAIN_RESTING_LEVEL = 0.85
const PLAIN_RESTING_TIME = 20 // 時定数（秒）。3 倍の 60 秒で、ほぼ着く

/** 寝るときに消していく音量。決めた時間をかけて、1 からまっすぐ 0 へ下げる */
function fadeLevel(fade: { from: number, to: number } | null, at: number): number {
  if (!fade) return 1
  return Math.max(0, Math.min(1, (fade.to - at) / (fade.to - fade.from)))
}

// 映像の時刻（performance.now と同じ時計）を、音の時計に直す。耳に届くまでの遅れのぶん、早く鳴らす
const audioTimeOf = (ctx: AudioContext, at: number) =>
  ctx.currentTime + (at - performance.now()) / 1000 - Math.min(0.25, ctx.outputLatency || ctx.baseLatency || 0)

export function useDeepSeaAudio(opts: {
  enabled: boolean,
  progress: number,
  windSpeed: number,
  rainAmount: number,
  snowAmount?: number,
  clouds?: number,
  temp?: number,
  descent: number,
  /** 休憩中か。水面の近くの音にして、波をゆっくり不規則に寄せては返させる */
  resting?: boolean,
  /** 集中ミックス（定時潜航）。急に注意を引く音を減らし、低音や揺れを控えめにする */
  focusMix?: boolean,
  /** 海底へ降りて終わる潜航か（定時潜航）。最後に浮かび上がる音の流れをやめ、休憩も深いところの音のまま静かにする */
  onSeabed?: boolean,
  /** 定時潜航中の進み具合 0..1（潜航中以外は null）。音の流れ（導入・静けさ・浮上）に使う */
  diveFraction?: number | null
  /** 立体音（イヤホン向け）で始めるか。途中で切り替えるときは applySpatial を使う */
  spatial?: boolean
  /** 鯨や泡など、海の生き物の音を鳴らすか（初期値は鳴らす）。試聴で「海らしさ」を外して聞き比べるときに false にする */
  creatures?: boolean
  /** いま潜っている海の名前。海ごとの和音（主音と旋法）を決める */
  seaName?: string
  /** 和音の流れの起点（定時潜航なら潜航の開始時刻）。同じ海・同じ起点なら誰でも同じ和音になる */
  harmonyEpoch?: number
  /** その海の太陽の高度（度）。夜は和音を暗く、低めにする */
  sunAltitude?: number
  /** ソナー（みんなで潜るとき）。一定の間隔で音を出し、真下の海底からのこだまを本当の時間で返す */
  sonar?: SonarState | null
  /**
   * 素の音。ピンクノイズと、その海の風・雨・雪だけにする（アプリの潜航中は、いつもこれ）。
   * 和音・低いうなり・ソナー・生き物・満ち引きの揺れ・水に入るときの鉢を止め、ピンクノイズは深くても消えないようにする。
   * false は前の音。/listen/compare で聴き比べるために残している
   */
  plain?: boolean
}) {
  const plain = Boolean(opts.plain)
  const plainRef = useRef(plain)
  plainRef.current = plain
  const resting = Boolean(opts.resting)
  // 休憩中は、生き物の音や低音も集中ミックスと同じく控えめにする
  const focusMix = Boolean(opts.focusMix) || resting
  const onSeabed = Boolean(opts.onSeabed)
  // 休憩中は、画面の深さがまだ戻りきっていなくても、音は先に水面の近くまで上げる（海底で休むときは深いまま）
  const progress = resting && !onSeabed ? Math.min(opts.progress, REST_DEPTH) : opts.progress
  const diveFraction = opts.diveFraction ?? null
  // 25 分の流れ：最初の 2 分は海面の天気がはっきり、最後の 1 分でゆっくり浮かび上がる（海底へ降りる潜航では浮かばない）
  const arcIntro = focusMix && diveFraction != null ? 1 - clamp01(diveFraction / 0.08) : 0
  const arcOutro = focusMix && diveFraction != null && !onSeabed ? clamp01((diveFraction - 0.96) / 0.04) : 0
  const progressRef = useRef(progress)
  progressRef.current = progress
  const focusRef = useRef({ focusMix, diveFraction })
  focusRef.current = { focusMix, diveFraction }
  const creaturesRef = useRef(opts.creatures ?? true)
  creaturesRef.current = opts.creatures ?? true

  const knobs = useMemo(() => weatherToSound({
    windSpeed: opts.windSpeed,
    rainAmount: opts.rainAmount,
    snowAmount: opts.snowAmount ?? 0,
    clouds: opts.clouds ?? 40,
    temp: opts.temp ?? 15,
  }), [opts.windSpeed, opts.rainAmount, opts.snowAmount, opts.clouds, opts.temp])
  const knobsRef = useRef<SoundKnobs>(knobs)
  const sunAltitudeRef = useRef(opts.sunAltitude ?? 20)
  sunAltitudeRef.current = opts.sunAltitude ?? 20
  knobsRef.current = knobs

  const ctxRef = useRef<AudioContext | null>(null)
  // 入口の画面が落ち着いたころに、立体音の準備だけしておく（初めて潜る瞬間に、画面が止まらないように）
  useEffect(() => {
    const id = window.setTimeout(() => void warmSpacePanner(), 1500)
    return () => window.clearTimeout(id)
  }, [])
  const [running, setRunning] = useState(false)
  // 音の部品を作り直すたびに増える。タイマーや設定を新しい部品に付け替えるために使う
  const [graphId, setGraphId] = useState(0)
  // 次に音を作るときに立体音にするか／いま鳴っている音が立体音か
  const spatialRef = useRef(opts.spatial ?? true)
  const spatialActiveRef = useRef(false)
  const plainActiveRef = useRef(plain)
  const surfacePannersRef = useRef<SurfacePanner[]>([])
  const dropPoolRef = useRef<PannerNode[]>([])
  // ユーザーが再生を望んでいるか（画面に戻ったときに再開してよいかの判断に使う）
  const wantsPlaybackRef = useRef(false)
  // ほかのアプリに音を止められたまま、戻っていないか。failed は、押しても戻らなかった回数
  const stallRef = useRef({ stalled: false, failed: 0, lastTime: -1, misses: 0, checkAfter: 0 })
  // ロック画面のボタンから、最新の resume / suspend を呼ぶために持っておく
  const playbackControlsRef = useRef({
    resume: async () => {},
    suspend: async () => {},
  })

  const masterGainRef = useRef<GainNode | null>(null)
  // 時間を知らせる音の通り道。鳴っているあいだ海の音（duck）だけを下げられるように、海の音とは分けておく
  const cueBusRef = useRef<GainNode | null>(null)
  const duckRef = useRef<GainNode | null>(null)
  // 寝るときの、少しずつ消していく音量（いちばん外側に置く）と、消し始めと消え終わりの時刻（ミリ秒）
  const fadeGainRef = useRef<GainNode | null>(null)
  const fadeRef = useRef<{ from: number, to: number } | null>(null)
  const volumeRef = useRef(DEFAULT_MASTER_VOLUME)
  const reverbRef = useRef<ConvolverNode | null>(null)
  
  const pinkNoiseGainRef = useRef<GainNode | null>(null)
  const pinkNoiseFilterRef = useRef<BiquadFilterNode | null>(null)
  
  const descentGainRef = useRef<GainNode | null>(null)
  const descentFilterRef = useRef<BiquadFilterNode | null>(null)

  const subDroneGainRef = useRef<GainNode | null>(null)
  const breathGainRef = useRef<GainNode | null>(null)
  const breathLfoRef = useRef<OscillatorNode | null>(null)
  const swellGainRef = useRef<GainNode | null>(null)
  const surfaceCueArmedRef = useRef(true)

  // 海面の天気レイヤー（深く潜るほど遠く、こもっていく）
  const weatherBusRef = useRef<GainNode | null>(null)
  const weatherFilterRef = useRef<BiquadFilterNode | null>(null)
  const weatherDepthGainRef = useRef<GainNode | null>(null)
  const windGainRef = useRef<GainNode | null>(null)
  const windFilterRef = useRef<BiquadFilterNode | null>(null)
  const rainHissGainRef = useRef<GainNode | null>(null)
  // 海の和音。4 声それぞれに発振器を 2 組持ち、和音が変わるときは片方で新しい和音を立ち上げる
  type HarmonyVoice = { layers: { gain: GainNode, oscs: OscillatorNode[] }[], active: number, weight: number, sway: GainNode }
  const harmonyRef = useRef<{ voices: HarmonyVoice[], bus: GainNode, filter: BiquadFilterNode } | null>(null)
  // いまの海の主音（Hz）。鉢の音や浮上の合図を、和音と濁らない高さで鳴らすのに使う
  const tonicHzRef = useRef(110)
  const dropBufferRef = useRef<AudioBuffer | null>(null)

  // ピンクノイズの大きさ。水の上にいるあいだは小さくする
  const bedRef = useRef<AudioParam | null>(null)
  // 風・雨・雪の大きさ。水に入った直後だけ小さくする
  const airRef = useRef<AudioParam | null>(null)
  // この潜航で、録音から作った水の音を使っているか（まだ読み込めていないときは、前からの合成の音を使う）
  const recordedRef = useRef(false)

  // 押した瞬間に画面が止まらないように、音のもとを先に少しずつ作っておく
  useEffect(() => prepareNoise(), [])
  // 水に入るときと水面に出るときの音も、先に読み込んでおく
  useEffect(() => (plain ? loadPassageClips() : undefined), [plain])
  useEffect(() => (plain ? loadCueClip() : undefined), [plain])

  const initAudio = useCallback(() => {
    if (ctxRef.current) return
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioContextClass) return
    
    // 'playback'：音を作る余裕（バッファ）を大きく取る。
    // 立体音（HRTF のパンナーが十数個）と 6 秒の残響を、その場で計算している。
    // 初期設定（反応の速さ優先）だと、鯨や泡の音が重なった瞬間に計算が間に合わず、プチプチと途切れることがある。
    // 静かな音楽で、操作への反応が少し遅れても困らないので、余裕を優先する
    let ctx: AudioContext
    try {
      ctx = new AudioContextClass({ latencyHint: 'playback' })
    } catch {
      ctx = new AudioContextClass()
    }
    ctxRef.current = ctx
    const spatial = spatialRef.current
    spatialActiveRef.current = spatial
    plainActiveRef.current = plainRef.current

    // 🚨 スピーカー直前のリミッター。解放の瞬間に音が重なっても 1.0 を超えて割れないようにする
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 3
    limiter.ratio.value = 20
    limiter.attack.value = 0.002
    limiter.release.value = 0.2
    // コンプレッサーの自動メイクアップゲイン分を戻して、普段の音量感を変えない
    const limiterTrim = ctx.createGain()
    limiterTrim.gain.value = LIMITER_TRIM
    limiter.connect(limiterTrim)
    const fade = ctx.createGain()
    fade.gain.value = fadeLevel(fadeRef.current, Date.now())
    limiterTrim.connect(fade).connect(ctx.destination)
    fadeGainRef.current = fade

    const master = ctx.createGain()
    master.gain.value = volumeRef.current
    const cueBus = ctx.createGain()
    cueBus.gain.value = volumeRef.current
    const duck = ctx.createGain()
    const mix = ctx.createGain()
    master.connect(duck).connect(mix)
    cueBus.connect(mix)
    if (spatial) {
      // 25 分聞いても耳が疲れないよう、刺さりやすい高音を少しだけ下げる
      const soften = ctx.createBiquadFilter()
      soften.type = 'highshelf'
      soften.frequency.value = 5000
      soften.gain.value = -4
      // 高音を下げた分と、頭の外に広がった分で今までより約 1.5 dB 小さく聞こえる。聞き比べで不利にならないよう戻す
      const levelMatch = ctx.createGain()
      levelMatch.gain.value = 1.19
      mix.connect(soften).connect(levelMatch).connect(limiter)
    } else {
      mix.connect(limiter)
    }
    masterGainRef.current = master
    cueBusRef.current = cueBus
    duckRef.current = duck

    const reverb = ctx.createConvolver()
    reverb.buffer = reverbBuffer(ctx)
    reverb.connect(master)
    reverbRef.current = reverb

    // --- Ambient Pink Noise ---
    // 5 秒ループだと 25 分で約 300 回繰り返され、集中していると「同じ波」に気づいてしまう。
    // 長めのループにし、各レイヤーは再生位置を大きくずらして使う
    // 立体音では、長さの違うもう 1 本のループを重ねる。どちらも、入口を見ているあいだに作ってある
    const noiseBuffer = pinkNoiseBuffer(ctx, 'noiseA')
    const noiseBufferB = spatial ? pinkNoiseBuffer(ctx, 'noiseB') : noiseBuffer
    const loopSource = (buffer: AudioBuffer, offset: number) => {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      src.start(0, offset)
      return src
    }
    // 立体音：左右で中身の違うノイズにして、頭の中ではなく、まわり一面から聞こえるようにする
    const wideNoise = (offsets: [number, number, number, number]) => {
      const merger = ctx.createChannelMerger(2)
      loopSource(noiseBuffer, offsets[0]).connect(merger, 0, 0)
      loopSource(noiseBufferB, offsets[1]).connect(merger, 0, 0)
      loopSource(noiseBuffer, offsets[2]).connect(merger, 0, 1)
      loopSource(noiseBufferB, offsets[3]).connect(merger, 0, 1)
      const trim = ctx.createGain()
      trim.gain.value = Math.SQRT1_2 // 2 本を足した分の音量を戻す
      merger.connect(trim)
      return trim
    }
    // 2 つの位置に置いた音を足すときに、音量が上がりすぎないようにする
    const pairTrim = (dest: AudioNode) => {
      const trim = ctx.createGain()
      trim.gain.value = Math.SQRT1_2
      trim.connect(dest)
      return trim
    }
    const makeFilter = (type: BiquadFilterType, hz: number, q: number, gain = 0) => {
      const filter = ctx.createBiquadFilter()
      filter.type = type
      filter.frequency.value = hz
      filter.Q.value = q
      filter.gain.value = gain
      return filter
    }
    // 素の音のピンクノイズ：左 = mid + side、右 = mid − side
    const surroundNoise = () => {
      const two = (a: number, b: number, into: AudioNode) => {
        loopSource(noiseBuffer, a).connect(into)
        loopSource(noiseBufferB, b).connect(into)
      }
      const mid = makeFilter('lowshelf', PLAIN_MID_HZ, 0, 10 * Math.log10(2))
      const side = makeFilter('highpass', PLAIN_SIDE_HZ, PLAIN_SIDE_Q)
      two(0, 5.2, mid)
      two(11.5, 19.7, side)
      const flipped = ctx.createGain()
      flipped.gain.value = -1
      side.connect(flipped)
      const merger = ctx.createChannelMerger(2)
      mid.connect(merger, 0, 0)
      side.connect(merger, 0, 0)
      mid.connect(merger, 0, 1)
      flipped.connect(merger, 0, 1)
      const trim = ctx.createGain()
      trim.gain.value = 0.5 // 2 本のループと、mid・side を足した分の音量を戻す
      merger.connect(trim)
      return trim
    }
    let noiseSrc: AudioNode = !spatial ? loopSource(noiseBuffer, 0) : plainRef.current ? surroundNoise() : wideNoise([0, 5.2, 11.5, 19.7])
    if (plainRef.current) {
      const lowest = makeFilter('highpass', PLAIN_LOWEST_HZ, FLAT_Q)
      const level = ctx.createGain()
      level.gain.value = PLAIN_LEVEL
      noiseSrc.connect(lowest).connect(level)
      noiseSrc = level
    }

    const noiseFilter = ctx.createBiquadFilter()
    noiseFilter.type = 'lowpass'
    noiseFilter.frequency.value = 1000 
    if (plainRef.current) noiseFilter.Q.value = FLAT_Q
    pinkNoiseFilterRef.current = noiseFilter
    
    const noiseGain = ctx.createGain()
    noiseGain.gain.value = 0.35 // ベース音量
    pinkNoiseGainRef.current = noiseGain
    
    // 呼吸のLFO
    const breathLFO = ctx.createOscillator()
    breathLFO.type = 'sine'
    breathLFO.frequency.value = 0.14 
    const breathGain = ctx.createGain()
    breathGain.gain.value = 0.15
    breathGainRef.current = breathGain
    breathLFO.connect(breathGain)
    breathGain.connect(noiseGain.gain) 
    breathLFO.start()
    breathLfoRef.current = breathLFO

    // 休憩中だけ重ねる、もう一つの遅いうねり。周期の違う 2 つが重なるので、寄せ方が毎回少し変わる
    const swellLFO = ctx.createOscillator()
    swellLFO.type = 'sine'
    swellLFO.frequency.value = 0.063
    const swellGain = ctx.createGain()
    swellGain.gain.value = 0
    swellGainRef.current = swellGain
    swellLFO.connect(swellGain)
    swellGain.connect(noiseGain.gain)
    swellLFO.start()

    noiseSrc.connect(noiseFilter)
    noiseFilter.connect(noiseGain)
    const bed = ctx.createGain()
    noiseGain.connect(bed).connect(master)
    bedRef.current = bed.gain

    // --- Descent Rush ---
    const descentSrc: AudioNode = spatial ? wideNoise([11.4, 26.3, 3.3, 13.1]) : loopSource(noiseBuffer, 11.4)

    const descentFilter = ctx.createBiquadFilter()
    descentFilter.type = 'bandpass'
    descentFilter.frequency.value = 400
    descentFilter.Q.value = 0.8
    descentFilterRef.current = descentFilter

    const descentGain = ctx.createGain()
    descentGain.gain.value = 0.0 
    descentGainRef.current = descentGain

    descentSrc.connect(descentFilter)
    descentFilter.connect(descentGain)
    descentGain.connect(master)
    descentGain.connect(reverb)

    // --- Sub-bass Drone ---
    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.value = 45 
    const subGain = ctx.createGain()
    subGain.gain.value = 0.0
    subDroneGainRef.current = subGain
    
    subOsc.connect(subGain)
    subGain.connect(master)
    subOsc.start()

    // --- Surface Weather ---
    // 天気の音はすべて weatherBus に集め、雲の量と深度でこもらせてから master へ
    const weatherBus = ctx.createGain()
    weatherBus.gain.value = 1.0
    const weatherFilter = ctx.createBiquadFilter()
    weatherFilter.type = 'lowpass'
    weatherFilter.frequency.value = 4000
    weatherFilter.Q.value = 0.5
    const weatherDepthGain = ctx.createGain()
    weatherDepthGain.gain.value = 1.0
    const weatherReverbSend = ctx.createGain()
    weatherReverbSend.gain.value = 0.25
    weatherBus.connect(weatherFilter)
    const air = ctx.createGain()
    weatherFilter.connect(air).connect(weatherDepthGain)
    airRef.current = air.gain
    weatherDepthGain.connect(master)
    weatherDepthGain.connect(weatherReverbSend)
    weatherReverbSend.connect(reverb)
    weatherBusRef.current = weatherBus
    weatherFilterRef.current = weatherFilter
    weatherDepthGainRef.current = weatherDepthGain

    // 立体音：天気の音は頭の上（水面）に置く。左右と前後に散らして、上の空間に広がりを出す
    const surfaceY = surfaceHeight(progressRef.current)
    const surfacePanners: SurfacePanner[] = []
    const atSurface = (x: number, z: number) => {
      const panner = createSpacePanner(ctx, { x, y: surfaceY, z })
      surfacePanners.push({ panner, x, z })
      return panner
    }

    // 風：帯域を絞ったノイズ。強さで音量と帯域が上がり、突風で揺れる
    // 海鳴りと同じバッファなので、再生位置をずらして重なりを避ける
    const windFilter = ctx.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 400
    windFilter.Q.value = 0.6
    if (spatial) {
      const into = pairTrim(windFilter)
      loopSource(noiseBuffer, 7.9).connect(atSurface(-4, -2)).connect(into)
      loopSource(noiseBufferB, 23.4).connect(atSurface(4, 1.5)).connect(into)
    } else {
      loopSource(noiseBuffer, 7.9).connect(windFilter)
    }
    const windGain = ctx.createGain()
    windGain.gain.value = 0.0
    windFilter.connect(windGain)
    windGain.connect(weatherBus)
    windGainRef.current = windGain
    windFilterRef.current = windFilter

    // 雨：粒は別ループで鳴らし、ここでは本降りのサーッという音だけ
    const hissFilter = ctx.createBiquadFilter()
    hissFilter.type = 'highpass'
    hissFilter.frequency.value = 1800
    if (spatial) {
      const into = pairTrim(hissFilter)
      loopSource(noiseBuffer, 15.3).connect(atSurface(-2.5, 2)).connect(into)
      loopSource(noiseBufferB, 9.6).connect(atSurface(2.5, -2.5)).connect(into)
    } else {
      loopSource(noiseBuffer, 15.3).connect(hissFilter)
    }
    const hissGain = ctx.createGain()
    hissGain.gain.value = 0.0
    hissFilter.connect(hissGain)
    hissGain.connect(weatherBus)
    rainHissGainRef.current = hissGain

    // 雨粒・氷の粒の行き先。粒ごとにパンナーを作ると重いので、水面の 6 か所に置いたものを使い回す
    dropPoolRef.current = spatial
      ? Array.from({ length: 6 }, (_, i) => {
          const angle = (i / 6) * Math.PI * 2 + 0.3
          const panner = atSurface(Math.cos(angle) * 3.5, Math.sin(angle) * 3.5)
          panner.connect(weatherBus)
          return panner
        })
      : []
    surfacePannersRef.current = surfacePanners

    // 海の和音：4 声を、離れたところに置く（立体音では前後左右と少し上下）
    const harmonyFilter = ctx.createBiquadFilter()
    harmonyFilter.type = 'lowpass'
    harmonyFilter.frequency.value = 1400
    harmonyFilter.Q.value = 0.3
    const harmonyBus = ctx.createGain()
    harmonyBus.gain.value = 0
    harmonyFilter.connect(harmonyBus)
    harmonyBus.connect(master)
    const harmonySend = ctx.createGain()
    harmonySend.gain.value = 0.55
    harmonyBus.connect(harmonySend).connect(reverb)
    const voicePlaces = [{ x: -7, y: -1, z: -6 }, { x: 6, y: 1.5, z: -7 }, { x: -5, y: 3, z: 6 }, { x: 6, y: 2.5, z: 5 }]
    const voiceWeights = [1, 0.6, 0.5, 0.4]
    const voices = voicePlaces.map((place, i): HarmonyVoice => {
      const out: AudioNode = spatial
        ? createSpacePanner(ctx, place)
        : (() => { const p = ctx.createStereoPanner(); p.pan.value = [-0.55, 0.55, -0.3, 0.3][i]; return p })()
      out.connect(harmonyFilter)
      // 声ごとに違う速さで、ゆっくり息をするように揺れる
      const breath = ctx.createGain()
      breath.gain.value = 1
      breath.connect(out)
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.031 + i * 0.013
      const sway = ctx.createGain()
      sway.gain.value = 0.2
      lfo.connect(sway).connect(breath.gain)
      lfo.start()
      const layers = [0, 1].map(() => {
        const gain = ctx.createGain()
        gain.gain.value = 0
        gain.connect(breath)
        // 少しだけずらした 2 つの正弦波でゆっくりうならせ、三角波をごく薄く足して芯を出す
        const oscs = ([['sine', -3, 1], ['sine', 4, 0.7], ['triangle', 0, 0.16]] as const).map(([type, detune, level]) => {
          const osc = ctx.createOscillator()
          osc.type = type
          osc.detune.value = detune
          const g = ctx.createGain()
          g.gain.value = level
          osc.connect(g).connect(gain)
          osc.start()
          return osc
        })
        return { gain, oscs }
      })
      return { layers, active: 0, weight: voiceWeights[i], sway }
    })
    harmonyRef.current = { voices, bus: harmonyBus, filter: harmonyFilter }

    dropBufferRef.current = createDropBuffer(ctx)

    setRunning(true)
    setGraphId((id) => id + 1)
  }, [])

  // 音の部品をまるごと作り直す。iPhone で音を止めないよう、タップの処理の中から同期的に呼ぶ
  const rebuildAudio = useCallback(() => {
    const old = ctxRef.current
    if (!old) return
    ctxRef.current = null
    old.close().catch(() => { /* すでに閉じていてもよい */ })
    initAudio()
    const ctx = ctxRef.current as AudioContext | null
    if (!ctx) return
    if (wantsPlaybackRef.current) {
      if (ctx.state !== 'running') ctx.resume().catch(() => { /* 次の操作で再開できる */ })
    } else {
      setRunning(false)
      ctx.suspend().catch(() => {})
    }
  }, [initAudio])

  // 立体音と今までの音を切り替える
  const applySpatial = useCallback((on: boolean) => {
    spatialRef.current = on
    if (ctxRef.current && spatialActiveRef.current !== on) rebuildAudio()
  }, [rebuildAudio])
  // 素の音かどうかで、ピンクノイズの作り方が違う（聴き比べのページで切り替えたとき）
  useEffect(() => { if (ctxRef.current && plainActiveRef.current !== plain) rebuildAudio() }, [plain, rebuildAudio])

  // 消していく音量を、いまの時刻に合わせて音の時計に置く。画面を消して JavaScript が止まっても、音は決めたとおり消えていく
  const placeFade = useCallback(() => {
    const ctx = ctxRef.current
    const gain = fadeGainRef.current?.gain
    if (!ctx || !gain) return
    const now = ctx.currentTime
    const level = gain.value
    const fade = fadeRef.current
    gain.cancelScheduledValues(0)
    gain.setValueAtTime(level, now)
    if (!fade) {
      gain.setTargetAtTime(1, now, 1)
      return
    }
    // 電話などで音が止まっていたぶんは、2 秒で追いつく
    const left = (fade.to - Date.now()) / 1000
    if (left > 2) gain.linearRampToValueAtTime(fadeLevel(fade, Date.now() + 2000), now + 2)
    gain.linearRampToValueAtTime(0, now + Math.max(0.1, left))
  }, [])
  /** minutes 分かけて音を消していく。null でやめて、元の大きさに戻す */
  const scheduleFade = useCallback((minutes: number | null) => {
    const now = Date.now()
    fadeRef.current = minutes == null ? null : { from: now, to: now + minutes * 60_000 }
    placeFade()
  }, [placeFade])

  const resume = useCallback(async () => {
    wantsPlaybackRef.current = true
    // 消え終わったあとに鳴らすときは、元の大きさから
    if (fadeRef.current && Date.now() >= fadeRef.current.to) fadeRef.current = null
    const stall = stallRef.current
    const wasStalled = stall.stalled
    stall.stalled = false
    stall.misses = 0
    stall.lastTime = -1
    // 初めて音を作るときは、鳴り始めるまでに少しかかる
    stall.checkAfter = performance.now() + (wasStalled ? 1500 : 4000)
    // 止められたあとは、鳴っているつもりのままになっていることがあるので、一度止めてから始める
    if (wasStalled) pauseBackgroundPlayback()
    startBackgroundPlayback({
      onPlay: () => { void playbackControlsRef.current.resume() },
      onPause: () => { void playbackControlsRef.current.suspend() },
    })
    if (!ctxRef.current) initAudio()
    placeFade()
    // ロック画面からの再開では resume() が返ってこないことがあるので、状態を先に更新する
    setRunning(true)
    if (wasStalled && stall.failed++ > 0) {
      // 止めて動かし直しても戻らなかった。音の部品から作り直す
      rebuildAudio()
      return
    }
    const ctx = ctxRef.current
    if (!ctx || ctx.state === 'closed') return
    if (wasStalled) ctx.suspend().catch(() => { /* 続けて resume() を呼ぶ */ })
    if (wasStalled || ctx.state !== 'running') await ctx.resume()
  }, [initAudio, placeFade, rebuildAudio])

  const suspend = useCallback(async () => {
    wantsPlaybackRef.current = false
    pauseBackgroundPlayback()
    setRunning(false)
    if (ctxRef.current?.state === 'running') await ctxRef.current.suspend()
  }, [])

  playbackControlsRef.current = { resume, suspend }

  const start = resume

  // iPhone では画面オフや電話で音が中断され、状態が interrupted になることがある。
  // 非表示のまま resume() を呼ぶと返ってこないので、画面に戻ったときに再開する
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !wantsPlaybackRef.current) return
      restoreBackgroundPlayback()
      stallRef.current.misses = 0
      stallRef.current.lastTime = -1
      stallRef.current.checkAfter = performance.now() + 1000
      const ctx = ctxRef.current
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
        ctx.resume().catch(() => { /* 次の操作で再開できる */ })
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  // ほかのアプリ（Spotify など）が音を鳴らすと、こちらの音は止められ、戻っても再開できないことがある。
  // 音の時計が進んでいるかを見て、止まっていたら「音を再開する」を出す。
  // 何度も自動で再開しようとはしない（まだ聴いているほかのアプリの音を、勝手に止めてしまうため）
  useEffect(() => {
    const id = window.setInterval(() => {
      const stall = stallRef.current
      const ctx = ctxRef.current
      if (!ctx || !wantsPlaybackRef.current || document.visibilityState !== 'visible') return
      const before = stall.lastTime
      stall.lastTime = ctx.currentTime
      if (before < 0) return // 比べる相手がまだない
      const moved = ctx.state === 'running' && ctx.currentTime !== before
      if (moved) {
        stall.misses = 0
        stall.failed = 0
        if (stall.stalled) {
          stall.stalled = false
          restoreBackgroundPlayback()
          placeFade()
          setRunning(true)
        }
        return
      }
      if (stall.stalled || performance.now() < stall.checkAfter) return
      stall.misses += 1
      if (stall.misses < 2) return
      stall.stalled = true
      setRunning(false)
    }, 1000)
    return () => window.clearInterval(id)
  }, [placeFade])

  // 0..1。AudioContext 生成前に呼ばれても次の initAudio で反映される
  // timeConstant（秒）を長くすると、ゆっくり変わる
  const setVolume = useCallback((value: number, timeConstant = 0.05) => {
    const v = Math.max(0, Math.min(1, value))
    volumeRef.current = v
    const ctx = ctxRef.current
    if (ctx && masterGainRef.current) {
      masterGainRef.current.gain.setTargetAtTime(v, ctx.currentTime, timeConstant)
      cueBusRef.current?.gain.setTargetAtTime(v, ctx.currentTime, timeConstant)
    }
  }, [])

  // --- 深さと、休憩中の波 ---
  useEffect(() => {
    if (!ctxRef.current || !pinkNoiseFilterRef.current || !subDroneGainRef.current) return
    const ctx = ctxRef.current
    const now = ctx.currentTime

    // 海面が荒れている（風が強い）ほど、浅いところの海鳴りも明るく大きくなる
    const surfaceRough = knobs.wind * (1 - progress)
    // 浮上の 1 分前から、海鳴りが少しずつ明るくなる（光の方へ戻っていく）
    // 素の音では、深くなると少しこもるだけにする（海底でも 500 Hz まで残す）
    const seabedFreq = plain ? PLAIN_SEABED_HZ : 100
    const settling = plain && resting
    const targetFreq = settling ? PLAIN_RESTING_HZ : seabedFreq + (1 - progress) * (900 - seabedFreq) + surfaceRough * 500 + arcOutro * 700
    // 休憩に入るときは、深いところの静けさから急に明るくならないよう、ゆっくり開く
    pinkNoiseFilterRef.current.frequency.setTargetAtTime(targetFreq, now, settling ? PLAIN_RESTING_TIME : arcOutro > 0 || resting ? 4.0 : 1.0)
    pinkNoiseGainRef.current?.gain.setTargetAtTime(
      settling ? 0.35 * PLAIN_RESTING_LEVEL : 0.35 + surfaceRough * 0.2, now, settling ? PLAIN_RESTING_TIME : resting ? 4.0 : 1.0)

    // 海鳴りの満ち引き。集中ミックスでは小さくして、変化の少ない音にする。
    // 休憩中は約 11 秒と約 16 秒の波を重ねる。呼吸の合図にはせず、ただ寄せて返すだけにする
    breathLfoRef.current?.frequency.setTargetAtTime(resting ? 0.09 : 0.14, now, 4.0)
    breathGainRef.current?.gain.setTargetAtTime(plain ? 0 : resting ? 0.12 : focusMix ? 0.05 : 0.15, now, resting ? 4.0 : 2.0)
    // 寄せては返す波は水面の音。海底で休むときは鳴らさない
    swellGainRef.current?.gain.setTargetAtTime(resting && !onSeabed && !plain ? 0.09 : 0, now, 4.0)

    // 深くなっても低音は控えめ（ヘッドホンで長く聴いても疲れず、眠りに入るころに重くならないように）
    const baseSub = plain ? 0 : Math.min(0.12, progress * 0.15)
    subDroneGainRef.current.gain.setTargetAtTime(baseSub, now, resting ? 2.0 : 0.12)
  }, [progress, knobs.wind, focusMix, resting, onSeabed, arcOutro, graphId, plain])

  // --- Descent ---
  useEffect(() => {
    if (!ctxRef.current || !descentGainRef.current || !descentFilterRef.current) return
    const ctx = ctxRef.current
    const now = ctx.currentTime
    
    // 録音から作った水の音には、沈んでいく勢いも入っている
    if (!recordedRef.current && opts.descent > 0 && opts.descent < 1) {
      descentGainRef.current.gain.setTargetAtTime(0.5, now, 0.5)
      descentFilterRef.current.frequency.setTargetAtTime(800 - progress * 400, now, 0.5)
    } else {
      descentGainRef.current.gain.setTargetAtTime(0.0, now, 1.0)
    }
  }, [opts.descent, progress, graphId])

  // --- Surface Weather: 定常的なつまみ（天気と深度が変わったときだけ動かす） ---
  useEffect(() => {
    const ctx = ctxRef.current
    if (!running || !ctx || !weatherFilterRef.current || !weatherDepthGainRef.current) return
    const now = ctx.currentTime
    const { wind, rain, snow, overcast, cold } = knobs
    const depth = clamp01(progress)

    // 快晴は開けて明るく、曇天・雪はこもる。深く潜るほどさらにこもる
    const surfaceCutoff = (9000 - overcast * 6000) * (1 - snow * 0.5)
    // 浮上の 1 分前からは、こもっていた海面の音がゆっくり開いていく
    const cutoff = Math.max(220, surfaceCutoff * Math.pow(1 - depth * 0.92, 2)) * (1 + arcOutro * 2.5)
    weatherFilterRef.current.frequency.setTargetAtTime(cutoff, now, arcOutro > 0 ? 4.0 : 1.5)
    // 集中ミックス：導入（最初の 2 分）は海面の天気をはっきり、潜航中は少し引いて静けさを優先する
    const depthGain = (1 - depth * 0.55) * (focusMix ? 0.85 + arcIntro * 0.4 : 1) + arcOutro * 0.25
    weatherDepthGainRef.current.gain.setTargetAtTime(depthGain, now, 1.5)

    windFilterRef.current?.frequency.setTargetAtTime(260 + wind * 760, now, 2.0)
    rainHissGainRef.current?.gain.setTargetAtTime(Math.pow(rain, 1.5) * 0.12, now, 2.0)

    // 海の和音の明るさ：寒い海・晴れ・昼ほど澄み、曇り・夜・深いところほど柔らかくこもる。風が強いほど大きく揺れる
    const harmony = harmonyRef.current
    if (harmony) {
      const day = clamp01((sunAltitudeRef.current + 4) / 16)
      const brightness = 650 + cold * 700 + (1 - overcast) * 500 + day * 450
      harmony.filter.frequency.setTargetAtTime(brightness * (1 - depth * 0.35), now, 4.0)
      harmony.bus.gain.setTargetAtTime(plain ? 0 : (focusMix ? 0.016 : 0.024) * (0.85 + day * 0.15), now, plain ? 0.5 : 3.0)
      for (const v of harmony.voices) v.sway.gain.setTargetAtTime(0.12 + wind * 0.22, now, 3.0)
    }

    // 立体音：潜るほど水面が上へ遠ざかる（浮上の 1 分前からは、少しずつ近づいてくる）
    const surfaceY = surfaceHeight(depth * (1 - arcOutro * 0.7))
    for (const { panner, x, z } of surfacePannersRef.current) {
      placeAt(panner, { x, y: surfaceY, z }, now, arcOutro > 0 ? 4.0 : 2.0)
    }
  }, [running, knobs, progress, opts.sunAltitude, focusMix, arcIntro, arcOutro, graphId, plain])

  // --- 海の和音の流れ：90〜150 秒ごとに次の和音へ。前の和音は消え、新しい和音が立ち上がる（音程は滑らせない） ---
  const seaName = opts.seaName || 'sea'
  const harmonyEpoch = opts.harmonyEpoch
  useEffect(() => {
    const harmony = harmonyRef.current
    if (!running || !harmony) return
    const key = seaKey(seaName)
    tonicHzRef.current = midiToHz(key.tonicMidi)
    const epoch = harmonyEpoch ?? Date.now()
    const seed = `${seaName}:${epoch}`
    let shown = -1
    const apply = (fadeSec: number) => {
      const ctx = ctxRef.current
      if (!ctx) return
      const { chord, index } = chordAt(key, seed, (Date.now() - epoch) / 1000)
      if (index === shown) return
      shown = index
      emitSeaEvent({ type: 'chord', degree: chord.rootDegree })
      const now = ctx.currentTime
      chord.midis.forEach((midi, i) => {
        const v = harmony.voices[i]
        const next = 1 - v.active
        const hz = midiToHz(midi)
        for (const osc of v.layers[next].oscs) osc.frequency.setValueAtTime(hz, now)
        const incoming = v.layers[next].gain.gain
        incoming.cancelScheduledValues(now)
        incoming.setValueAtTime(incoming.value, now)
        incoming.setTargetAtTime(v.weight, now, fadeSec / 3)
        const outgoing = v.layers[v.active].gain.gain
        outgoing.cancelScheduledValues(now)
        outgoing.setValueAtTime(outgoing.value, now)
        outgoing.setTargetAtTime(0, now, fadeSec / 3)
        v.active = next
      })
    }
    apply(3)
    const id = window.setInterval(() => apply(10), 2000)
    return () => { window.clearInterval(id); emitSeaEvent({ type: 'chord', degree: -1 }) }
  }, [running, graphId, seaName, harmonyEpoch])

  // --- 浮上の合図：潜航の最後の 1 分、和音がゆっくり 1 オクターブ上へ昇っていく ---
  useEffect(() => {
    if (!focusMix || diveFraction == null || onSeabed) return
    if (diveFraction < 0.5) {
      surfaceCueArmedRef.current = true
      return
    }
    const ctx = ctxRef.current
    if (!running || !ctx || !masterGainRef.current || !reverbRef.current) return
    if (diveFraction < 0.96 || !surfaceCueArmedRef.current) return
    surfaceCueArmedRef.current = false

    const now = ctx.currentTime
    // 潜航の残り時間いっぱいを使って昇る（途中参加で残りが短くても最低 10 秒）
    const duration = Math.max(10, (1 - diveFraction) * 25 * 60)
    const root = tonicHzRef.current
    const out = ctx.createGain()
    out.gain.setValueAtTime(0, now)
    out.gain.linearRampToValueAtTime(0.03, now + Math.min(20, duration * 0.4))
    out.gain.setValueAtTime(0.03, now + duration * 0.85)
    out.gain.linearRampToValueAtTime(0, now + duration + 2)
    // 立体音：和音は水面の高さから、頭のすぐ上まで降りてくる（光の方へ戻っていく）
    if (spatialActiveRef.current) {
      const panner = createSpacePanner(ctx, { x: 0, y: surfaceHeight(progressRef.current), z: -2 })
      glide(panner, { x: 0, y: surfaceHeight(progressRef.current), z: -2 }, { x: 0, y: 2, z: -1.5 }, now, duration)
      out.connect(panner).connect(masterGainRef.current)
    } else {
      out.connect(masterGainRef.current)
    }
    const send = ctx.createGain()
    send.gain.value = 0.6
    out.connect(send).connect(reverbRef.current)

    const oscs = [1, 1.5].map((ratio) => {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(root * 2 * ratio, now)
      osc.frequency.exponentialRampToValueAtTime(root * 4 * ratio, now + duration)
      osc.connect(out)
      osc.start(now)
      osc.stop(now + duration + 2.5)
      return osc
    })
    oscs[oscs.length - 1].onended = () => { out.disconnect(); send.disconnect() }
  }, [focusMix, diveFraction, running, onSeabed])

  // --- ソナー：一定の間隔で短い音を出し、真下の海底から、行って帰る時間のあとにこだまが返る ---
  const sonarRef = useRef(opts.sonar ?? null)
  sonarRef.current = opts.sonar ?? null
  const sonarEpoch = opts.sonar?.epochMs ?? null
  const sonarInterval = opts.sonar?.intervalMs ?? null
  useEffect(() => {
    if (!running || sonarEpoch == null || sonarInterval == null) return
    let scheduled = -Infinity
    const tick = () => {
      const ctx = ctxRef.current
      const sonar = sonarRef.current
      if (!ctx || !sonar || plainRef.current || !masterGainRef.current || !reverbRef.current) return
      const now = Date.now()
      const next = lastPingAt(now, sonar.epochMs, sonar.intervalMs) + sonar.intervalMs
      // 少し先の音を、音の時計の上で正確な時刻に置いておく
      if (next - now > 400 || next <= scheduled) return
      scheduled = next
      const at = ctx.currentTime + (next - now) / 1000
      const distance = Math.max(0, sonar.seabedM - sonar.depthM)
      const root = tonicHzRef.current
      // 高すぎない音にする（主音の何オクターブか上で、700〜1,400 Hz のあいだ）
      let freq = root
      while (freq < 700) freq *= 2
      const blip = (start: number, gain: number, decay: number, from: { x: number; y: number; z: number } | null, reverb: number) => {
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, start)
        const env = ctx.createGain()
        env.gain.setValueAtTime(0, start)
        env.gain.linearRampToValueAtTime(gain, start + 0.006)
        env.gain.exponentialRampToValueAtTime(0.0001, start + decay)
        osc.connect(env)
        let out: AudioNode = env
        if (from && spatialActiveRef.current) {
          const panner = createSpacePanner(ctx, from)
          env.connect(panner)
          out = panner
        }
        out.connect(masterGainRef.current!)
        const send = ctx.createGain()
        send.gain.value = reverb
        out.connect(send).connect(reverbRef.current!)
        osc.start(start)
        osc.stop(start + decay + 0.1)
        osc.onended = () => { env.disconnect(); send.disconnect(); out.disconnect() }
      }
      // 自分の音（すぐそば）
      blip(at, 0.03, 0.9, null, 0.35)
      // こだま：遠いほど小さく、下から返ってくる（7 km より遠い海底はない）
      const near = 1 - Math.min(distance, 7000) / 7000
      blip(at + echoDelaySeconds(distance), 0.03 * (0.2 + 0.5 * near), 1.6, { x: 0, y: -3, z: -0.5 }, 0.7)
    }
    tick()
    const id = window.setInterval(tick, 150)
    return () => window.clearInterval(id)
  }, [running, sonarEpoch, sonarInterval])

  // --- Surface Weather: 突風（強い風ほど頻繁に、大きく揺れる） ---
  useEffect(() => {
    if (!running || !ctxRef.current || !windGainRef.current) return
    const ctx = ctxRef.current
    const windGain = windGainRef.current
    let timeoutId: number

    const gust = () => {
      const { wind } = knobsRef.current
      const base = 0.04 + wind * 0.5
      // 強い風ほど揺れ幅も大きくする（凪はほぼ一定、嵐は大きくうねる）
      const swing = 0.3 + wind * 0.9
      const target = base * (1 - swing / 2 + Math.random() * swing)
      windGain.gain.setTargetAtTime(target, ctx.currentTime, 0.6 + Math.random() * 1.6)
      timeoutId = window.setTimeout(gust, (4500 - wind * 3000) * (0.6 + Math.random() * 0.8))
    }
    gust()

    return () => clearTimeout(timeoutId)
  }, [running, graphId])

  // --- Surface Weather: 雨粒と氷の粒 ---
  useEffect(() => {
    if (!running || !ctxRef.current || !weatherBusRef.current || !dropBufferRef.current) return
    const ctx = ctxRef.current
    const bus = weatherBusRef.current
    const dropBuffer = dropBufferRef.current
    const pool = dropPoolRef.current
    const TICK_MS = 60
    // 氷の粒は 1 粒ずつ離れて鳴るので、雨粒のように鋭いと雑音に聞こえる。6ms かけて丸く立ち上げる
    const grainBuffer = createDropBuffer(ctx, 0.05, 0.006)

    const spawn = (opts: { freqMin: number, freqMax: number, gain: number, rate: [number, number], buffer?: AudioBuffer }) => {
      const src = ctx.createBufferSource()
      src.buffer = opts.buffer ?? dropBuffer
      src.playbackRate.value = opts.rate[0] + Math.random() * (opts.rate[1] - opts.rate[0])
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = opts.freqMin + Math.random() * (opts.freqMax - opts.freqMin)
      filter.Q.value = 1.2
      const gain = ctx.createGain()
      gain.gain.value = opts.gain * (0.4 + Math.random() * 0.6)
      src.connect(filter).connect(gain)
      if (pool.length > 0) {
        // 立体音：頭の上の水面のどこかに落ちる
        gain.connect(pool[Math.floor(Math.random() * pool.length)])
      } else {
        const panner = ctx.createStereoPanner()
        panner.pan.value = Math.random() * 2 - 1
        gain.connect(panner).connect(bus)
      }
      src.start()
      src.onended = () => gain.disconnect()
    }

    // 立体音では、刺さりやすい高い粒を少し低くする（25 分聞いても疲れないように）
    const highCap = pool.length > 0 ? 0.8 : 1

    // 1 tick あたりの期待個数からポアソン的に粒の数を決める
    const countFor = (perSecond: number) => {
      const expected = perSecond * (TICK_MS / 1000)
      return Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0)
    }

    const interval = window.setInterval(() => {
      const { rain, snow } = knobsRef.current
      const drops = countFor(rain * 40)
      for (let i = 0; i < drops; i++) {
        spawn({ freqMin: 1500, freqMax: 5200 * highCap, gain: 0.03 + rain * 0.03, rate: [0.7, 1.6] })
      }
      // 雪の夜は静か。ときどき高く小さな氷の粒が鳴るだけ
      const flakes = countFor(snow * 0.8)
      for (let i = 0; i < flakes; i++) {
        spawn({ freqMin: 3200 * highCap, freqMax: 5600 * highCap, gain: 0.016, rate: [0.9, 1.3], buffer: grainBuffer })
      }
    }, TICK_MS)

    return () => clearInterval(interval)
  }, [running, graphId])

  // --- Ecosystem (Whales and Bubbles) ---
  // 以前は深度（毎秒更新）を依存にしていたため、1 秒ごとにタイマーが作り直されて
  // 「3〜10 秒に 1 回」のはずの音がほぼ毎秒鳴っていた。深度は ref で読み、タイマーは running の間だけ回す
  useEffect(() => {
    if (!running || !ctxRef.current || !masterGainRef.current || !reverbRef.current) return
    const ctx = ctxRef.current

    let timeoutId: number

    // 集中ミックスでは 30〜90 秒に 1 回、小さく遠くで鳴らす
    const nextDelay = () => focusRef.current.focusMix ? 30000 + Math.random() * 60000 : 3000 + Math.random() * 7000

    // 立体音：鯨は下の遠いところで鳴く。近くの音ではないので、直接の音は小さく、響きを多めにする
    const whaleFarBelow = (level: number) => {
      const now = ctx.currentTime
      const angle = Math.random() * Math.PI * 2
      const panner = createSpacePanner(ctx, { x: Math.cos(angle) * 18, y: -6 - Math.random() * 8, z: Math.sin(angle) * 18 })
      // 映像：鳴いた方角の下の遠くが、かすかに明るむ（前は -z）
      emitSeaEvent({ type: 'whale', x: Math.cos(angle), front: (1 - Math.sin(angle)) / 2, level })
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      const startFreq = 120 + Math.random() * 100
      osc.frequency.setValueAtTime(startFreq, now)
      osc.frequency.exponentialRampToValueAtTime(startFreq * 0.5, now + 3.0)
      // ゆっくり立ち上げて、急に鳴り出さないようにする
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime((0.1 + Math.random() * 0.1) * level, now + 1.4)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 4.0)
      const direct = ctx.createGain()
      direct.gain.value = 0.7
      osc.connect(gain).connect(panner)
      panner.connect(direct).connect(masterGainRef.current!)
      panner.connect(reverbRef.current!)
      osc.start(now)
      osc.stop(now + 4.5)
      osc.onended = () => { gain.disconnect(); panner.disconnect(); direct.disconnect() }
    }

    // 泡の 1 粒。以前は 0.01 秒で立ち上がり 0.06 秒で消える高めの音で、イヤホンでは「プチッ」という雑音に聞こえた。
    // 低く、ゆっくり立ち上がって尾を引く「コポ…」にする。音が長くなる分、全体の大きさが前より大きくならないよう、山は低くしている
    const bubble = (t: number, freq: number, peak: number, dest: AudioNode) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, t)
      osc.frequency.exponentialRampToValueAtTime(freq * 1.3, t + 0.16)
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(peak, t + 0.035)
      gain.gain.setTargetAtTime(0, t + 0.035, 0.07)
      osc.connect(gain).connect(dest)
      osc.start(t)
      osc.stop(t + 0.6)
      osc.addEventListener('ended', () => gain.disconnect())
      return osc
    }

    // 立体音：小さな泡が、足元から耳の横を通って上へ昇っていく
    const bubblesRising = (count: number, level: number) => {
      const now = ctx.currentTime
      const step = 0.26 + Math.random() * 0.14
      const side = Math.random() < 0.5 ? -1 : 1
      const from = { x: side * (0.6 + Math.random() * 0.8), y: -1.5, z: -0.5 + Math.random() }
      const to = { x: from.x * 0.8, y: 2.5, z: from.z }
      const panner = createSpacePanner(ctx, from)
      glide(panner, from, to, now, step * count + 0.6)
      // 映像：音が聞こえる側を、同じ間隔で泡が昇っていく
      emitSeaEvent({ type: 'bubbles', side, count, step })
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = focusRef.current.focusMix ? 380 : 520
      filter.Q.value = 0.5
      panner.connect(filter).connect(masterGainRef.current!)
      const reverbSend = ctx.createGain()
      reverbSend.gain.value = 0.45
      filter.connect(reverbSend).connect(reverbRef.current!)

      let last: OscillatorNode | null = null
      for (let i = 0; i < count; i++) {
        const t = now + i * step + Math.random() * 0.06
        // 昇るほど泡は小さく、音は少し高くなる
        const startFreq = (150 + Math.random() * 90) * (1 + i * 0.06)
        last = bubble(t, startFreq, 0.05 * level * (1 - i * 0.12), panner)
      }
      if (last) last.onended = () => { panner.disconnect(); filter.disconnect(); reverbSend.disconnect() }
    }

    const scheduleEcosystem = () => {
      const { focusMix: isFocus, diveFraction: fraction } = focusRef.current
      const isDeep = progressRef.current > 0.4
      // 導入の最初と、浮上前の最後は生き物の音を鳴らさない
      const quiet = isFocus && fraction != null && (fraction < 0.04 || fraction > 0.94)
      const level = isFocus ? 0.45 : 1
      const chance = isFocus ? 1 : (isDeep ? 0.4 : 0.7)

      if (quiet || plainRef.current || !creaturesRef.current || Math.random() >= chance) {
        timeoutId = window.setTimeout(scheduleEcosystem, nextDelay())
        return
      }

      if (spatialActiveRef.current) {
        if (isDeep) whaleFarBelow(level)
        else bubblesRising(isFocus ? 2 : 3 + Math.floor(Math.random() * 3), level)
      } else if (isDeep) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const panner = ctx.createStereoPanner()

        osc.type = 'sine'
        const startFreq = 120 + Math.random() * 100
        osc.frequency.setValueAtTime(startFreq, ctx.currentTime)
        osc.frequency.exponentialRampToValueAtTime(startFreq * 0.5, ctx.currentTime + 3.0) 
        
        panner.pan.value = Math.random() * 2 - 1 
        emitSeaEvent({ type: 'whale', x: panner.pan.value, front: 1, level })
        
        gain.gain.setValueAtTime(0, ctx.currentTime)
        gain.gain.linearRampToValueAtTime((0.1 + Math.random() * 0.1) * level, ctx.currentTime + 1.0)
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 4.0)

        osc.connect(gain).connect(panner).connect(reverbRef.current!)
        panner.connect(masterGainRef.current!)

        osc.start()
        osc.stop(ctx.currentTime + 4.5)
      } else {
        const panner = ctx.createStereoPanner()
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = isFocus ? 380 : 520
        filter.Q.value = 0.5
        panner.pan.value = Math.random() * 2 - 1
        filter.connect(panner).connect(masterGainRef.current!)
        const reverbSend = ctx.createGain()
        reverbSend.gain.value = 0.45
        panner.connect(reverbSend).connect(reverbRef.current!)
        bubble(ctx.currentTime, 150 + Math.random() * 90, 0.06 * level, filter)
        emitSeaEvent({ type: 'bubbles', side: panner.pan.value, count: 1, step: 0 })
      }
      
      timeoutId = window.setTimeout(scheduleEcosystem, nextDelay())
    }

    timeoutId = window.setTimeout(scheduleEcosystem, nextDelay())

    return () => clearTimeout(timeoutId)
  }, [running, graphId])

  // --- Interactions ---

  // 水面を通り抜けるときの音に渡すもの。録音から作った音を使えないときは null
  const passageParts = useCallback((): PassageParts | null => {
    const ctx = ctxRef.current, dest = masterGainRef.current, bed = bedRef.current, air = airRef.current
    if (!plainRef.current || !passageReady() || !ctx || !dest || !bed || !air) return null
    return { ctx, dest, bed, air, spatial: spatialActiveRef.current, wind: knobsRef.current.wind }
  }, [])

  // 浮上の音：こもった水の音がざっと明るく開き、顔のまわりから水がしたたって、澄んだ鉢の音が長く残る
  const triggerSurfacing = useCallback(() => {
    const ctx = ctxRef.current
    const master = masterGainRef.current
    const reverb = reverbRef.current
    if (!ctx || !master || !reverb) return
    const now = ctx.currentTime
    // 海の和音の主音に合わせる（ずっと鳴っている和音と濁らないように）
    const root = tonicHzRef.current

    // 素の音では、水の音だけ。こもった音が、水面を抜けるところ（0.9 秒後）でいちばん開く
    if (plainRef.current) {
      waterSwash(ctx, master, now, { from: 300, to: 3200, peak: 0.09, rise: 0.9, length: 2.4 })
      return
    }
    waterSwash(ctx, master, now, { from: 300, to: 3200, peak: 0.09, rise: 0.35, length: 1.8 })

    const dropBuffer = dropBufferRef.current
    if (dropBuffer) {
      for (let i = 0; i < 7; i++) {
        const t = now + 0.3 + Math.random() * 1.6
        const src = ctx.createBufferSource()
        src.buffer = dropBuffer
        src.playbackRate.value = 0.8 + Math.random() * 0.6
        const filter = ctx.createBiquadFilter()
        filter.type = 'bandpass'
        filter.frequency.value = 1200 + Math.random() * 2000
        filter.Q.value = 2
        const gain = ctx.createGain()
        gain.gain.value = 0.025 + Math.random() * 0.02
        const panner: AudioNode = spatialActiveRef.current
          ? createSpacePanner(ctx, { x: (Math.random() * 2 - 1) * 0.8, y: 0.3 + Math.random() * 0.7, z: (Math.random() * 2 - 1) * 0.6 })
          : (() => { const p = ctx.createStereoPanner(); p.pan.value = Math.random() * 1.6 - 0.8; return p })()
        src.connect(filter).connect(gain).connect(panner).connect(master)
        src.start(t)
        src.onended = () => { gain.disconnect(); panner.disconnect() }
      }
    }

    // 少し遅れて、前の少し上（水面の上の空）で鉢が鳴る
    const bowlOut = ctx.createGain()
    if (spatialActiveRef.current) bowlOut.connect(createSpacePanner(ctx, { x: 0, y: 1.5, z: -2.5 })).connect(master)
    else bowlOut.connect(master)
    const send = ctx.createGain()
    send.gain.value = 0.45
    bowlOut.connect(send).connect(reverb)
    const end = ringBowl(ctx, bowlOut, now + 0.6, root * 3, [
      [1, 0.06, 7.0],
      [2.76, 0.022, 4.0],
      [5.4, 0.009, 2.2],
      [8.93, 0.004, 1.2],
    ])
    window.setTimeout(() => { bowlOut.disconnect(); send.disconnect() }, (end - now + 1) * 1000)
  }, [])

  // 決めた時刻に、クジラの音を 3 回鳴らす（CUE_STRIKES）。録音を読み込めていないときと、前の音のときは、鉢の音にする。
  // スマホの画面を消すと JavaScript は止まることがあるが、音の時計は進むので、決めた時点で先の時刻に置いておく
  const cueAtRef = useRef<number | null>(null)
  const cueRef = useRef<{ ctx: AudioContext, at: number, clip: AudioBuffer | null, stop: () => void } | null>(null)
  // いま鳴っている（鳴り終えたものも含む）知らせの音を、途中で引かせる
  const hushCueRef = useRef<(() => void) | null>(null)
  const placeCue = useCallback(() => {
    const placed = cueRef.current
    const ctx = ctxRef.current
    // 鳴り始めたら終わり（あとは自然に消える）
    if (placed && placed.ctx === ctx && ctx.currentTime >= placed.at) {
      hushCueRef.current = placed.stop
      cueRef.current = null
      cueAtRef.current = null
      return
    }
    const target = cueAtRef.current
    const at = ctx && target != null ? ctx.currentTime + Math.max(0.1, (target - Date.now()) / 1000) : null
    const clip = plainRef.current ? cueClip() : null
    // 電話などで音の時計が止まっていたぶんだけ、ずれる。ずれたときと、録音があとから読み込めたときは、置き直す
    if (placed && at != null && placed.ctx === ctx && placed.clip === clip && Math.abs(placed.at - at) < 0.5) return
    placed?.stop()
    cueRef.current = null
    const master = masterGainRef.current
    const reverb = reverbRef.current
    const cueBus = cueBusRef.current
    const duck = duckRef.current
    if (!ctx || at == null || ctx.state !== 'running' || !cueBus || !duck || !reverb) return
    const out = ctx.createGain()
    const send = ctx.createGain()
    // 1 回だと、集中している人は気づきにくい。驚かないよう小さめから始めて、少しずつ大きくする
    if (clip) {
      // 広がりと響きは、録音のほうに入っている
      out.connect(cueBus)
      CUE_STRIKES.forEach(({ after, level }) => strikeWhale(ctx, out, clip, at + after, CUE_WHALE * level))
    } else {
      if (spatialActiveRef.current) out.connect(createSpacePanner(ctx, { x: 0, y: 1, z: -2.5 })).connect(cueBus)
      else out.connect(cueBus)
      send.gain.value = 0.6
      out.connect(send).connect(reverb)
      // 低すぎるとスマホのスピーカーでは聞こえないので、主音の 3 倍の高さにする
      CUE_STRIKES.forEach(({ after, level }) => ringBowl(ctx, out, at + after, tonicHzRef.current * 3, [
        [1, 0.13 * level, 9.0],
        [2.76, 0.05 * level, 5.0],
        [5.4, 0.01 * level, 2.2],
      ]))
    }
    // 鳴っているあいだだけ、海の音を下げる。画面を消していても動くよう、これも音の時計で先に置いておく
    const last = at + CUE_STRIKES[CUE_STRIKES.length - 1].after
    const duckFrom = Math.max(ctx.currentTime, at - 1.5)
    duck.gain.cancelScheduledValues(0)
    duck.gain.setValueAtTime(1, duckFrom)
    duck.gain.linearRampToValueAtTime(CUE_DUCK, Math.max(at, duckFrom + 0.1))
    duck.gain.setValueAtTime(CUE_DUCK, last + 4)
    duck.gain.linearRampToValueAtTime(1, last + 11)
    cueRef.current = {
      ctx,
      at,
      clip,
      stop: () => {
        const now = ctx.currentTime
        out.gain.setTargetAtTime(0, now, 0.4)
        window.setTimeout(() => { out.disconnect(); send.disconnect() }, 3000)
        const level = duck.gain.value
        duck.gain.cancelScheduledValues(0)
        duck.gain.setValueAtTime(level, now)
        duck.gain.setTargetAtTime(1, now, 0.6)
      },
    }
  }, [])
  const scheduleCue = useCallback((atMs: number | null) => {
    // まだ鳴っていない予約は取り消す。鳴っている途中なら、残りは鳴らさずに引かせる（浮上したときなど）
    hushCueRef.current?.()
    hushCueRef.current = null
    cueRef.current?.stop()
    cueRef.current = null
    cueAtRef.current = atMs
    placeCue()
  }, [placeCue])
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(placeCue, 1000)
    return () => window.clearInterval(id)
  }, [placeCue, running])

  // 潜る合図：水に入る「とぷん」。明るい水の音が頭の上で閉じ、こもった低い鉢の音が下へ沈んでいく
  const triggerSubmerge = useCallback(() => {
    const ctx = ctxRef.current
    const master = masterGainRef.current
    const reverb = reverbRef.current
    if (!ctx || !master || !reverb) return
    const now = ctx.currentTime
    const root = tonicHzRef.current

    waterSwash(ctx, master, now, { from: 2200, to: 220, peak: 0.08, rise: 0.06, length: 1.4 })
    if (plainRef.current) return

    // 水の中で聞く音なので、高いところを落としてこもらせる
    const bowlOut = ctx.createGain()
    const muffle = ctx.createBiquadFilter()
    muffle.type = 'lowpass'
    muffle.frequency.value = 900
    bowlOut.connect(muffle)
    if (spatialActiveRef.current) {
      const from = { x: 0, y: -0.5, z: -2 }
      const panner = createSpacePanner(ctx, from)
      glide(panner, from, { x: 0, y: -6, z: -3 }, now, 3.0)
      muffle.connect(panner).connect(master)
    } else {
      muffle.connect(master)
    }
    const send = ctx.createGain()
    send.gain.value = 0.6
    muffle.connect(send).connect(reverb)
    const end = ringBowl(ctx, bowlOut, now + 0.15, root * 1.5, [
      [1, 0.06, 4.5],
      [2.76, 0.018, 2.2],
      [5.4, 0.006, 1.2],
    ])
    window.setTimeout(() => { bowlOut.disconnect(); muffle.disconnect(); send.disconnect() }, (end - now + 1) * 1000)
  }, [])

  // 潜る。entryAt は水に入る時刻（performance.now と同じ時計）
  const triggerDive = useCallback((entryAt: number) => {
    const parts = passageParts()
    recordedRef.current = parts != null
    if (!parts) {
      window.setTimeout(triggerSubmerge, Math.max(0, entryAt - performance.now()))
      return
    }
    const { ctx } = parts
    const enter = diveSound(parts)
    // 音の時計は、押してから少し遅れて動き出し、はじめは進み方がそろわない。
    // ふつうの速さで進み始めるのを待ってから、水に入る時刻を決める
    const lag = () => performance.now() - ctx.currentTime * 1000
    const watch = (before: number, tries: number) => window.setTimeout(() => {
      if (ctxRef.current !== ctx) return
      const now = lag()
      if (Math.abs(now - before) > 30 && tries > 0) watch(now, tries - 1)
      else enter(audioTimeOf(ctx, entryAt))
    }, 100)
    watch(lag(), 20)
  }, [passageParts, triggerSubmerge])

  // 浮上する。outAt は水面を抜ける時刻。RISE_SOUND_LEAD 秒前に呼ぶ。
  // 録音から作った音を鳴らしたら true（水面に出たあとの波まで予約してあり、SURFACE_SECONDS で消える）
  const triggerRise = useCallback((outAt: number) => {
    const parts = passageParts()
    if (parts) riseSound(parts, audioTimeOf(parts.ctx, outAt))
    else window.setTimeout(triggerSurfacing, Math.max(0, outAt - 900 - performance.now()))
    return parts != null
  }, [passageParts, triggerSurfacing])

  const triggerSpatialResonance = useCallback((peerSeed: string, peerDepth: number, energy: number) => {
    if (!ctxRef.current || !masterGainRef.current || !reverbRef.current) return 0
    const ctx = ctxRef.current
    const hash = hashCode(peerSeed)
    
    const baseFreq = 120 + (Math.abs(hash) % 250)
    const panValue = ((Math.abs(hash * 31) % 100) / 50) - 1.0
    const depthDiff = peerDepth - progress
    let panner: AudioNode
    if (spatialActiveRef.current) {
      // 立体音：ほかの人は遠くにいる。左右は今までと同じ（画面の波紋と合わせる）、自分より深い人は下、浅い人は上から聞こえる
      const x = panValue * 10
      const z = -Math.sqrt(Math.max(0, 100 - x * x)) - 2
      panner = createSpacePanner(ctx, { x, y: -depthDiff * 14, z })
    } else {
      const stereo = ctx.createStereoPanner()
      stereo.pan.value = panValue
      panner = stereo
    }

    let cutoff = 3000
    if (depthDiff > 0) {
      cutoff = Math.max(150, 3000 - (depthDiff * 5000)) 
    } else if (depthDiff < 0) {
      cutoff = Math.min(5000, 3000 + (Math.abs(depthDiff) * 3000))
    }
    
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = cutoff
    filter.Q.value = 2.0 

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    
    osc.type = 'sine'
    osc.frequency.setValueAtTime(baseFreq, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.7, ctx.currentTime + 1.2)
    
    const maxVol = Math.max(0.1, Math.min(0.8, energy))
    gain.gain.setValueAtTime(0, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(maxVol, ctx.currentTime + 0.1)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 2.5)
    
    osc.connect(gain).connect(filter).connect(panner)
    panner.connect(masterGainRef.current)
    
    const sendToReverb = ctx.createGain()
    sendToReverb.gain.value = 0.9 
    panner.connect(sendToReverb).connect(reverbRef.current)

    osc.start()
    osc.stop(ctx.currentTime + 3.0)

    return panValue
  }, [progress])

  return {
    running,
    start,
    resume,
    suspend,
    setVolume,
    applySpatial,
    triggerDive,
    triggerRise,
    scheduleCue,
    scheduleFade,
    triggerSpatialResonance,
  }
}