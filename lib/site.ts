import { PORTS } from '@/lib/scene/ports'

// 独自ドメインに移したら Vercel の環境変数 NEXT_PUBLIC_SITE_URL を設定する
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://minasoko.vercel.app').replace(/\/$/, '')

// サービス名は Minasoko（みなそこ）。コード内の Fathom は旧名で、保存キーは既存の座標を消さないよう変えていない
export const SITE_NAME = 'Minasoko'

// タイマーとは名乗らない。潜る海は月が選び、使う人が決めるのは、いつ潜り、いつ浮上するかだけ
export const SITE_TITLE = 'Minasoko（みなそこ）｜本当の海に潜るアプリ'

export const SITE_DESCRIPTION = `世界${PORTS.length}か所の海のうち、月が昇って間もない海に潜ります。実際の海底まで沈んで好きなだけ居られます。天気と海の色と深さには実際のデータを使っています。登録は不要です。`
