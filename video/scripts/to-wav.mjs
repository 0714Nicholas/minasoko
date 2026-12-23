// 録った音（webm）を、組み立てに使う WAV にする
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { take } = JSON.parse(fs.readFileSync(path.join(root, 'src', 'captured.json'), 'utf8'))
for (const name of ['A', 'B', 'CD']) {
  const file = path.join('public', 'audio', take, name)
  execFileSync(process.execPath, [path.join(root, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), 'ffmpeg', '-y', '-loglevel', 'error', '-i', `${file}.webm`, '-ac', '2', '-ar', '48000', `${file}.wav`], { cwd: root, stdio: 'inherit' })
}
