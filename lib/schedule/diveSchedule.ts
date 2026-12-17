import type { FathomPort } from '@/lib/scene/ports'
import { seaForDive } from '@/lib/schedule/moonSea'

// 定時潜航：毎時 :00 と :30 に全員で潜り始める（25 分潜航 + 5 分浮上）。
// 全員が同じ時計から計算するので、同期のためのサーバーは要らない。
export const SCHEDULED_DIVE_MS = 25 * 60 * 1000
export const SCHEDULED_BREAK_MS = 5 * 60 * 1000
const SLOT_MS = SCHEDULED_DIVE_MS + SCHEDULED_BREAK_MS
const HOUR_MS = 60 * 60 * 1000

export type SchedulePhase = 'diving' | 'surfacing'

export type ScheduleState = {
  phase: SchedulePhase
  /** 今のフェーズに入ってからの経過 ms */
  elapsedInPhase: number
  /** 今のフェーズが終わるまでの ms */
  remainingInPhase: number
  /** 潜航中ならその潜航の開始時刻、浮上中なら次の潜航の開始時刻 */
  diveStartsAt: number
  /** diveStartsAt の潜航で潜る海（目印の港）。全員共通 */
  port: FathomPort
  /** その潜航で潜る点（沖の公海） */
  point: { lat: number; lon: number }
  /** その点の海底の水深（m） */
  seabedDepth: number
  /** その点が、その海の候補点の何番目か */
  pointIndex: number
  /**
   * いま居る海。潜航中はその潜航の海、休憩中は終えたばかりの潜航の海（休憩は、その海底で過ごす）。
   * startsAt はその潜航の開始時刻
   */
  here: { startsAt: number; port: FathomPort; point: { lat: number; lon: number }; seabedDepth: number; pointIndex: number }
}

/** いま居る海の、いまの水深（m）。潜航中は沈んでいく途中、休憩中は海底 */
export function scheduledDepth(state: ScheduleState): number {
  return state.phase === 'diving' ? sinkingDepth(state.elapsedInPhase, state.seabedDepth) : state.here.seabedDepth
}

// 沈み方：止まった所から始めの 1 分でだんだん速くなり、同じ速さで沈み、
// 最後の 1 分で速さを 0 まで落として、ちょうど diveMs で海底に着く（始めと終わりは同じ形）
// （みんなで潜るときは 25 分。ひとりで潜るときは、選んだ長さ）
export const START_MS = 60 * 1000
export const LANDING_MS = 60 * 1000

/** 途中の一定の速さ（m/ms）。始めと終わりの 1 分は、その半分ずつ進む */
function cruiseSpeed(seabedDepth: number, diveMs: number): number {
  return seabedDepth / (diveMs - START_MS / 2 - LANDING_MS / 2)
}

export function sinkingDepth(elapsedMs: number, seabedDepth: number, diveMs: number = SCHEDULED_DIVE_MS): number {
  const t = Math.max(0, Math.min(diveMs, elapsedMs))
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - LANDING_MS
  if (t <= START_MS) return v * (t * t) / (2 * START_MS)
  if (t <= landingFrom) return v * (START_MS / 2 + (t - START_MS))
  const s = t - landingFrom
  return v * (START_MS / 2 + (landingFrom - START_MS) + s - (s * s) / (2 * LANDING_MS))
}

/** いまの沈む速さ（m/秒）。sinkingDepth を時間で微分したもの。潜る前と、海底に着いたあとは 0 */
export function sinkingSpeed(elapsedMs: number, seabedDepth: number, diveMs: number = SCHEDULED_DIVE_MS): number {
  if (elapsedMs < 0 || elapsedMs >= diveMs) return 0
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - LANDING_MS
  const k = elapsedMs < START_MS ? elapsedMs / START_MS
    : elapsedMs <= landingFrom ? 1
    : 1 - (elapsedMs - landingFrom) / LANDING_MS
  return v * k * 1000
}

// 海は潜航ごとに、潜り始める時刻の月で決まる（lib/schedule/moonSea.ts）

function pick(sea: ReturnType<typeof seaForDive>) {
  return { port: sea.port, point: sea.point, seabedDepth: sea.seabedDepth, pointIndex: sea.pointIndex }
}

export function getScheduleState(now: number = Date.now()): ScheduleState {
  const slotStart = Math.floor(now / SLOT_MS) * SLOT_MS
  const t = now - slotStart

  if (t < SCHEDULED_DIVE_MS) {
    return {
      phase: 'diving',
      elapsedInPhase: t,
      remainingInPhase: SCHEDULED_DIVE_MS - t,
      diveStartsAt: slotStart,
      port: seaForDive(slotStart).port,
      point: seaForDive(slotStart).point,
      seabedDepth: seaForDive(slotStart).seabedDepth,
      pointIndex: seaForDive(slotStart).pointIndex,
      here: { startsAt: slotStart, ...pick(seaForDive(slotStart)) },
    }
  }

  const nextDive = slotStart + SLOT_MS
  return {
    phase: 'surfacing',
    elapsedInPhase: t - SCHEDULED_DIVE_MS,
    remainingInPhase: SLOT_MS - t,
    diveStartsAt: nextDive,
    port: seaForDive(nextDive).port,
    point: seaForDive(nextDive).point,
    seabedDepth: seaForDive(nextDive).seabedDepth,
    pointIndex: seaForDive(nextDive).pointIndex,
    here: { startsAt: slotStart, ...pick(seaForDive(slotStart)) },
  }
}

// みんなの潜航：毎晩 1 回だけを「みんなで集まる時刻」にする。
// 1 日 48 回のどこに来てもよいと、人が少ないうちは誰とも重ならないため。
// 海は、その晩の 22 時に月の出がいちばん近い海になる（同じ海が続く夜もある）
// 時刻を変えるときは、この数字（日本時間、9〜23）だけを変える
export const NIGHTLY_HOUR_JST = 22
const NIGHTLY_START_UTC_MS = (NIGHTLY_HOUR_JST - 9) * HOUR_MS
const DAY_MS = 24 * HOUR_MS

export type NightlyDive = {
  /** before = まだ先、gathering = 開始 5 分前から水面で集合、diving = 潜航中 */
  phase: 'before' | 'gathering' | 'diving'
  startsAt: number
  port: FathomPort
  point: { lat: number; lon: number }
}

export function isNightlyDive(diveStartsAt: number): boolean {
  return diveStartsAt % DAY_MS === NIGHTLY_START_UTC_MS
}

export function getNightlyDive(now: number = Date.now()): NightlyDive {
  const today = Math.floor(now / DAY_MS) * DAY_MS + NIGHTLY_START_UTC_MS
  const startsAt = now < today + SCHEDULED_DIVE_MS ? today : today + DAY_MS
  const phase = now >= startsAt ? 'diving' : startsAt - now <= SCHEDULED_BREAK_MS ? 'gathering' : 'before'
  const sea = seaForDive(startsAt)
  return { phase, startsAt, port: sea.port, point: sea.point }
}

export function formatClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
}
