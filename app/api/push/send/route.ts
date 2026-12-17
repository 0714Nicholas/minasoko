import { NextRequest, NextResponse } from 'next/server'
import { nextDiveStartFrom } from '@/lib/schedule/diveSchedule'
import {
  dateIn,
  deliver,
  fetchSlotWeather,
  getAdminSupabase,
  hasCronSecret,
  isPushConfigured,
  reminderMessage,
  type StoredSubscription,
} from '@/lib/push/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// 知らせる時刻は 30 分刻み
const TICK_MS = 30 * 60 * 1000
// 定期実行が遅れても、選んだ時刻から 10 分より離れては送らない
const MAX_DRIFT_MS = 10 * 60 * 1000

// Supabase の pg_cron から毎時 :00 と :30 に呼ばれ、その時刻を選んだ人に「次の潜航」を知らせる
// （潜航の時刻は海が決めるので、選んだ時刻とは揃わない。知らせるのは、その時刻のあとに始まる最初の潜航）
export async function POST(req: NextRequest) {
  if (!hasCronSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isPushConfigured()) return NextResponse.json({ error: 'push not configured' }, { status: 503 })

  const now = Date.now()
  const tick = Math.round(now / TICK_MS) * TICK_MS
  if (Math.abs(now - tick) > MAX_DRIFT_MS) {
    return NextResponse.json({ ok: true, skipped: 'not a reminder time', sent: 0 })
  }

  const supabase = getAdminSupabase()!
  // p_slot は「選んだ時刻」。タイムゾーンごとに現地の時刻と曜日に直して、remind_minute と比べる
  const { data, error } = await supabase.rpc('due_push_subscriptions', { p_slot: new Date(tick).toISOString() })
  if (error) {
    console.warn('[Minasoko] due subscriptions query failed:', error.message)
    return NextResponse.json({ error: 'query failed' }, { status: 500 })
  }

  const subscriptions = (data ?? []) as StoredSubscription[]
  if (subscriptions.length === 0) {
    return NextResponse.json({ ok: true, tick: new Date(tick).toISOString(), sent: 0, gone: 0, failed: 0 })
  }

  const slot = nextDiveStartFrom(now)

  // 海は全員共通なので、天気は 1 回だけ取る
  const weather = await fetchSlotWeather(req.nextUrl.origin, slot)

  let sent = 0
  let gone = 0
  let failed = 0
  await Promise.all(subscriptions.map(async (subscription) => {
    const result = await deliver(subscription, reminderMessage(slot, subscription.time_zone, weather))
    if (result === 'sent') {
      sent += 1
      await supabase
        .from('push_subscriptions')
        .update({ last_sent_on: dateIn(tick, subscription.time_zone) })
        .eq('endpoint', subscription.endpoint)
    } else if (result === 'gone') {
      gone += 1
      await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
    } else {
      failed += 1
    }
  }))

  return NextResponse.json({ ok: true, tick: new Date(tick).toISOString(), slot: new Date(slot).toISOString(), sent, gone, failed })
}
