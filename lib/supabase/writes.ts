import { SITE_URL } from '@/lib/site'

// 記録（潜った記録・潜った時間・手紙）を書き込むのは、本番だけ。
// ローカルの開発（npm run dev）や Vercel のプレビューで試したことは、本番のデータベースに残さない。
// テスト用のデータベースにつないで、書き込みまで試したいときだけ、
// サーバーは FATHOM_ALLOW_WRITES=1、ブラウザは NEXT_PUBLIC_FATHOM_ALLOW_WRITES=1 を設定する

/** サーバー（API）から書き込んでよいか。Vercel の本番の関数だけ */
export function canWriteFromServer(): boolean {
  return process.env.VERCEL_ENV === 'production' || process.env.FATHOM_ALLOW_WRITES === '1'
}

/** ブラウザから書き込んでよいか。本番のサイト（SITE_URL）で開いているときだけ */
export function canWriteFromBrowser(): boolean {
  if (process.env.NEXT_PUBLIC_FATHOM_ALLOW_WRITES === '1') return true
  if (typeof window === 'undefined') return false
  return window.location.hostname === new URL(SITE_URL).hostname
}
