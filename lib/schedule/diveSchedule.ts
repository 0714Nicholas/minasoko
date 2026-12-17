import type { FathomPort } from '@/lib/scene/ports'
import { seaForDive, type DiveSea } from '@/lib/schedule/moonSea'
import { TIMETABLE_DAYS, TIMETABLE_DAY0 } from '@/lib/schedule/timetableData'

// 時刻表は、海に任せる（docs/rules-draft.md「時間」）。
// 沈む速さは、どの海でも同じ（1 秒に 3 m）。長さは、月が選んだ海の深さで決まる。
// 海底で 5 分休み、休み終わったら、すぐ次の海が出る。毎時 :00 や毎晩 22 時のような、人が決めた時刻は置かない。
// 決まった起点（DIVE_EPOCH）から回を順につなげるので、誰が計算しても、同じ時刻に同じ海になる。サーバーは要らない。

/** 途中の沈む速さ（m/秒）。作り手が決めた値 */
export const SINK_SPEED_M_S = 3
/** 始めの 1 分はだんだん速く、最後の 1 分はだんだん遅く（浅い海では、潜る時間の半分ずつ） */
export const RAMP_MS = 60 * 1000
/** 海底で休む長さ。作り手が決めた値 */
export const REST_MS = 5 * 60 * 1000
/** 時刻表の起点（最初の回が始まった時刻）：2026-12-17 0:00 UTC。作り手が決めた値 */
export const DIVE_EPOCH = Date.UTC(2026, 11, 17)
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * その海の深さで、海底に着くまでの長さ（ms、1 秒単位に丸める）。
 * 始めと終わりの 1 分は、途中の速さの半分ずつ進むので、深さ ÷ 3 m/s ＋ 1 分。
 * 180 m より浅い海では、その 2 分のうちに着いてしまうので、前半で速くなり後半で遅くなる形にする（いちばん速いときで 3 m/s）
 */
export function diveLengthMs(seabedDepth: number): number {
  const rampDepth = SINK_SPEED_M_S * (RAMP_MS / 1000) // 180 m
  const sec = seabedDepth >= rampDepth
    ? seabedDepth / SINK_SPEED_M_S + RAMP_MS / 1000
    : (2 * seabedDepth) / SINK_SPEED_M_S
  return Math.max(1, Math.round(sec)) * 1000
}

/** 始めと終わりの、速さが変わっていく長さ（ふつうは 1 分。浅い海では潜る時間の半分） */
export function rampMs(diveMs: number): number {
  return Math.min(RAMP_MS, diveMs / 2)
}

/** 途中の一定の速さ（m/ms）。始めと終わりは、その半分ずつ進む */
function cruiseSpeed(seabedDepth: number, diveMs: number): number {
  return seabedDepth / (diveMs - rampMs(diveMs))
}

// 沈み方：止まった所から始めの 1 分でだんだん速くなり、同じ速さで沈み、
// 最後の 1 分で速さを 0 まで落として、ちょうど diveMs で海底に着く（始めと終わりは同じ形）
export function sinkingDepth(elapsedMs: number, seabedDepth: number, diveMs: number): number {
  const t = Math.max(0, Math.min(diveMs, elapsedMs))
  const r = rampMs(diveMs)
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - r
  if (t <= r) return v * (t * t) / (2 * r)
  if (t <= landingFrom) return v * (r / 2 + (t - r))
  const s = t - landingFrom
  return v * (r / 2 + (landingFrom - r) + s - (s * s) / (2 * r))
}

/** いまの沈む速さ（m/秒）。sinkingDepth を時間で微分したもの。潜る前と、海底に着いたあとは 0 */
export function sinkingSpeed(elapsedMs: number, seabedDepth: number, diveMs: number): number {
  if (elapsedMs < 0 || elapsedMs >= diveMs) return 0
  const r = rampMs(diveMs)
  const v = cruiseSpeed(seabedDepth, diveMs)
  const landingFrom = diveMs - r
  const k = elapsedMs < r ? elapsedMs / r
    : elapsedMs <= landingFrom ? 1
    : 1 - (elapsedMs - landingFrom) / r
  return v * k * 1000
}

/** 最後の、だんだん遅くなるあいだの進み具合 0..1（見ている向きを、真下から前へ上げていく） */
export function landingProgress(elapsedMs: number, diveMs: number): number {
  const r = rampMs(diveMs)
  return Math.min(1, Math.max(0, (elapsedMs - (diveMs - r)) / r))
}

// ---------------------------------------------------------------------------
// 回のつながり
// ---------------------------------------------------------------------------

// 同じ時刻の海は何度も聞かれるので、覚えておく（1 回の計算に数ミリ秒かかる）
const seaCache = new Map<number, DiveSea>()
function seaAt(startMs: number): DiveSea {
  let sea = seaCache.get(startMs)
  if (!sea) {
    sea = seaForDive(startMs)
    if (seaCache.size > 512) seaCache.clear()
    seaCache.set(startMs, sea)
  }
  return sea
}

/** その回の長さ（潜る時間 ＋ 休み） */
function slotMs(startMs: number): number {
  return diveLengthMs(seaAt(startMs).seabedDepth) + REST_MS
}

