import { PORTS } from '@/lib/scene/ports'

// 独自ドメインに移したら Vercel の環境変数 NEXT_PUBLIC_SITE_URL を設定する
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://minasoko.vercel.app').replace(/\/$/, '')

// サービス名は Minasoko（みなそこ）。コード内の Fathom は旧名で、保存キーは既存の座標を消さないよう変えていない
export const SITE_NAME = 'Minasoko'

// タイマーとは名乗らない。潜る海は月が選び、使う人が選ぶのは、来るかどうかだけ
export const SITE_TITLE = 'Minasoko（みなそこ）— 月が選ぶ、世界の果ての海へ潜る'

export const SITE_TAGLINE = '世界の果ての「いま」の天気が、深海の景色と音を変える。'

export const SITE_DESCRIPTION = `世界の果て${PORTS.length}の海のうち、いま月が昇る海へ、1秒に3 mで本当の海底まで潜る。長さは海の深さで決まり、海底で5分休むと、次の海の潜航が始まる。潜航には、いつでも途中から入れる。天気・海の色・海底は本当のデータ。深海の音はすべてブラウザで生成。登録不要。`
