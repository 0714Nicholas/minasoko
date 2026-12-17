// 時刻表の表（lib/schedule/timetableData.ts）を作る。
// 回は起点から順につながっていて、毎回起点からたどると遅いので、
// UTC の各日の 0 時に「どの回の途中か（その回が何秒前に始まったか）」を前もって計算しておく。
// 0 時は計算の区切りにすぎず、海の時刻表は途切れずにつながる。
//
// 使い方（video/ の esbuild を使う。先に `npm --prefix video ci`）：
//   node scripts/make-timetable.mjs [年数（既定 5）]
// 作ったあと、表がつながっているか、アプリの入口（slotStartAt）が表と同じ答えを返すかを確かめる。
// 作り直さずに確かめるだけ： node scripts/make-timetable.mjs --check
import { build } from '../video/node_modules/esbuild/lib/main.js'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const checkOnly = process.argv.includes('--check')
const years = Number(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) ?? 5)
const root = resolve(import.meta.dirname, '..')
const tmp = mkdtempSync(join(tmpdir(), 'minasoko-timetable-'))

async function load(entry) {
  const out = join(tmp, `m${Math.random().toString(36).slice(2)}.mjs`)
  await build({ entryPoints: [join(root, entry)], bundle: true, platform: 'node', format: 'esm', outfile: out, alias: { '@': root }, logLevel: 'warning' })
  return import(pathToFileURL(out).href)
}

const DAY = 24 * 60 * 60 * 1000
// 確かめ：表のばらばらの日について、前の日の行から 1 日たどると、その日の行になるか（表がつながっているか）。
// アプリと同じ入口（slotStartAt）で、ばらばらの時刻と、そこから続けて進む時刻（日をまたぐ）を聞き、
// その日の行からたどった答えと同じか。表が切れたあとの日も 1 回聞く
async function check(offsets, days) {
  const s = await load('lib/schedule/diveSchedule.ts')
  const anchor = (d) => s.DIVE_EPOCH + d * DAY - offsets[d] * 1000
  let n = 0
  for (let k = 0; k < 60; k++) {
    const d = 1 + Math.floor(Math.random() * (days - 1))
    const got = s.walkChain(anchor(d - 1), s.DIVE_EPOCH + d * DAY)
    if (got !== anchor(d)) throw new Error(`table breaks on day ${d}`)
    n++
  }
  for (let k = 0; k < 30; k++) {
    let at = s.DIVE_EPOCH + Math.floor(Math.random() * (days - 2) * DAY)
    for (let step = 0; step < 6; step++, at += 7 * 60 * 60 * 1000) {
      const d = Math.floor((at - s.DIVE_EPOCH) / DAY)
      const want = s.walkChain(anchor(d), at)
      const got = s.slotStartAt(at)
      if (got !== want) throw new Error(`mismatch at ${new Date(at).toISOString()}`)
      if (!(got <= at && at < got + s.diveLengthMs(0) + s.REST_MS + 2 * 60 * 60 * 1000)) throw new Error('odd slot')
      n++
    }
  }
  const after = s.DIVE_EPOCH + (days + 1) * DAY + 3600_000
  const want = s.walkChain(anchor(days - 1), after)
  if (s.slotStartAt(after) !== want) throw new Error('after the table: mismatch')
  console.log(`checked ${n + 1} cases: same`)
}

try {
  if (checkOnly) {
    const { TIMETABLE_DAYS } = await load('lib/schedule/timetableData.ts')
    await check(TIMETABLE_DAYS, TIMETABLE_DAYS.length)
    rmSync(tmp, { recursive: true, force: true })
    process.exit(0)
  }
  const s = await load('lib/schedule/diveSchedule.ts')
  const days = Math.round(years * 365.25)
  const offsets = []
  let start = s.DIVE_EPOCH
  const t0 = Date.now()
  for (let d = 0; d < days; d++) {
    const midnight = s.DIVE_EPOCH + d * DAY
    start = s.walkChain(start, midnight)
    const off = (midnight - start) / 1000
    if (!Number.isInteger(off)) throw new Error(`not whole seconds on day ${d}`)
    offsets.push(off)
    if (d % 365 === 0) console.log(`day ${d} (${new Date(midnight).toISOString().slice(0, 10)}) ${((Date.now() - t0) / 1000).toFixed(0)} s`)
  }
  const last = new Date(s.DIVE_EPOCH + (days - 1) * DAY).toISOString().slice(0, 10)
  const lines = []
  for (let i = 0; i < offsets.length; i += 20) lines.push('  ' + offsets.slice(i, i + 20).join(',') + ',')
  writeFileSync(join(root, 'lib/schedule/timetableData.ts'), `// scripts/make-timetable.mjs が作るファイル。手で書き換えない
// UTC の各日の 0 時に、その時刻を含む回が何秒前に始まったか。
// 1 行目は起点（2026-12-17）の日。最後の日は ${last}（そのあとは最後の行からたどるので遅くなる。作り直しが要る）
export const TIMETABLE_DAY0 = 0
export const TIMETABLE_DAYS: number[] = [
${lines.join('\n')}
]
`)
  console.log(`wrote ${offsets.length} days, last ${last}`)

  await check(offsets, days)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
