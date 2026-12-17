import { AbsoluteFill, Audio, Img, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion'
import captured from './captured.json'

// Minasoko の紹介映像（縦 1080 × 1920、30 秒）。
// 映像の海は、すべて本物のアプリのコマ（capture/capture.mjs）と、本物の音（capture/audio.mjs）。
// ここで足すのは、いつ撮ったか・時間を早めたかの印と、最後のことばだけ。
// 水に入るところは縮めない。場面のあいだは切らずに、重ねて移る（音も同じだけ重ねる）

const FPS = captured.fps
const clips = captured.clips
const DIVE = captured.clickFrames.dive // A の中で「潜る」を押したコマ
const A = clips.A.frames
const B = clips.B.frames
const C = clips.C.frames
const XF = Math.round(0.8 * FPS) // 場面どうしを重ねる長さ
const RISE = Math.round(1.5 * FPS) // 海底の上に、ことばが浮かぶ長さ
const WORDS = 4.5 * FPS
const C_TAIL = 4 * FPS // 海底の音を、ことばの下で続ける長さ（録った音の残り）

const AT_WORDS = A - XF + B - XF + C - RISE
const at = {
  A: 0,
  B: A - XF,
  C: A - XF + B - XF,
  words: AT_WORDS,
  end: AT_WORDS + WORDS - XF,
}
const END = 30 * FPS - at.end
export const INTRO_FRAMES = at.end + END

const font = new FontFace('Shippori Mincho', `url(${staticFile('fonts/ShipporiMincho-Regular.ttf')})`)
const fontHandle = delayRender('font')
font.load().then((f) => { document.fonts.add(f); continueRender(fontHandle) })
const MINCHO = "'Shippori Mincho', serif"
const DARK = '#02050a'

const pad = (n: number) => String(n).padStart(4, '0')
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const

function jst(ms: number) {
  const d = new Date(ms + 9 * 3600_000)
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}（日本時間）`
}
function elapsed(ms: number) {
  const s = Math.round(ms / 1000)
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `潜り始めて ${m} 分 ${r} 秒` : `潜り始めて ${m} 分`
}

// 撮ったコマを 1 コマずつ見せる。xfadeIn：前の場面の上に、だんだん現れる。darkenOut：終わりに向けて暗くなる
function Frames({ name, count, xfadeIn = 0, darkenOut = 0 }: { name: string; count: number; xfadeIn?: number; darkenOut?: number }) {
  const f = useCurrentFrame()
  const i = Math.min(count - 1, Math.max(0, f))
  const opacity = xfadeIn ? interpolate(f, [0, xfadeIn], [0, 1], clamp) : 1
  const dark = darkenOut ? interpolate(f, [count - darkenOut, count], [0, 1], clamp) : 0
  return (
    <AbsoluteFill style={{ opacity }}>
      <Img src={staticFile(`frames/${name}/${pad(i)}.jpg`)} style={{ width: '100%', height: '100%' }} />
      <AbsoluteFill style={{ backgroundColor: DARK, opacity: dark }} />
    </AbsoluteFill>
  )
}

// いつの、どんな画面かの印。初めの 2.5 秒ほど、画面の空いた所に小さく出す
function Mark({ text, y, from = 8 }: { text: string; y: number; from?: number }) {
  const f = useCurrentFrame()
  const o = interpolate(f, [from, from + 14, from + 56, from + 72], [0, 1, 1, 0], clamp)
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'center' }}>
      <div style={{ marginTop: y, fontFamily: MINCHO, fontSize: 30, letterSpacing: '0.12em', color: 'rgba(255,255,255,0.82)', opacity: o, textShadow: '0 1px 8px rgba(0,0,0,0.8)', textAlign: 'center', lineHeight: 1.8 }}>
        {text.split('\n').map((l, k) => <div key={k}>{l}</div>)}
      </div>
    </AbsoluteFill>
  )
}

// 音の大きさ：inF で入り、outF で消える
const fade = (total: number, inF: number, outF: number) => (f: number) =>
  interpolate(f, [0, Math.max(inF, 0.001), total - outF, total], [inF ? 0 : 1, 1, 1, outF ? 0 : 1], clamp)

// 海底の上に浮かんで、海底が暗くなったあとも残ることば
function Words() {
  const f = useCurrentFrame()
  const line = (from: number) => interpolate(f, [from, from + 24], [0, 1], clamp)
  const out = interpolate(f, [WORDS - XF, WORDS], [1, 0], clamp)
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', fontFamily: MINCHO, color: '#fff', opacity: out }}>
      <div style={{ textAlign: 'center', letterSpacing: '0.16em', lineHeight: 2.2, marginTop: -120, textShadow: '0 1px 10px rgba(0,0,0,0.6)' }}>
        {/* 海底がほとんど暗くなってから浮かべる（アプリの「好きなだけ、ここに。」と重ならないように） */}
        <div style={{ fontSize: 54, opacity: line(26) }}>決めたのは、決まりだけ。</div>
        <div style={{ fontSize: 54, opacity: line(52) }}>潜る海は、月が選ぶ。</div>
        <div style={{ fontSize: 30, marginTop: 40, color: 'rgba(255,255,255,0.7)', opacity: line(78) }}>天気も、海の色も、海底も、本当のデータ。</div>
      </div>
    </AbsoluteFill>
  )
}

// SNS では下の約 2 割にボタンや文字が重なるので、出典はその上に置く
function End() {
  const f = useCurrentFrame()
  const o = interpolate(f, [0, XF], [0, 1], clamp)
  return (
    <AbsoluteFill style={{ fontFamily: MINCHO, color: '#fff', opacity: o }}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ textAlign: 'center', marginTop: -200 }}>
          <div style={{ fontSize: 56, letterSpacing: '0.9em', marginRight: '-0.9em' }}>MINASOKO</div>
          <div style={{ fontSize: 34, marginTop: 36, letterSpacing: '0.3em', color: 'rgba(255,255,255,0.8)' }}>みなそこ</div>
          <div style={{ fontSize: 30, marginTop: 90, letterSpacing: '0.08em', color: 'rgba(255,255,255,0.75)' }}>minasoko.vercel.app</div>
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 420 }}>
        <div style={{ width: 860, textAlign: 'center', fontSize: 22, lineHeight: 1.8, color: 'rgba(255,255,255,0.55)' }}>
          <div style={{ marginBottom: 18 }}>本物のアプリの画面と音。潜航の途中は、時間を早めて見せています。</div>
          <div style={{ fontFamily: 'Georgia, serif' }}>
            Weather data © OpenWeather (ODbL) · Seabed: GEBCO 2026 Grid · High seas: Marine Regions (CC BY 4.0) · Ocean colour: ESA OC-CCI v6.0 · Moon: NASA SVS / LROC
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  )
}

export function Intro() {
  return (
    <AbsoluteFill style={{ backgroundColor: DARK }}>
      {/* A：みんなの入口 →「ひとりで潜る」→「潜る」→ 水に入る（縮めない） */}
      <Sequence from={at.A} durationInFrames={A}>
        <Frames name="A" count={A} />
        <Mark text={jst(clips.A.startClock)} y={720} />
      </Sequence>
      <Sequence from={at.A + DIVE} durationInFrames={A - DIVE}>
        <Audio src={staticFile('audio/A.wav')} volume={fade(A - DIVE, 4, XF)} />
      </Sequence>

      {/* B：潜り始めて 4 分。A の上に重ねて現れる */}
      <Sequence from={at.B} durationInFrames={B}>
        <Frames name="B" count={B} xfadeIn={XF} />
        <Mark text={`${elapsed(clips.B.startClock - captured.diveStartClock)}\n時間を早めて見せています`} y={1060} from={XF} />
        <Audio src={staticFile('audio/B.wav')} volume={fade(B, XF, XF)} />
      </Sequence>

      {/* C：海底に着く。B の上に重ねて現れ、終わりに向けて暗くなる */}
      <Sequence from={at.C} durationInFrames={C}>
        <Frames name="C" count={C} xfadeIn={XF} darkenOut={RISE} />
        <Mark text={`${elapsed(clips.C.startClock - captured.diveStartClock)}\n時間を早めて見せています`} y={1060} from={XF} />
      </Sequence>
      {/* 海底の音は、ことばの下でも続き、ゆっくり消える */}
      <Sequence from={at.C} durationInFrames={C + C_TAIL}>
        <Audio src={staticFile('audio/C.wav')} volume={fade(C + C_TAIL, XF, C_TAIL + RISE)} />
      </Sequence>

      {/* ことば：暗くなっていく海底の上に浮かぶ */}
      <Sequence from={at.words} durationInFrames={WORDS}>
        <Words />
      </Sequence>
      <Sequence from={at.end} durationInFrames={END}>
        <End />
      </Sequence>
    </AbsoluteFill>
  )
}
