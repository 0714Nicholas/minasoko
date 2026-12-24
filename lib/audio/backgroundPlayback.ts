import { SITE_NAME } from '@/lib/site'

// iPhone のブラウザは、画面を消すと Web Audio の音を止めてしまう。
// 音楽アプリと同じ扱いにしてもらうため、次の 3 つをそろえる。
//   1. audioSession を playback にする（消音スイッチがオンでも鳴る）
//   2. 無音の <audio> をループ再生して、再生中のページとして保つ
//   3. Media Session でロック画面の表示と再生・一時停止に対応する

type PlaybackHandlers = {
  onPlay: () => void
  onPause: () => void
}

let keepAlive: HTMLAudioElement | null = null

// 無音の長さ。1 秒を繰り返すと、毎秒はじめに戻るので、iPhone のロック画面の時間が進まない。
// 潜っているあいだに終わりが来ない長さにする
const SILENCE_SECONDS = 6 * 60 * 60

// 無音の WAV（8kHz・8bit・モノラル）。1 分の無音を 1 つだけ作って並べるので、6 時間ぶんのメモリは使わない
function createSilentWavUrl(): string {
  const sampleRate = 8000
  const dataSize = sampleRate * SILENCE_SECONDS
  const header = new DataView(new ArrayBuffer(44))
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i))
  }

  writeText(0, 'RIFF')
  header.setUint32(4, 36 + dataSize, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true) // PCM
  header.setUint16(22, 1, true) // モノラル
  header.setUint32(24, sampleRate, true)
  header.setUint32(28, sampleRate, true)
  header.setUint16(32, 1, true)
  header.setUint16(34, 8, true)
  writeText(36, 'data')
  header.setUint32(40, dataSize, true)

  // 8bit の WAV では、0 ではなく 128 が無音
  const minute = new Blob([new Uint8Array(sampleRate * 60).fill(128)])
  const minutes = Array<Blob>(SILENCE_SECONDS / 60).fill(minute)
  return URL.createObjectURL(new Blob([header.buffer, ...minutes], { type: 'audio/wav' }))
}

function getKeepAlive(): HTMLAudioElement {
  if (!keepAlive) {
    keepAlive = new Audio(createSilentWavUrl())
    keepAlive.loop = true
    keepAlive.hidden = true
    keepAlive.dataset.role = 'background-keep-alive'
    document.body.appendChild(keepAlive)
  }
  return keepAlive
}

// iPhone では、ボタンを押した処理の中で（await より前に）呼ぶ必要がある
export function startBackgroundPlayback(handlers: PlaybackHandlers) {
  const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  if (audioSession) {
    try { audioSession.type = 'playback' } catch { /* 対応していないブラウザでは何もしない */ }
  }

  getKeepAlive().play().catch(() => { /* 再生できなくても画面が表示中なら音は鳴る */ })

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'playing'
    navigator.mediaSession.setActionHandler('play', handlers.onPlay)
    navigator.mediaSession.setActionHandler('pause', handlers.onPause)
    // 曲を送る・早送りする操作は無い。押せない、と伝えておく
    for (const action of ['previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto'] as MediaSessionAction[]) {
      try { navigator.mediaSession.setActionHandler(action, null) } catch { /* 対応していない操作は飛ばす */ }
    }
  }
}

export function pauseBackgroundPlayback() {
  keepAlive?.pause()
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
}

// 電話などで止まったあと、画面に戻ったときに再生を戻す
export function restoreBackgroundPlayback() {
  if (keepAlive?.paused) keepAlive.play().catch(() => { /* 次の操作で再開できる */ })
}

// ロック画面の表示。title は「小笠原諸島からずっと西の海（いまは穏やかです）」、album は「潜航」か「海底」
export function setNowPlaying(info: { title: string, album?: string }) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
  // iPhone では、画像のアドレスを省略せずに書かないと読み込まれないことがある
  const artwork = (src: string, sizes: string) => ({ src: new URL(src, window.location.origin).href, sizes, type: 'image/png' })
  navigator.mediaSession.metadata = new MediaMetadata({
    title: info.title,
    artist: SITE_NAME,
    album: info.album ?? '',
    artwork: [artwork('/icon-192x192.png', '192x192'), artwork('/icon-512x512.png', '512x512')],
  })
}

// 潜り直したとき、ロック画面の時間を 0 から数え直す
export function restartLockScreenClock() {
  if (keepAlive) keepAlive.currentTime = 0
}

// ロック画面の再生バー。時間を決めた人には、知らせるまでの進み具合を出す。
// 決めていないときは何も伝えない。裏で流している無音の時間、つまり潜ってからの時間がそのまま出る。
// （長さに Infinity を伝えても、iPhone の表示は前の長さのまま変わらない）
// 再生中は端末が自分で進めるので、時間を決めたとき・やめたとき・音が止まったり再開したりしたときに伝えればよい
export function setLockScreenTime(time: { startedAt: number, endsAt: number } | null) {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return
  try {
    if (!time) {
      navigator.mediaSession.setPositionState()
      return
    }
    const duration = (time.endsAt - time.startedAt) / 1000
    const position = Math.min(duration, Math.max(0, (Date.now() - time.startedAt) / 1000))
    navigator.mediaSession.setPositionState({ duration, position, playbackRate: 1 })
  } catch { /* 古いブラウザでは何もしない */ }
}
