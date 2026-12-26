'use client'

import { useEffect, useRef, useState } from 'react'

// 入口の月（components/Opening.tsx）を、いつまで出すか。時間（ms）は作り手が決めた
/** 波紋が全部現れるまでは見せる（app/globals.css の動きの長さ）。一瞬だけ光って消えないように */
const LEAST = 1100
/** あとから届いてもよいもの（文字の形、海の色、水の中の準備）は、これより長くは待たない */
const REST = 3500
/** 天気が届かないときなども、これより長くは待たせない。海は霧のなかのまま見せる */
const MOST = 6000
/** 消えるまでの時間（app/globals.css の .opening.is-leaving と同じ） */
const LEAVING = 1500

/** 文字の形（Shippori Mincho）が届いたか。どの形を使うかの表がまだのときは、届いていない */
function lettersReady() {
  return document.fonts.status === 'loaded' && [...document.fonts].some((f) => f.family.includes('Shippori Mincho') && f.status === 'loaded')
}

/**
 * entrance：天気の入った入口の景色を描き終えた。rest：海の色が届き、水の中まで描く準備ができた。
 * covered：月が出ている。leaving：月が消えて、入口が見えてくる。gone：もう何もない（浮上しても出さない）
 */
export function useOpening(entrance: boolean, rest: boolean): 'covered' | 'leaving' | 'gone' {
  const [phase, setPhase] = useState<'covered' | 'leaving' | 'gone'>('covered')
  const ready = useRef({ entrance, rest })
  useEffect(() => { ready.current = { entrance, rest } }, [entrance, rest])

  useEffect(() => {
    if (phase === 'gone') return
    if (phase === 'leaving') {
      const id = window.setTimeout(() => setPhase('gone'), LEAVING)
      return () => window.clearTimeout(id)
    }
    // 初めて画面に出るときから数える
    let shown = 0, last = 0
    const first = requestAnimationFrame(() => { last = performance.now() })
    const id = window.setInterval(() => {
      if (last === 0) return
      const now = performance.now()
      // 裏で開かれたタブでは絵を描けないので、見えているあいだだけを数える
      if (!document.hidden) shown += Math.min(now - last, 500)
      last = now
      const { entrance, rest } = ready.current
      if (shown >= LEAST && (entrance || shown >= MOST) && ((rest && lettersReady()) || shown >= REST)) setPhase('leaving')
    }, 50)
    return () => { cancelAnimationFrame(first); window.clearInterval(id) }
  }, [phase])

  return phase
}
