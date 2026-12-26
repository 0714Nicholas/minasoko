'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { seaForDive, type DiveSea } from '@/lib/schedule/moonSea'
import { riseLengthMs, risingDepth, risingLookSpeed } from '@/lib/schedule/rising'
import { diveLengthMs, landingProgress, sinkingDepth, sinkingSpeed } from '@/lib/schedule/sinking'

// 水面で待つあいだに月が動いたら、海を選び直す間隔。
// 30 分で月は 5〜7° ほど昇る。それより長く待つと、月が入口の文字まで昇ってしまう（docs/rules-draft.md「場所」）
const RECHOOSE_MS = 30 * 60 * 1000
// 海を替える前に、入口のことばと景色が消えるのを待つ時間。消えてから替えるので、月や空が跳んで見えない
const CHANGE_MS = 1800
// 選び直す時刻に、これより遅れて気づいたら、画面を長く消していたということ
const SLEPT_MS = 10 * 1000
// 天気を取り直す間隔。海底には好きなだけ居られるので、「いま雨」を古いままにしない
const WEATHER_MS = 30 * 60 * 1000

export type OwnDive = {
  /** 月が選んだ海。潜り始めたら、浮上するまで替わらない */
  sea: DiveSea & { diveMs: number }
  /** その海を選んだ時刻 */
  chosenAt: number
  /**
   * もうすぐ海が替わる（水面で待つあいだに 30 分たった）。slow：入口が消えるのを待ってから替わる。
   * now：画面を長く消していたあとなので、前の海を見せずに、すぐ替わる。
   * same：選び直しても同じ場所だった。景色はそのまま続くので、隠さない
   */
  changing: 'slow' | 'now' | 'same' | null
  /** 天気を取る時刻の区切り。変わったら取り直す */
  weatherAt: number
  /** 「潜る」を押した時刻。まだ水面にいるあいだは null */
  startedAt: number | null
  /** rising：「浮上する」を押してから、水面を抜けるまで */
  phase: 'surface' | 'diving' | 'seabed' | 'rising'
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
  /** 浮上しているときの、雪と海底の見かけの速さ（m/秒）。それ以外は 0 */
  riseSpeed: number
  /** 潜って、水面に戻ってきた時刻。まだ潜っていなければ null */
  surfacedAt: number | null
  start: () => void
  /** 浮上を始める。水面を抜けるまでの長さ（ms）を返す */
  rise: () => number
}

/**
 * 自分の潜航。開いた時刻の月が海を選び、「潜る」を押すと、その海の水面から沈み始める。
 * 深さは実際の時刻で進む（画面を消しても、音が止まっても、そのぶん沈んでいる）
 */
export function useOwnDive(): OwnDive {
  const [chosenAt, setChosenAt] = useState(() => Date.now())
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [rising, setRising] = useState<{ at: number, fromM: number, ms: number } | null>(null)
  const [surfacedAt, setSurfacedAt] = useState<number | null>(null)
  // 最後に「浮上する」を押した時刻。水面に出るまでに、天気を取り直す
  const [roseAt, setRoseAt] = useState(0)
  const [now, setNow] = useState(chosenAt)

  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (rising) {
        // 水面を抜けた。潜ったのと同じ海に出る
        if (t - rising.at >= rising.ms) {
          setRising(null)
          setStartedAt(null)
          setSurfacedAt(t)
        }
      }
    }, rising ? 100 : 1000)
    return () => window.clearInterval(id)
  }, [rising])

  const sea = useMemo(() => {
    const s = seaForDive(chosenAt)
    return { ...s, diveMs: diveLengthMs(s.seabedDepth) }
  }, [chosenAt])

  // 水面で待つあいだに月が動いたら、海を選び直す
  const since = surfacedAt ?? chosenAt
  const late = startedAt == null ? now - since - RECHOOSE_MS : -1
  const due = late < 0 ? null : late < SLEPT_MS ? 'slow' : 'now'
  // 次の海は、気づいた時刻で決めておく（入口が消えるのを待つあいだに、くじの 30 分をまたいでも変わらないように）
  const next = useMemo(() => (due ? { at: now, sea: seaForDive(now) } : null), [due]) // eslint-disable-line react-hooks/exhaustive-deps
  const samePlace = next != null && next.sea.port === sea.port && next.sea.pointIndex === sea.pointIndex
  const changing = due === 'slow' && samePlace ? 'same' : due
  useEffect(() => {
    if (!next) return
    const id = window.setTimeout(() => {
      setNow(Date.now())
      setChosenAt(next.at)
      setSurfacedAt(null)
    }, due === 'now' ? 0 : CHANGE_MS)
    return () => window.clearTimeout(id)
  }, [due, next])

  const start = useCallback(() => {
    const t = Date.now()
    setNow(t)
    setStartedAt((prev) => prev ?? t)
  }, [])

  const elapsed = startedAt == null ? 0 : Math.max(0, now - startedAt)
  const phase = startedAt == null ? 'surface' : rising ? 'rising' : elapsed < sea.diveMs ? 'diving' : 'seabed'

  const rise = () => {
    if (rising) return Math.max(0, rising.at + rising.ms - Date.now())
    const t = Date.now()
    const fromM = startedAt == null ? 0 : sinkingDepth(t - startedAt, sea.seabedDepth, sea.diveMs)
    const ms = riseLengthMs(fromM)
    setNow(t)
    setRising({ at: t, fromM, ms })
    setRoseAt(t)
    return ms
  }

  // 海が替わるまぎわには、前の海の天気を取り直さない
  const weatherNow = changing ? since + RECHOOSE_MS - 1 : now
  return {
    sea,
    chosenAt,
    changing,
    weatherAt: Math.max(roseAt, chosenAt + Math.floor(Math.max(0, weatherNow - chosenAt) / WEATHER_MS) * WEATHER_MS),
    startedAt,
    phase,
    depthM: phase === 'surface' ? 0 : rising ? risingDepth(now - rising.at, rising.fromM, rising.ms) : sinkingDepth(elapsed, sea.seabedDepth, sea.diveMs),
    speed: phase === 'diving' ? sinkingSpeed(elapsed, sea.seabedDepth, sea.diveMs) : 0,
    landing: phase === 'surface' ? 0 : landingProgress(elapsed, sea.diveMs),
    fraction: phase === 'diving' ? elapsed / sea.diveMs : null,
    onSeabedMs: phase === 'seabed' ? elapsed - sea.diveMs : 0,
    riseSpeed: rising ? risingLookSpeed(now - rising.at, rising.ms) : 0,
    surfacedAt,
    start,
    rise,
  }
}
