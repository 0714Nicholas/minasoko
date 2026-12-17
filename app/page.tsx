import { FathomApp } from '@/components/FathomApp'
import { NIGHTLY_HOUR_JST } from '@/lib/schedule/diveSchedule'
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

export default function Page() {
  return (
    <>
      {/* 検索エンジンとスクリーンリーダー向けの説明（画面上は 3D シーンが主役） */}
      <div className="sr-only">
        <h1>{SITE_TITLE}</h1>
        <p>{SITE_DESCRIPTION}</p>
        <p>
          毎晩{NIGHTLY_HOUR_JST}時（日本時間）に、みんなで同じ海へ25分潜ります。ほかの時間も毎時 :00 と :30 に潜航が始まり、25分潜って5分休憩します。潜る海は潜航ごとに、潜り始める時刻に月の出がいちばん近い海（世界の果ての港から、数百 km 先の公海）に決まります。
          途中からの合流もでき、ソロ潜航では好きな海を選んで、まず10分だけ潜ったり、瞑想・睡眠・90分の集中に使ったりもできます。
          現地の風・雨・気温・雲の実データが深海の音と映像に反映され、音はブラウザ上でリアルタイムに生成されます。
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
