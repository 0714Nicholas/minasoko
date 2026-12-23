import type { Metadata } from 'next'
import { SoundCompare } from '@/components/SoundCompare'

// 作り手が、前の音といまの音を聴き比べるページ。どこからもリンクしない
export const metadata: Metadata = {
  title: { absolute: '音の聴き比べ' },
  robots: { index: false, follow: false },
}

export default function ComparePage() {
  return <SoundCompare />
}
