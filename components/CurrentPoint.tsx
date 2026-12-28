'use client'

import { useEffect, useState } from 'react'
import { pointInWords, shownSeaTime } from '@/lib/scene/shownSea'
import { diveLengthMs } from '@/lib/schedule/sinking'

/** 「データの出典」の初めに、いまの行き先の緯度と経度と、海底に着くまでの長さを出す（入口には出さない） */
export function CurrentPoint() {
  const [words, setWords] = useState<{ point: string, minutes: number } | null>(null)
  useEffect(() => {
    let gone = false
    // 海の候補点のデータは大きいので、このページを開いたあとに読む
    import('@/lib/schedule/moonSea')
      .then(({ seaForDive }) => {
        if (gone) return
        const { point, seabedDepth } = seaForDive(shownSeaTime())
        // その海の深さで決まる（いちばん浅い海で 1 分弱、深い海で 36 分ほど）
        setWords({ point: pointInWords(point), minutes: Math.max(1, Math.round(diveLengthMs(seabedDepth) / 60_000)) })
      })
      .catch(() => { /* 読めなければ、出さない */ })
    return () => { gone = true }
  }, [])
  // 出たときに下の文がずれないよう、2 行ぶんの高さを空けておく
  return <p style={{ minHeight: '3.8em' }}>{words ? <>いまの行き先：{words.point}<br />海底に着くまで：約{words.minutes}分</> : null}</p>
}
