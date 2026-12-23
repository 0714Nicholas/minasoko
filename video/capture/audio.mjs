// コマを撮ったのと同じ時刻・同じ海で、アプリの本物の音を、本物の時間のまま録る。
// 時計は Date.now だけをずらす（コマを撮った時刻に合わせる）。音は Web Audio の出口から分けて録る。
// 使い方：npm run capture のあとで npm run audio（回の名前は src/captured.json から読む）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { CHROME, CHROME_ARGS, PROFILE, SCENES, SETTLE_MS, URL } from './scenes.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const meta = JSON.parse(fs.readFileSync(path.join(root, 'src', 'captured.json'), 'utf8'))
const outDir = path.join(root, 'public', 'audio', meta.take)
fs.mkdirSync(outDir, { recursive: true })
const VIEW = { width: 405, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ページの時計を、コマを撮ったときの時刻へずらす。録音の口も付ける
const shim = (offsetMs) => `
;(() => {
  const realNow = Date.now.bind(Date)
  window.__offset = ${offsetMs}
  Date.now = () => realNow() + window.__offset
  const RealDate = Date
  Date = class extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now()); else super(...a) }
    static now() { return RealDate.now() }
  }
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (dest, ...rest) {
    const result = connect.call(this, dest, ...rest)
    if (dest === this.context.destination) {
      const ctx = this.context
      if (!ctx.__tap) { ctx.__tap = ctx.createMediaStreamDestination(); window.__tap = ctx.__tap }
      connect.call(this, ctx.__tap)
    }
    return result
  }
  window.__record = () => {
    const chunks = []
    const rec = new MediaRecorder(window.__tap.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 })
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.start()
    window.__stop = () => new Promise((res) => {
      rec.onstop = async () => {
        const buf = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer()
        let s = ''; const b = new Uint8Array(buf)
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
        res(btoa(s))
      }
      rec.stop()
    })
  }
})()`

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: PROFILE,
  args: CHROME_ARGS,
  defaultViewport: VIEW,
})
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('[page exception]', String(e).slice(0, 200)))

// 入口に着いてから「潜る」を押すまで、ほぼ 25 秒かかるとして、押す時刻がコマのときと同じになるようにずらす
const LEAD = 35_000
await page.evaluateOnNewDocument(shim(meta.diveStartClock - LEAD - Date.now()))
const loadedAt = Date.now()
await page.goto(URL, { waitUntil: 'domcontentloaded' })

const text = (sel) => page.evaluate((s) => document.querySelector(s)?.innerText ?? '', sel)
async function waitFor(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(250) } return false }
async function clickByText(word) {
  const ok = await page.evaluate((w) => {
    const b = [...document.querySelectorAll('span, button')].find((e) => e.textContent?.trim() === w)?.closest('button')
    if (b) b.click()
    return Boolean(b)
  }, word)
  if (!ok) throw new Error(`「${word}」が見つからない`)
}
const pageNow = () => page.evaluate(() => Date.now())
const setClock = (target) => page.evaluate((t) => { window.__offset += t - Date.now() }, target)

async function save(name) {
  const b64 = await page.evaluate(() => window.__stop())
  fs.writeFileSync(path.join(outDir, `${name}.webm`), Buffer.from(b64, 'base64'))
  console.log(name, 'saved')
}

if (!(await waitFor(async () => (await text('.nightly')).includes('いま'), 30_000))) throw new Error('入口の天気が届かない')
// コマのときに「潜る」を押した時刻まで待つ
const wait = meta.diveStartClock - (await pageNow())
if (wait < 0) throw new Error(`入口に着くのが遅すぎた（${Math.round(-wait)} ms）。LEAD を大きくする`)
await sleep(wait)
console.log('entrance:', (await text('.nightly')).replace(/\n/g, ' / '), `（読み込みから ${Math.round((Date.now() - loadedAt) / 1000)} 秒）`)

// A：「潜る」を押したところから録る（音は押した瞬間に始まるので、録音の口は押したあとにできる）
const PRESS_LAG = 50
await clickByText('潜る')
await sleep(PRESS_LAG)
await page.evaluate(() => window.__record())
await sleep((SCENES.A.seconds - SCENES.A.diveAt) * 1000)
await save('A')

// B：潜り始めて 4 分
await setClock(meta.clips.B.startClock - SETTLE_MS)
await sleep(SETTLE_MS)
await page.evaluate(() => window.__record())
await sleep(SCENES.B.seconds * 1000)
await save('B')

// CD：海底に着くところから、浮上して、水面の音が消えるまでを続けて録る（D の頭は riseStartClock から数える）
await setClock(meta.clips.C.startClock - SETTLE_MS)
await sleep(meta.clips.C.startClock - (await pageNow()))
await page.evaluate(() => window.__record())
const recordedFrom = await pageNow()
await sleep(meta.riseStartClock - (await pageNow()))
await clickByText('浮上する')
const pressedAt = await pageNow()
await sleep(meta.riseMs + (SCENES.D.seconds - SCENES.D.beforeBreach) * 1000)
await save('CD')
const late = Math.max(Math.abs(recordedFrom - meta.clips.C.startClock), Math.abs(pressedAt - meta.riseStartClock))
if (late > 100) throw new Error(`音の時刻が、コマと ${Math.round(late)} ms ずれた。もう一度録る`)
console.log('C の頭のずれ（ms）', Math.round(recordedFrom - meta.clips.C.startClock), '押した時刻のずれ（ms）', Math.round(pressedAt - meta.riseStartClock))
await browser.close()
