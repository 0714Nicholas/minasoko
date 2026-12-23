'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { seaForDive, type DiveSea } from '@/lib/schedule/moonSea'
import { diveLengthMs, landingProgress, sinkingDepth, sinkingSpeed } from '@/lib/schedule/sinking'

// 水面で待つあいだに月が動いたら、海を選び直す間隔。
// 「月が地平線のそば」は月の出の前後 30 分（docs/rules-draft.md「場所」）なので、同じ 30 分にする
const RECHOOSE_MS = 30 * 60 * 1000
// 天気を取り直す間隔。海底には好きなだけ居られるので、「いま雨」を古いままにしない
const WEATHER_MS = 30 * 60 * 1000

export type OwnDive = {
  /** 月が選んだ海。潜り始めたら、浮上するまで替わらない */
  sea: DiveSea & { diveMs: number }
  /** その海を選んだ時刻 */
  chosenAt: number
  /** 天気を取る時刻の区切り。変わったら取り直す */
  weatherAt: number
  /** 「潜る」を押した時刻。まだ水面にいるあいだは null */
  startedAt: number | null
  phase: 'surface' | 'diving' | 'seabed'
  /** いまの水深（m）。水面では 0 */
  depthM: number
  /** いまの沈む速さ（m/秒） */
  speed: number
  /** 着地の進み具合 0..1 */
  landing: number
  /** 海底までの進み具合 0..1（時間で数える）。潜航中だけ。それ以外は null */
  fraction: number | null
  /** 海底に着いてからの長さ（ms）。着くまでは 0 */
  onSeabedMs: number
  start: () => void
}

/**
 * 自分の潜航。開いた時刻の月が海を選び、「潜る」を押すと、その海の水面から沈み始める。
 * 深さは実際の時刻で進む（画面を消しても、音が止まっても、そのぶん沈んでいる）
 */
export function useOwnDive(): OwnDive {
  const [chosenAt, setChosenAt] = useState(() => Date.now())
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(chosenAt)

  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (startedAt == null && t - chosenAt >= RECHOOSE_MS) setChosenAt(t)
    }, 1000)
    return () => window.clearInterval(id)
  }, [chosenAt, startedAt])

  const sea = useMemo(() => {
    const s = seaForDive(chosenAt)
    return { ...s, diveMs: diveLengthMs(s.seabedDepth) }
  }, [chosenAt])

  const start = useCallback(() => {
    const t = Date.now()
    setNow(t)
    setStartedAt((prev) => prev ?? t)
  }, [])

  const elapsed = startedAt == null ? 0 : Math.max(0, now - startedAt)
  const phase = startedAt == null ? 'surface' : elapsed < sea.diveMs ? 'diving' : 'seabed'
  return {
    sea,
    chosenAt,
    weatherAt: chosenAt + Math.floor(Math.max(0, now - chosenAt) / WEATHER_MS) * WEATHER_MS,
    startedAt,
    phase,
    depthM: phase === 'surface' ? 0 : sinkingDepth(elapsed, sea.seabedDepth, sea.diveMs),
    speed: phase === 'diving' ? sinkingSpeed(elapsed, sea.seabedDepth, sea.diveMs) : 0,
    landing: phase === 'surface' ? 0 : landingProgress(elapsed, sea.diveMs),
    fraction: phase === 'diving' ? elapsed / sea.diveMs : null,
    onSeabedMs: phase === 'seabed' ? elapsed - sea.diveMs : 0,
    start,
  }
}
