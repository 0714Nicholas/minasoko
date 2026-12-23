import { MetadataRoute } from 'next'
import { SITE_DESCRIPTION } from '@/lib/site'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Minasoko（みなそこ）',
    short_name: 'MINASOKO',
    description: SITE_DESCRIPTION,
    lang: 'ja',
    start_url: '/',
    scope: '/',
    display: 'standalone', // 🚨 これがブラウザのURLバーを消し去る魔法の呪文です
    background_color: '#02050a',
    theme_color: '#02050a',
    categories: ['health', 'lifestyle', 'productivity'],
    icons: [
      {
        src: '/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        // Android が丸などの形に切り抜くとき用。月は切り抜かれない範囲（中央の 8 割の円）に収めてある
        src: '/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}
