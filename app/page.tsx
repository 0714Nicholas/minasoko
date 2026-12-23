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

export default function Page() {
  return (
    <>
      {/* 検索エンジンとスクリーンリーダー向けの説明（画面上は 3D シーンが主役） */}
      <div className="sr-only">
        <h1>{SITE_TITLE}</h1>
        <p>{SITE_DESCRIPTION}</p>
        <p>
          「潜る」を押すと、その海の水面から、1秒に3 mで本当の海底まで沈みます。海底に着くまでの長さは、海の深さで決まります（浅い海は数分、深い海は30分あまり）。海底には好きなだけ居られ、浮上する時は自分で決めます。潜る海は、開いた時刻に月の出がいちばん近い海（世界の果ての港から、数百 km 先の公海）に決まります。
          画面に出るのは、その海の名前と天気と月のことばだけで、水深の数字や人数は出しません。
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
