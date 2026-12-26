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

/**
 * その海の天気。point があれば、その点（沖の公海）の天気を取る。city は表示用の名前になる。
 * point がなければ、city の町の天気を取る（かつての座標から潜るとき）。
 * asOf が変わると取り直す（海底に長く居るあいだに、天気を古いままにしない）。
 * 同じ点を取り直しているあいだは loading にしない（いまの天気を出したまま、届いたら替える）。
 * 点が変わったら、新しい点の天気が届くか、取れないと分かるまで loading にする（data には、それまで前の点の天気が残る）
 */
export function useWeather(city: string, point?: { lat: number; lon: number } | null, asOf?: number) {
  const wanted = point ? `${point.lat},${point.lon}` : city.trim()
  const [result, setResult] = useState<{ of: string, data: WeatherState | null, error: string | null } | null>(null)

  useEffect(() => {
    if (!wanted) return

    const controller = new AbortController()

    const timer = window.setTimeout(async () => {
      try {
        const url = point
          ? `/api/weather?lat=${point.lat}&lon=${point.lon}&name=${encodeURIComponent(city)}`
          : `/api/weather?city=${encodeURIComponent(city)}`
        const res = await fetch(url, {
          signal: controller.signal,
        })

        const json = await res.json()

        if (!res.ok) {
          throw new Error(json.error ?? 'weather fetch failed')
        }

        setResult({ of: wanted, data: json, error: null })
      } catch (err) {
        if (controller.signal.aborted) return
        const error = err instanceof Error ? err.message : 'weather fetch failed'
        // 取り直せなかっただけなら、前の天気を出したままにする。ほかの点の天気は残さない
        setResult((prev) => ({ of: wanted, data: prev?.of === wanted ? prev.data : null, error }))
      }
    // 町の名前は、打ち終わるのを少し待ってから取る。海の点は、待たずに取る
    }, point ? 0 : 320)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [city, point?.lat, point?.lon, asOf])

  const arrived = result?.of === wanted
  return { data: result?.data ?? null, loading: Boolean(wanted) && !arrived, error: arrived ? result.error : null }
}
