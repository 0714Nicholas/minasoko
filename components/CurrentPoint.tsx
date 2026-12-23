'use client'

import { useEffect, useState } from 'react'
import { pointInWords, shownSeaTime } from '@/lib/scene/shownSea'

/** 「データの出典」の初めに、いまの行き先の緯度と経度を 1 行だけ出す */
export function CurrentPoint() {
  const [words, setWords] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    // 海の候補点のデータは大きいので、このページを開いたあとに読む
    import('@/lib/schedule/moonSea')
      .then(({ seaForDive }) => { if (!gone) setWords(pointInWords(seaForDive(shownSeaTime()).point)) })
      .catch(() => { /* 読めなければ、出さない */ })
    return () => { gone = true }
  }, [])
  // 出たときに下の文がずれないよう、1 行ぶんの高さを空けておく
  return <p style={{ minHeight: '1.9em' }}>{words ? `いまの行き先：${words}` : null}</p>
}
