import type { Viewport } from 'next'
import { FathomApp } from '@/components/FathomApp'
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site'

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: SITE_NAME,
  alternateName: SITE_TITLE,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  applicationCategory: 'LifestyleApplication',
  operatingSystem: 'Web',
  inLanguage: 'ja',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' },
}

// ホーム画面から開いた iPhone で、時計の後ろまで海の絵を広げる（文字は env(safe-area-inset-*) で避ける）。
// ほかの設定は app/layout.tsx のものを引き継ぐ
export const viewport: Viewport = { viewportFit: 'cover' }

export default function Page() {
  return (
    <>
      {/* 検索エンジンとスクリーンリーダー向けの説明（画面上は 3D シーンが主役） */}
      <div className="sr-only">
        <h1>{SITE_TITLE}</h1>
        <p>{SITE_DESCRIPTION}</p>
        <p>
          「潜る」を押すと水面から1秒に3 mで海底まで沈みます。着くまでの時間は海の深さによって数分から30分あまりまで変わります。海底には好きなだけ居られます。行き先は開いた時刻に月の出がいちばん近い公海です。
          入口には海の場所と天気と月の出だけを表示します。潜っている間は画面に触れると浮上のボタンと潜り始めてからの時間が出ます。水深の数字は出しません。
          現地の天気が映像と音に反映されます。音はブラウザの中で作っています。
        </p>
      </div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <FathomApp />
    </>
  )
}
