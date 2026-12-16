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
 * point がなければ、city の町の天気を取る（かつての座標から潜るとき）
 */
export function useWeather(city: string, point?: { lat: number; lon: number } | null) {
  const [data, setData] = useState<WeatherState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!city.trim() && !point) return

    const controller = new AbortController()

    const timer = window.setTimeout(async () => {
      setLoading(true)
      setError(null)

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

        setData(json)
      } catch (err) {
        if (err instanceof DOMException) return
        setError(err instanceof Error ? err.message : 'weather fetch failed')
      } finally {
        setLoading(false)
      }
    }, 320)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [city, point?.lat, point?.lon])

  return { data, loading, error }
}
