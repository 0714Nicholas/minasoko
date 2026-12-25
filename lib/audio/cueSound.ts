// 決めた時間を知らせる音。マッコウクジラの録音（NOAA）から 1 打を取り出し、低くゆっくりにして、遠くの響きを足したもの。
// 作り方は scripts/make-cue-sound.py、出典は docs/credits.md。

// 端末は /audio/ のファイルを取っておき、次からは取りに行かない（public/sw.js）。音を替えるときは、フォルダの番号を上げる
const FILE = '/audio/cue-1/whale.mp3'

let clip: AudioBuffer | null = null
let loading = false

/** 入口の画面が出てから、音を読み込んでおく（約 100 KB） */
export function loadCueClip(): () => void {
  if (loading || typeof OfflineAudioContext === 'undefined') return () => {}
  const id = window.setTimeout(() => {
    loading = true
    const decoder = new OfflineAudioContext(2, 1, 48000)
    void fetch(FILE, { priority: 'low' }).then(async (response) => {
      if (!response.ok) throw new Error(`${FILE}: ${response.status}`)
      clip = await decoder.decodeAudioData(await response.arrayBuffer())
    }).catch(() => { loading = false /* 読めなければ、前からの鉢の音で知らせる */ })
  }, 1500)
  return () => window.clearTimeout(id)
}

export function cueClip(): AudioBuffer | null {
  return clip
}

/** 1 打を、音の時計の at に鳴らす */
export function strikeWhale(ctx: AudioContext, dest: AudioNode, buffer: AudioBuffer, at: number, level: number) {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const gain = ctx.createGain()
  gain.gain.value = level
  source.connect(gain).connect(dest)
  source.start(at)
  source.addEventListener('ended', () => gain.disconnect())
}
