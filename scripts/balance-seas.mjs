// どの海も同じ割合で出るように、くじの当たりやすさ（lib/schedule/seaWeights.ts）を年ごとに決める。
//
// 使い方（Node 24。目印の場所か、海の決め方を変えたら、作り直す）:
//   node --experimental-transform-types --no-warnings scripts/balance-seas.mjs
//
// 決まり（docs/rules-draft.md「海の決め方」）:
//   1. アプリと同じ計算（lib/schedule/moonSea.ts）で、30 分ごとに、どの海がくじに入るかを調べる。
//   2. どの海も、1 年に当たる回数の見込みが同じになるまで、当たりやすさを少しずつ直す。
//      くじに入ることが少ない海ほど、入ったときに当たりやすくなる。
//   3. 月の通り道は 18.6 年でひとまわりして、海ごとの入りやすさも変わっていく。だから 19 年分を作り、くり返して使う。

import fs from 'node:fs'
import { registerHooks } from 'node:module'

const ROOT = new URL('../', import.meta.url)
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@/')) name = new URL(name.slice(2), ROOT).href
    if (/^(\.|file:)/.test(name) && !/\.\w+$/.test(name)) name += '.ts'
    return next(name, context)
  },
})

const OUT = new URL('lib/schedule/seaWeights.ts', ROOT)
const FROM = 2027
const YEARS = 19

// 前の結果に引きずられないように、当たりやすさをいったん消してから、アプリの計算を読み込む
const write = (rows) => fs.writeFileSync(OUT, [
  '// scripts/balance-seas.mjs が作るファイル。手で書き換えない',
  '// くじの当たりやすさ。どの海も 1 年に同じ割合で出るように、くじに入ることが少ない海ほど大きくしてある。',
  '// 月の通り道が 18.6 年でひとまわりするあいだに、海ごとの入りやすさも変わるので、19 年分を作り、くり返して使う',
  '',
  `export const WEIGHTS_FROM = ${FROM}`,
  '',
  `/** ${FROM} 年から順に、1 年に 1 つ */`,
  'export const SEA_WEIGHTS: Record<string, number[]> = {',
  ...rows,
  '}',
  '',
].join('\n'))
write([])

const { PORTS } = await import('@/lib/scene/ports')
const { seasInSlot, seaForDive, SLOT_MS } = await import('@/lib/schedule/moonSea')

const N = PORTS.length
const indexOf = new Map(PORTS.map((p, i) => [p.name, i]))
const table = PORTS.map(() => [])

for (let year = FROM; year < FROM + YEARS; year++) {
  const first = Date.UTC(year, 0, 1) / SLOT_MS, end = Date.UTC(year + 1, 0, 1) / SLOT_MS
  const draws = [] // くじのある 30 分ごとの、くじに入る海
  const fixed = new Float64Array(N) // くじに入る海がない 30 分に、決まりで選ばれる海の回数
  for (let slot = first; slot < end; slot++) {
    const list = seasInSlot(slot)
    if (list.length) draws.push(list)
    else fixed[indexOf.get(seaForDive(slot * SLOT_MS).port.name)]++
  }
  const target = (end - first) / N
  const weights = new Float64Array(N).fill(1)
  let times = fixed
  for (let round = 0; round < 400; round++) {
    times = fixed.slice()
    for (const list of draws) {
      let sum = 0
      for (const i of list) sum += weights[i]
      for (const i of list) times[i] += weights[i] / sum
    }
    for (let i = 0; i < N; i++) weights[i] *= Math.min(5, Math.max(0.2, target / times[i])) ** 0.8
  }
  const least = Math.min(...weights)
  weights.forEach((w, i) => table[i].push(Number(((w / least) * 100).toPrecision(3))))
  const share = [...times].map((t) => t / target)
  console.log(`${year}  くじに入る海 平均 ${(draws.reduce((s, l) => s + l.length, 0) / draws.length).toFixed(2)}`
    + `  1つもない 30 分 ${((1 - draws.length / (end - first)) * 100).toFixed(2)}%`
    + `  出る割合 ${Math.min(...share).toFixed(3)}〜${Math.max(...share).toFixed(3)}`
    + `  当たりやすさの幅 ${(Math.max(...weights) / least).toFixed(0)}倍`)
}

write(PORTS.map((p, i) => `  ${JSON.stringify(p.name)}: [${table[i].join(', ')}],`))
