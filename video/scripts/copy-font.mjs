// アプリと同じ明朝体（Shippori Mincho、SIL OFL）を、アプリの public/fonts から写す。
// 同じファイルを二つリポジトリに入れないため、映像の public には入れずに、使う前に写す
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const from = path.resolve(root, '..', 'public', 'fonts', 'ShipporiMincho-Regular.ttf')
const to = path.join(root, 'public', 'fonts', 'ShipporiMincho-Regular.ttf')
fs.mkdirSync(path.dirname(to), { recursive: true })
if (!fs.existsSync(to)) fs.copyFileSync(from, to)
