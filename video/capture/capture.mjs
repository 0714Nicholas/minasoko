// 本物のアプリ（ローカルの本番ビルド。Supabase には書き込まない）で、ひとりで「まず10分」潜り、
// 30 コマ/秒でコマを撮る。時計は仮の時計（timeShim.js）で 1 コマずつ進める。
// 撮るもの：
//   A みんなの入口 →「ひとりで潜る」→「潜る」→ 水に入る（そのままの時間）
//   B 潜り始めて 4 分（時計を早めて見せる）
//   C 9 分 57 秒 → 10 分 8 秒、海底に着く（時計を早めて見せる）
// 使い方：npm run capture（先に http://localhost:3001 で本番ビルドを動かしておく）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const framesDir = path.join(root, 'public', 'frames')
const URL = process.env.MINASOKO_URL ?? 'http://localhost:3001/'
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const FPS = 30
const STEP = 1000 / FPS
// 縦 1080 × 1920。スマホの幅（405 px）で並べ、2.667 倍で撮る
const VIEW = { width: 405, height: 720, deviceScaleFactor: 1080 / 405, isMobile: true, hasTouch: true }
const only = process.argv[2] // 例：node capture.mjs A

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars'],
  defaultViewport: VIEW,
})
const page = await browser.newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('[page error]', m.text().slice(0, 200)) })
page.on('pageerror', (e) => console.log('[page exception]', String(e).slice(0, 200)))
await page.evaluateOnNewDocument(fs.readFileSync(path.join(here, 'timeShim.js'), 'utf8'))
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

const meta = { fps: FPS, width: 1080, height: 1920, capturedAt: new Date().toISOString(), clips: {} }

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

// A：みんなの入口 1.5 秒 →「ひとりで潜る」→ ひとりの入口 1 秒 →「潜る」→ 水に入る 7 秒
//    （この時刻は、みんなの海とひとりの海が同じ点なので、天気を取り直さない）
let diveClock = 0
await shoot('A', 9.5, {
  at: {
    [45]: () => clickByText('ひとりで潜る'),
    [75]: async () => { diveClock = await page.evaluate(() => Date.now()); await clickByText('潜る') },
  },
})
meta.diveStartClock = diveClock
meta.clickFrames = { solo: 45, dive: 75 }
if (only === 'A') { await finish(); process.exit(0) }

// 潜り始めからの時間を elapsedMs にする（Date.now だけを早める）
async function jumpTo(elapsedMs) {
  const now = await page.evaluate(() => Date.now())
  const by = diveClock + elapsedMs - now
  if (by > 0) await page.evaluate((v) => window.__jump(v), by)
}

// B：潜り始めて 4 分。見せる 12 秒前へ飛び、表示の深さが追いつくのを待ってから撮る
await jumpTo(4 * 60_000 - 12_000)
await warm(12_000)
await shoot('B', 5)

// C：9 分 45 秒へ飛び、12 秒なじませて、9 分 57 秒から 11 秒撮る（10 分で海底に着き、そのあと 8 秒）
await jumpTo(9 * 60_000 + 45_000)
await warm(12_000)
await shoot('C', 11)

await finish()

function finish() {
  fs.writeFileSync(path.join(root, 'src', 'captured.json'), JSON.stringify(meta, null, 2))
  console.log('saved', path.join('src', 'captured.json'))
  return browser.close()
}
