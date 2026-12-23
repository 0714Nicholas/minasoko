import { AbsoluteFill, Audio, Img, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion'
import captured from './captured.json'

// Minasoko の紹介映像（縦 1080 × 1920、30 秒）。
// 映像の海は、すべて本物のアプリのコマ（capture/capture.mjs）と、本物の音（capture/audio.mjs）。
// ここで足すのは、いつ撮ったか・時間を早めたかの印と、終わりの名前だけ。
// 水に入るところは縮めない。場面のあいだは切らずに、重ねて移る（音も同じだけ重ねる）

const FPS = captured.fps
const { A, B, C, D } = Object.fromEntries(Object.entries(captured.clips).map(([k, v]) => [k, v.frames])) as Record<'A' | 'B' | 'C' | 'D', number>
const DIVE = Math.round(((captured.diveStartClock - captured.clips.A.startClock) / 1000) * FPS) // A の中で「潜る」を押したコマ
const XF = Math.round(0.8 * FPS) // 場面どうしを重ねる長さ
const AFTER_BREACH = Math.round(3.1 * FPS) // 水面を抜けてから、名前が浮かび始めるまで（目の高さが戻るのを待つ）

const at = { A: 0, B: A - XF, C: A + B - 2 * XF, D: A + B + C - 3 * XF }
export const INTRO_FRAMES = at.D + D
const BREACH = at.D + Math.round(((captured.riseStartClock + captured.riseMs - captured.clips.D.startClock) / 1000) * FPS)
const END_AT = BREACH + AFTER_BREACH
// C と D の音は、海底から水面までを続けて録った 1 本から取る
const D_SOUND = Math.round(((captured.clips.D.startClock - captured.clips.C.startClock) / 1000) * FPS)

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
  return `潜り始めて${Math.floor(Math.round(ms / 1000) / 60)}分\n時間を早めて見せています`
}

// 撮ったコマを 1 コマずつ見せる。xfadeIn：前の場面の上に、だんだん現れる
function Frames({ name, count, xfadeIn = 0 }: { name: string; count: number; xfadeIn?: number }) {
  const f = useCurrentFrame()
  const i = Math.min(count - 1, Math.max(0, f))
  const opacity = xfadeIn ? interpolate(f, [0, xfadeIn], [0, 1], clamp) : 1
  return (
    <AbsoluteFill style={{ opacity }}>
      <Img src={staticFile(`frames/${captured.take}/${name}/${pad(i)}.jpg`)} style={{ width: '100%', height: '100%' }} />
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

// 終わり。撮った海がそのまま動いている上に、名前を重ねる。
// SNS では下の約 2 割にボタンや文字が重なるので、出典はその上に置く
function End() {
  const f = useCurrentFrame()
  const show = (from: number) => interpolate(f, [from, from + 26], [0, 1], clamp)
  return (
    <AbsoluteFill style={{ fontFamily: MINCHO, color: '#fff', textShadow: '0 1px 12px rgba(0,0,0,0.55)' }}>
      <AbsoluteFill style={{ backgroundColor: DARK, opacity: show(0) * 0.5 }} />
      <AbsoluteFill style={{ alignItems: 'center' }}>
        <div style={{ textAlign: 'center', marginTop: 470, opacity: show(6) }}>
          <div style={{ fontSize: 60, letterSpacing: '0.7em', marginRight: '-0.7em' }}>MINASOKO</div>
          <div style={{ fontSize: 40, marginTop: 44, letterSpacing: '0.12em' }}>本当の海に潜るアプリ</div>
          <div style={{ fontSize: 34, marginTop: 44, letterSpacing: '0.06em', color: 'rgba(255,255,255,0.85)' }}>minasoko.vercel.app</div>
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 420 }}>
        <div style={{ width: 880, textAlign: 'center', lineHeight: 1.7, color: 'rgba(255,255,255,0.78)', opacity: show(22) }}>
          <div style={{ fontSize: 28, marginBottom: 20 }}>
            <div>アプリの実際の画面と音です。</div>
            <div>潜航と浮上の途中は、時間を飛ばしています。</div>
          </div>
          <div style={{ fontFamily: 'Georgia, serif', fontSize: 21, color: 'rgba(255,255,255,0.66)' }}>
            Weather data provided by OpenWeather (ODbL) · Seabed: GEBCO 2026 Grid · High seas: Marine Regions (CC BY 4.0) · Ocean colour: ESA OC-CCI v6.0 · Moon: NASA SVS / LROC
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  )
}

const sound = (name: string) => staticFile(`audio/${captured.take}/${name}.wav`)

export function Intro() {
  return (
    <AbsoluteFill style={{ backgroundColor: DARK }}>
      {/* A：入口 →「潜る」→ 水に入る（縮めない） */}
      <Sequence from={at.A} durationInFrames={A}>
        <Frames name="A" count={A} />
        <Mark text={`${jst(captured.clips.A.startClock)}の海`} y={640} />
      </Sequence>
      <Sequence from={at.A + DIVE} durationInFrames={A - DIVE}>
        <Audio src={sound('A')} volume={fade(A - DIVE, 4, XF)} />
      </Sequence>

      {/* B：潜り始めて 4 分 */}
      <Sequence from={at.B} durationInFrames={B}>
        <Frames name="B" count={B} xfadeIn={XF} />
        <Mark text={elapsed(captured.clips.B.startClock - captured.diveStartClock)} y={330} from={XF} />
        <Audio src={sound('B')} volume={fade(B, XF, XF)} />
      </Sequence>

      {/* C：海底に着き、「浮上する」を押す */}
      <Sequence from={at.C} durationInFrames={C}>
        <Frames name="C" count={C} xfadeIn={XF} />
        <Mark text={elapsed(captured.clips.C.startClock - captured.diveStartClock)} y={330} from={XF} />
        <Audio src={sound('CD')} volume={fade(C, XF, XF)} />
      </Sequence>

      {/* D：水面を抜けて、潜ったのと同じ海に戻る。その海の上に名前を重ねる */}
      <Sequence from={at.D} durationInFrames={D}>
        <Frames name="D" count={D} xfadeIn={XF} />
        <Audio src={sound('CD')} startFrom={D_SOUND} volume={fade(D, XF, XF)} />
      </Sequence>
      <Sequence from={END_AT} durationInFrames={INTRO_FRAMES - END_AT}>
        <End />
      </Sequence>
    </AbsoluteFill>
  )
}
