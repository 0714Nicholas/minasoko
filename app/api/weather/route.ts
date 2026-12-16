import { NextRequest, NextResponse } from 'next/server'

const OWM_KEY = process.env.OPENWEATHER_API_KEY

export async function GET(req: NextRequest) {
  if (!OWM_KEY) {
    return NextResponse.json(
      { error: 'OPENWEATHER_API_KEY is not configured' },
      { status: 500 }
    )
  }

  const params = req.nextUrl.searchParams
  const city = params.get('city')?.trim()
  // 沖の公海の点は町ではないので、緯度・経度でそのまま受け取る（name は表示用の名前）
  const pointLat = Number(params.get('lat'))
  const pointLon = Number(params.get('lon'))
  const hasPoint = params.has('lat') && params.has('lon')
    && Number.isFinite(pointLat) && Number.isFinite(pointLon)
    && Math.abs(pointLat) <= 90 && Math.abs(pointLon) <= 180

  if (!city && !hasPoint) {
    return NextResponse.json({ error: 'city or lat/lon is required' }, { status: 400 })
  }

  try {
    let place: { lat: number; lon: number; label: string }
    if (hasPoint) {
      place = { lat: pointLat, lon: pointLon, label: (params.get('name') ?? '').trim().slice(0, 80) }
    } else {
      const geoRes = await fetch(
        `https://api.openweathermap.org/geo/1.0/direct?q=${encodeURIComponent(city!)}&limit=1&appid=${OWM_KEY}`,
        { next: { revalidate: 300 } }
      )

      if (!geoRes.ok) {
        return NextResponse.json({ error: 'failed to geocode city' }, { status: 502 })
      }

      const geo = (await geoRes.json()) as Array<{
        lat: number
        lon: number
        name: string
        country: string
        state?: string
      }>

      if (!geo[0]) {
        return NextResponse.json({ error: 'city not found' }, { status: 404 })
      }

      const { lat, lon, name, country, state } = geo[0]
      place = { lat, lon, label: [name, state, country].filter(Boolean).join(', ') }
    }
    const { lat, lon } = place

    const weatherRes = await fetch(
      `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${OWM_KEY}&units=metric`,
      { next: { revalidate: 120 } }
    )

    if (!weatherRes.ok) {
      return NextResponse.json({ error: 'failed to fetch weather' }, { status: 502 })
    }

    const weather = await weatherRes.json()

    const normalized = {
      city: place.label,
      coord: { lat, lon },
      windSpeed: Number(weather.wind?.speed ?? 0),
      windDeg: Number(weather.wind?.deg ?? 0),
      rain1h: Number(weather.rain?.['1h'] ?? 0),
      rain3h: Number(weather.rain?.['3h'] ?? 0),
      snow1h: Number(weather.snow?.['1h'] ?? 0),
      clouds: Number(weather.clouds?.all ?? 0),
      temp: typeof weather.main?.temp === 'number' ? weather.main.temp : null,
      // 現地時刻（UTC からの秒）と視程（m、最大 10000）。窓の空と霧に使う
      timezone: Number(weather.timezone ?? 0),
      visibility: typeof weather.visibility === 'number' ? weather.visibility : null,
      humidity: typeof weather.main?.humidity === 'number' ? weather.main.humidity : null,
      description: weather.weather?.[0]?.description ?? null,
    }

    return NextResponse.json(normalized)
  } catch {
    return NextResponse.json({ error: 'weather fetch failed' }, { status: 500 })
  }
}
