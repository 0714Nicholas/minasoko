import { fileURLToPath } from 'node:url'

// 映像に使う場面の長さ（秒）。コマ（capture.mjs）と音（audio.mjs）で同じものを使う
export const FPS = 30
export const SCENES = {
  // 入口を見せる → 「潜る」→ 水に入り終える（縮めない）
  A: { seconds: 9.8, diveAt: 2.8 },
  // 潜り始めて 4 分
  B: { seconds: 3.6, elapsedMs: 4 * 60_000 },
  // 海底に着く少し前から。画面に触れ、「浮上する」を押す
  C: { seconds: 7.6, beforeLanding: 2.2, touchAt: 4.7, riseAt: 6.6 },
  // 水面を抜ける少し前から。そのまま、終わりの海にする
  D: { seconds: 11.4, beforeBreach: 4.3 },
}
/** 時計を進めたあと、画面と音が落ち着くのを待つ長さ（ms） */
export const SETTLE_MS = 12_000
export const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
/** 描画の準備を覚えておく場所。初めての Chrome は、海底に着いたときに 1 分近く止まり、音の時刻がずれるため */
export const PROFILE = fileURLToPath(new globalThis.URL('../out/chrome', import.meta.url))
export const URL = process.env.MINASOKO_URL ?? 'http://localhost:3001/'
export const CHROME_ARGS = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars']
