// 海の音のもと（ピンクノイズと残響）を、入口を見ているあいだに少しずつ作っておく。
// 「潜る」を押した瞬間にまとめて作ると、画面が 0.3 秒ほど止まるため。
// 作り方の式は、押した瞬間に作っていたときと同じ。

/** 長さの違う 2 本のループ（秒）。23 秒と 31 秒で、同じ重なりに戻るのは約 12 分後 */
export const NOISE_LOOP_SEC = 23
export const NOISE_LOOP_B_SEC = 31
const REVERB_SEC = 6, REVERB_DECAY = 3.5

// ほとんどの機器の音の細かさ（1 秒あたりの点の数）。これより粗い機器では残響だけ、細かい機器では全部を、押したときに作る
const RATE = 48000
// 1 回に作る量と、次までの間。1 回はごく短いので、入口の波の動きは止まらない。速い機器なら 4 秒ほどで作り終える
const CHUNK = 12000, PAUSE_MS = 8

type Fill = (out: Float32Array, from: number, to: number) => void
type Job = { data: Float32Array, done: number, fill: Fill }

function pinkFill(): Fill {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
  return (out, from, to) => {
    for (let i = from; i < to; i++) {
      const white = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + white * 0.0555179
      b1 = 0.99332 * b1 + white * 0.0750759
      b2 = 0.96900 * b2 + white * 0.1538520
      b3 = 0.86650 * b3 + white * 0.3104856
      b4 = 0.55000 * b4 + white * 0.5329522
      b5 = -0.7616 * b5 - white * 0.0168980
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
      b6 = white * 0.115926
    }
  }
}

function reverbFill(length: number): Fill {
  return (out, from, to) => {
    for (let i = from; i < to; i++) out[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, REVERB_DECAY)
  }
}

let jobs: { noiseA: Job, noiseB: Job, reverbL: Job, reverbR: Job } | null = null

function getJobs() {
  if (!jobs) {
    const job = (seconds: number, fill: Fill): Job => ({ data: new Float32Array(RATE * seconds), done: 0, fill })
    jobs = {
      noiseA: job(NOISE_LOOP_SEC, pinkFill()),
      noiseB: job(NOISE_LOOP_B_SEC, pinkFill()),
      reverbL: job(REVERB_SEC, reverbFill(RATE * REVERB_SEC)),
      reverbR: job(REVERB_SEC, reverbFill(RATE * REVERB_SEC)),
    }
  }
  return jobs
}

function advance(job: Job, count: number) {
  const to = Math.min(job.data.length, job.done + count)
  if (to > job.done) job.fill(job.data, job.done, to)
  job.done = to
}

/** 少しずつ作り始める。返り値を呼ぶと、途中で止まる（作った分は残る） */
export function prepareNoise(): () => void {
  let timer = 0
  const step = () => {
    const next = Object.values(getJobs()).find((j) => j.done < j.data.length)
    if (!next) return
    advance(next, CHUNK)
    timer = window.setTimeout(step, PAUSE_MS)
  }
  // 開いた直後は、海の絵の準備が先
  timer = window.setTimeout(step, 1000)
  return () => window.clearTimeout(timer)
}

/** 作っておいた分を写す。まだ途中なら、残りだけをここで作る */
function copyInto(out: Float32Array, job: Job) {
  advance(job, out.length - job.done)
  out.set(job.data.subarray(0, out.length))
}

export function pinkNoiseBuffer(ctx: AudioContext, which: 'noiseA' | 'noiseB'): AudioBuffer {
  const seconds = which === 'noiseA' ? NOISE_LOOP_SEC : NOISE_LOOP_B_SEC
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const out = buffer.getChannelData(0)
  if (ctx.sampleRate <= RATE) copyInto(out, getJobs()[which])
  else pinkFill()(out, 0, out.length)
  return buffer
}

export function reverbBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * REVERB_SEC)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (const [channel, which] of [[0, 'reverbL'], [1, 'reverbR']] as const) {
    const out = buffer.getChannelData(channel)
    if (ctx.sampleRate === RATE) copyInto(out, getJobs()[which])
    else reverbFill(length)(out, 0, length)
  }
  return buffer
}
