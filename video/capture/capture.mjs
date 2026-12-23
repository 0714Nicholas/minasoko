// 本物のアプリ（ローカルの本番ビルド。Supabase には書き込まない）で潜り、30 コマ/秒でコマを撮る。
// 時計は仮の時計（timeShim.js）で 1 コマずつ進める。場面は scenes.mjs
// 使い方：npm run capture -- 名前（先に http://localhost:3001 で本番ビルドを動かしておく）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { OFFSHORE } from '../../lib/scene/offshoreData.ts'
import { riseLengthMs } from '../../lib/schedule/rising.ts'
import { diveLengthMs } from '../../lib/schedule/sinking.ts'
import { CHROME, CHROME_ARGS, FPS, PROFILE, SCENES, SETTLE_MS, URL } from './scenes.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
// 撮った回の名前。コマと音を、回ごとに分けて置く
const take = process.argv[2]
if (!take) throw new Error('撮る回の名前を付ける（例：npm run capture -- faroe）')
const framesDir = path.join(root, 'public', 'frames', take)
const STEP = 1000 / FPS
// 縦 1080 × 1920。スマホの幅（405 px）で並べ、2.667 倍で撮る
const VIEW = { width: 405, height: 720, deviceScaleFactor: 1080 / 405, isMobile: true, hasTouch: true }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const meta = { take, fps: FPS, width: 1080, height: 1920, capturedAt: new Date().toISOString(), clips: {} }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: PROFILE,
  args: [...CHROME_ARGS, '--mute-audio'],
  defaultViewport: VIEW,
})
const page = await browser.newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('[page error]', m.text().slice(0, 200)) })
page.on('pageerror', (e) => console.log('[page exception]', String(e).slice(0, 200)))
await page.evaluateOnNewDocument(fs.readFileSync(path.join(here, 'timeShim.js'), 'utf8'))
// どの海かは、アプリが天気を取りに行った点で分かる
let seaPoint = null
page.on('response', async (r) => {
  if (!r.url().includes('/api/weather')) return
  const q = new globalThis.URL(r.url()).searchParams
  seaPoint = { lat: Number(q.get('lat')), lon: Number(q.get('lon')) }
  meta.weather = await r.json().catch(() => null)
})
function seabedDepthAt({ lat, lon }) {
  for (const { points, depths } of Object.values(OFFSHORE)) {
    for (let i = 0; i < points.length; i += 2) if (Math.abs(points[i] - lat) < 1e-3 && Math.abs(points[i + 1] - lon) < 1e-3) return depths[i / 2]
  }
  throw new Error(`海底の深さが見つからない（${lat}, ${lon}）`)
}
await page.goto(URL, { waitUntil: 'domcontentloaded' })

const advance = (ms) => page.evaluate((v) => window.__advance(v), ms)
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.innerText ?? '', sel)

// 撮らずに時間を進める。real が true なら、本物の時間も同じだけ待つ（天気や画像が届くのを待つ）
async function warm(ms, { real = false, until } = {}) {
  for (let t = 0; t < ms; t += STEP) {
    await advance(STEP)
    if (real) await sleep(STEP)
    if (until && Math.round(t / STEP) % 15 === 0 && (await until())) return true
  }
  return false
}

async function clickByText(word) {
  const ok = await page.evaluate((w) => {
    const el = [...document.querySelectorAll('span, button')].find((e) => e.textContent?.trim() === w)
    const button = el?.closest('button')
    if (!button) return false
    button.click()
    return true
  }, word)
  if (!ok) throw new Error(`「${word}」が見つからない`)
}


async function shoot(name, seconds, { at } = {}) {
  const dir = path.join(framesDir, name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const count = Math.round(seconds * FPS)
  const info = await page.evaluate(() => ({ clock: Date.now(), title: document.title, caption: document.querySelector('.nightly')?.innerText ?? '' }))
  for (let i = 0; i < count; i++) {
    if (at && at[i]) await at[i]()
    await advance(STEP)
    await page.screenshot({ path: path.join(dir, `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 90 })
    if (i % 30 === 0) process.stdout.write(`${name} ${i}/${count}\r`)
  }
  const end = await page.evaluate(() => ({ clock: Date.now(), title: document.title }))
  meta.clips[name] = { frames: count, startClock: info.clock, endClock: end.clock, startTitle: info.title, endTitle: end.title, caption: info.caption }
  console.log(`${name} ${count} frames  ${info.title} → ${end.title}`)
}

// 入口：天気と月の画像が届くまで、本物の時間で待つ
const landed = await warm(30000, { real: true, until: async () => (await text('.nightly')).includes('いま') })
if (!landed) throw new Error('入口の天気が届かない')
await warm(3000, { real: true })
console.log('entrance:', (await text('.nightly')).replace(/\n/g, ' / '))

console.log('GPU:', await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
}))

const frameAt = (seconds) => Math.round(seconds * FPS)
const now = () => page.evaluate(() => Date.now())

// A：入口 →「潜る」→ 水に入る
let diveClock = 0
await shoot('A', SCENES.A.seconds, {
  at: { [frameAt(SCENES.A.diveAt)]: async () => { diveClock = await now(); await clickByText('潜る') } },
})
meta.diveStartClock = diveClock

// 潜り始めからの時間を elapsedMs にする（Date.now だけを早める）。落ち着くのを待つぶん、手前へ飛ぶ
async function goTo(elapsedMs) {
  const by = diveClock + elapsedMs - SETTLE_MS - (await now())
  if (by < 0) throw new Error('時計は戻せない')
  await page.evaluate((v) => window.__jump(v), by)
  await warm(SETTLE_MS)
}

await goTo(SCENES.B.elapsedMs)
await shoot('B', SCENES.B.seconds)

// C：海底に着くまでの長さは、海の深さで決まる
const diveMs = diveLengthMs(seabedDepthAt(seaPoint))
meta.seabedM = seabedDepthAt(seaPoint)
meta.diveMs = diveMs
await goTo(diveMs - SCENES.C.beforeLanding * 1000)
let riseClock = 0
await shoot('C', SCENES.C.seconds, {
  at: {
    [frameAt(SCENES.C.touchAt)]: () => page.touchscreen.tap(VIEW.width / 2, VIEW.height * 0.45),
    [frameAt(SCENES.C.riseAt)]: async () => { riseClock = await now(); await clickByText('浮上する') },
  },
})
meta.riseStartClock = riseClock

// D：水面を抜けるところ。終わりの名前を重ねる海なので、入口のことばだけは出さずに撮る
meta.riseMs = riseLengthMs(meta.seabedM)
const skip = meta.riseMs - SCENES.D.beforeBreach * 1000 - ((await now()) - riseClock)
await warm(skip)
await page.addStyleTag({ content: '.landing-stage, .fathom-logo { visibility: hidden !important; }' })
await shoot('D', SCENES.D.seconds)

await finish()

function finish() {
  fs.writeFileSync(path.join(root, 'src', 'captured.json'), JSON.stringify(meta, null, 2) + '\n')
  console.log('saved', path.join('src', 'captured.json'))
  return browser.close()
}
