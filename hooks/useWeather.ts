'use client'

import { useEffect, useState } from 'react'

export type WeatherState = {
  city: string
  coord: { lat: number; lon: number }
  windSpeed: number
  windDeg: number
  rain1h: number
  rain3h: number
  snow1h?: number
  clouds: number
  temp: number | null
  humidity: number | null
  timezone?: number
  visibility?: number | null
  description: string | null
}

// 天気を取れなかったときに、次に取り直すまでの長さ（秒）。続けて取れないほど間をあけ、最後の長さをくり返す
const RETRY_S = [1, 3, 6, 12, 24, 48, 60]
// 返事がないまま、これより長くは待たない（取れなかったことにして、取り直す）
const GIVE_UP_MS = 10_000

/**
 * その海の天気。point があれば、その点（沖の公海）の天気を取る。city は表示用の名前になる。
 * point がなければ、city の町の天気を取る（かつての座標から潜るとき）。
 * asOf が変わると取り直す（海底に長く居るあいだに、天気を古いままにしない）。
 * 同じ点を取り直しているあいだは loading にしない（いまの天気を出したまま、届いたら替える）。
 * 点が変わったら、新しい点の天気が届くか、取れないと分かるまで loading にする（data には、それまで前の点の天気が残る）。
 * 取れなかったときは、届くまで自分で取り直す。1 回だけの失敗は、すぐ取り直せば済むことが多いので、error にするのは 2 回続けて取れなかったときから
 */
export function useWeather(city: string, point?: { lat: number; lon: number } | null, asOf?: number) {
  const wanted = point ? `${point.lat},${point.lon}` : city.trim()
  const [result, setResult] = useState<{ of: string, data: WeatherState | null, error: string | null } | null>(null)

  useEffect(() => {
    if (!wanted) return

    let current: AbortController | null = null
    let timer = 0
    let failed = 0
    let done = false
    let ended = false

    const load = async () => {
      window.clearTimeout(timer)
      const controller = new AbortController()
      current = controller
      const giveUp = window.setTimeout(() => controller.abort(), GIVE_UP_MS)
      // 頼み方がまちがっているとき（400 番台）は、取り直しても同じなので、取り直さない
      let hopeless = false
      try {
        const url = point
          ? `/api/weather?lat=${point.lat}&lon=${point.lon}&name=${encodeURIComponent(city)}`
          : `/api/weather?city=${encodeURIComponent(city)}`
        const res = await fetch(url, {
          signal: controller.signal,
        })

        hopeless = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429
        const json = await res.json()

        if (!res.ok) {
          throw new Error(json.error ?? 'weather fetch failed')
        }

        if (ended) return
        done = true
        setResult({ of: wanted, data: json, error: null })
      } catch (err) {
        if (ended) return
        failed += 1
        if (hopeless) done = true
        else timer = window.setTimeout(load, RETRY_S[Math.min(failed, RETRY_S.length) - 1] * 1000)
        if (failed === 1 && !hopeless) return
        const error = err instanceof Error ? err.message : 'weather fetch failed'
        // 取り直せなかっただけなら、前の天気を出したままにする。ほかの点の天気は残さない
        setResult((prev) => ({ of: wanted, data: prev?.of === wanted ? prev.data : null, error }))
      } finally {
        window.clearTimeout(giveUp)
        if (current === controller) current = null
      }
    }

    // 町の名前は、打ち終わるのを少し待ってから取る。海の点は、待たずに取る
    timer = window.setTimeout(load, point ? 0 : 320)
    // 電波が戻ったら、次の取り直しを待たずに取る
    const online = () => { if (failed > 0 && !current && !done) void load() }
    window.addEventListener('online', online)

    return () => {
      ended = true
      current?.abort()
      window.clearTimeout(timer)
      window.removeEventListener('online', online)
    }
  }, [city, point?.lat, point?.lon, asOf])

  const arrived = result?.of === wanted
  return { data: result?.data ?? null, loading: Boolean(wanted) && !arrived, error: arrived ? result.error : null }
}