/**
 * from の回から順にたどって、t を含む回の始まりを返す（from ≤ t）。
 * 起点からの答えと、表（timetableData.ts）を使った答えは同じになる（scripts/make-timetable.mjs で確かめる）
 */
export function walkChain(from: number, t: number): number {
  let start = from
  for (;;) {
    const next = start + slotMs(start)
    if (next > t) return start
    start = next
  }
}

/** UTC の各日の 0 時に、どの回の途中か（表があれば表から、なければ一つ前の日からたどる） */
function dayAnchor(day: number): number {
  const midnight = DIVE_EPOCH + day * DAY_MS
  const i = day - TIMETABLE_DAY0
  if (i >= 0 && i < TIMETABLE_DAYS.length) return midnight - TIMETABLE_DAYS[i] * 1000
  // 表が切れたあと（作り直しが要る）。最後の行からたどる。遅いが、答えは同じ
  if (i >= TIMETABLE_DAYS.length && TIMETABLE_DAYS.length > 0) {
    const lastDay = TIMETABLE_DAY0 + TIMETABLE_DAYS.length - 1
    return walkChain(DIVE_EPOCH + lastDay * DAY_MS - TIMETABLE_DAYS[TIMETABLE_DAYS.length - 1] * 1000, midnight)
  }
  return walkChain(DIVE_EPOCH, Math.max(DIVE_EPOCH, midnight))
}

// いちばん最近に求めた回。毎秒聞かれても、ほとんどの場合はここから答える
let lastStart: number | null = null

/** 時刻 t を含む回（潜航＋休み）の始まり */
export function slotStartAt(t: number): number {
  if (t < DIVE_EPOCH) return DIVE_EPOCH
  if (lastStart != null && lastStart <= t) {
    // 同じ回か、その少し先なら、そこからたどる
    const start = lastStart
    if (t - start < 2 * DAY_MS) {
      lastStart = walkChain(start, t)
      return lastStart
    }
  }
  const day = Math.floor((t - DIVE_EPOCH) / DAY_MS)
  lastStart = walkChain(dayAnchor(day), t)
  return lastStart
}

// ---------------------------------------------------------------------------
// いまの様子
// ---------------------------------------------------------------------------

export type SchedulePhase = 'diving' | 'surfacing'

type Sea = { startsAt: number; port: FathomPort; point: { lat: number; lon: number }; seabedDepth: number; pointIndex: number; diveMs: number }

export type ScheduleState = {
  phase: SchedulePhase
  /** 今のフェーズに入ってからの経過 ms */
  elapsedInPhase: number
  /** 今のフェーズが終わるまでの ms */
  remainingInPhase: number
  /** 潜航中ならその潜航の開始時刻、休み中なら次の潜航の開始時刻 */
  diveStartsAt: number
  /** diveStartsAt の潜航で潜る海（目印の港）。全員共通 */
  port: FathomPort
  /** その潜航で潜る点（沖の公海） */
  point: { lat: number; lon: number }
  /** その点の海底の水深（m） */
  seabedDepth: number
  /** その点が、その海の候補点の何番目か */
  pointIndex: number
  /** その潜航で、海底に着くまでの長さ */
  diveMs: number
  /**
   * いま居る海。潜航中はその潜航の海、休み中は終えたばかりの潜航の海（休みは、その海底で過ごす）。
   * startsAt はその潜航の開始時刻
   */
  here: Sea
}

function seaInfo(startMs: number): Sea {
  const s = seaAt(startMs)
  return { startsAt: startMs, port: s.port, point: s.point, seabedDepth: s.seabedDepth, pointIndex: s.pointIndex, diveMs: diveLengthMs(s.seabedDepth) }
}

export function getScheduleState(now: number = Date.now()): ScheduleState {
  const start = slotStartAt(now)
  const here = seaInfo(start)
  const t = now - start
  if (t < here.diveMs) {
    return {
      phase: 'diving',
      elapsedInPhase: t,
      remainingInPhase: here.diveMs - t,
      diveStartsAt: start,
      port: here.port, point: here.point, seabedDepth: here.seabedDepth, pointIndex: here.pointIndex, diveMs: here.diveMs,
      here,
    }
  }
  const next = seaInfo(start + here.diveMs + REST_MS)
  return {
    phase: 'surfacing',
    elapsedInPhase: t - here.diveMs,
    remainingInPhase: here.diveMs + REST_MS - t,
    diveStartsAt: next.startsAt,
    port: next.port, point: next.point, seabedDepth: next.seabedDepth, pointIndex: next.pointIndex, diveMs: next.diveMs,
    here,
  }
}

/** いま居る海の、いまの水深（m）。潜航中は沈んでいく途中、休み中は海底 */
export function scheduledDepth(state: ScheduleState): number {
  return state.phase === 'diving' ? sinkingDepth(state.elapsedInPhase, state.seabedDepth, state.diveMs) : state.here.seabedDepth
}

/** 時刻 t か、そのあとに始まる、いちばん早い回の始まり（通知で「次の潜航」を言うときに使う） */
export function nextDiveStartFrom(t: number): number {
  const start = slotStartAt(t)
  return start === t ? start : start + slotMs(start)
}

export function formatClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
}
