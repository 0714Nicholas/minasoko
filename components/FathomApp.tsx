'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DIVE_MOMENT_SECONDS, ENTRY_AT } from '@/components/scene/SurfaceView'
import { emitSeaEvent } from '@/lib/scene/seaEvents'
import { EchoStrip } from '@/components/EchoStrip'
import { DeepSeaCanvas } from '@/components/scene/DeepSeaCanvas'
import { useDeepSeaAudio } from '@/hooks/useDeepSeaAudio'
import {
  useRealtimeLetters,
  type ResonancePulsePayload,
} from '@/hooks/useRealtimeLetters'
import { useWeather } from '@/hooks/useWeather'
import { seaPlace, seaPlaceParts } from '@/lib/scene/seaPlace'
import { seaCondition } from '@/lib/weather/seaCondition'
import { localClock, skyWord, sunPosition } from '@/lib/weather/sun'
import { moonState } from '@/lib/weather/moon'
import { makeCrystalIdentity } from '@/lib/identity/crystalSeed'
import { useFathomDescent } from '@/hooks/useFathomDescent'
import { useFathomMemory } from '@/hooks/useFathomMemory'

import type { FathomPort } from '@/lib/scene/ports'
import { seaForDive } from '@/lib/schedule/moonSea'
import { underwaterLight } from '@/lib/scene/light'
import { loadSeaColour, type SeaColour } from '@/lib/scene/seaColour'
import { pingIntervalMs } from '@/lib/scene/sonar'
import { createRoomId, readRoomFromUrl, roomChannelId, roomInviteUrl, writeRoomToUrl } from '@/lib/room'
import { SITE_NAME } from '@/lib/site'
import { setNowPlaying } from '@/lib/audio/backgroundPlayback'
import {
  SCHEDULED_BREAK_MS,
  SCHEDULED_DIVE_MS,
  formatClockTime,
  getNightlyDive, getScheduleState, isNightlyDive, scheduledDepth, sinkingDepth, sinkingSpeed,
  type ScheduleState, LANDING_MS,
} from '@/lib/schedule/diveSchedule'
import { useDiveSchedule } from '@/hooks/useDiveSchedule'
import { useDiveLog } from '@/hooks/useDiveLog'
import { useDiveNotifications, type NotificationState } from '@/hooks/useDiveNotifications'
import { useOpenedFromPush, usePushReminder } from '@/hooks/usePushReminder'
import { ReminderControl } from '@/components/ReminderControl'
import { PUSH_PUBLIC_KEY, localMinuteOfDay } from '@/lib/push/shared'
import { shareDiveCard, type DiveCardInfo } from '@/lib/share/diveCard'
import { useSelfSeed } from '@/hooks/useSelfSeed'
import { RestoreMemoryModal } from '@/components/auth/RestoreMemoryModal'

const ROOM_ID = process.env.NEXT_PUBLIC_FATHOM_ROOM ?? 'global'
// ひとりで潜る海のダイヤルは、日本から見た方位の順に並べる（回すとソナーの方位線も回る）

// scheduled = 定時潜航（メイン）、それ以外はソロ潜航
export type FathomMode = 'scheduled' | 'first' | 'meditate' | 'focus' | 'sleep'

// ひとりで潜るときに選ぶのは、長さだけ（docs/rules-draft.md「ひとりで潜る」）。
// diveMs で、その海のほんとうの海底に着く（沈み方は、みんなで潜るときと同じ）。
// restMs はそのあと海底で休む時間。null は、終わりを決めずに海底に留まる
const MIN_MS = 60 * 1000
const SOLO_LENGTHS: Record<Exclude<FathomMode, 'scheduled'>, { diveMs: number, restMs: number | null }> = {
  first: { diveMs: 10 * MIN_MS, restMs: null },
  meditate: { diveMs: 25 * MIN_MS, restMs: 5 * MIN_MS },
  focus: { diveMs: 90 * MIN_MS, restMs: 15 * MIN_MS },
  sleep: { diveMs: 60 * MIN_MS, restMs: null },
}
function diveLength(mode: FathomMode): { diveMs: number, restMs: number | null } {
  return mode === 'scheduled' ? { diveMs: SCHEDULED_DIVE_MS, restMs: SCHEDULED_BREAK_MS } : SOLO_LENGTHS[mode]
}
// 休みの最後の 30 秒で暗くなる（みんなで潜るとき：次の海へ。ひとりで潜るとき：入口へ）
const END_FADE_MS = 30 * 1000


// 22:00 →「22時」、22:30 →「22時30分」
function formatHour(ms: number): string {
  const d = new Date(ms)
  return `${d.getHours()}時${d.getMinutes() ? `${d.getMinutes()}分` : ''}`
}

/** 水深の表示（「水深 1,234 m」）。深さだけを見せ、残り時間は見せない */
function formatDepth(meters: number): string {
  return `水深 ${Math.round(meters).toLocaleString('ja-JP')} m`
}

function formatClock(ms: number): string {
  const totalSec = Math.ceil(ms / 1000)
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

const hudStyles = `
  @import url('https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@400;500&display=swap');

  .font-mincho {
    font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", "MS Mincho", serif;
    font-weight: 400;
    letter-spacing: 0.1em;
  }

  .hud-btn {
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.4);
    font-family: monospace;
    font-size: 10px;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    cursor: pointer;
    padding: 4px 8px;
    transition: all 0.3s ease;
    white-space: nowrap;
  }
  .hud-btn:hover {
    color: rgba(255, 255, 255, 1);
    text-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
  }
  .hud-btn:disabled {
    color: rgba(255, 255, 255, 0.1);
    cursor: default;
    text-shadow: none;
  }

  .fathom-logo { 
    position: fixed; top: 32px; left: 0; width: 100%; text-align: center; 
    pointer-events: none; z-index: 100; transition: opacity 2s linear; 
    letter-spacing: 0.7em; text-indent: 0.7em; font-size: 13px; font-weight: 400;
    color: rgba(255,255,255,0.78); font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", serif;
  }
  .hud-bottom-left { position: absolute; bottom: 40px; left: 32px; text-align: left; font-family: monospace; font-size: 10px; letter-spacing: 0.08em; color: rgba(255,255,255,0.5); pointer-events: auto; }
  .hud-top-right { position: absolute; top: 40px; right: 32px; pointer-events: auto; max-width: 300px; display: flex; flex-direction: column; align-items: flex-end; }
  .hud-bottom-right { position: absolute; bottom: 40px; right: 32px; display: flex; flex-direction: column; align-items: flex-end; pointer-events: auto; }

  /* 入口の画面は「説明文 → 操作 → 下の余白」の順に縦へ並べる。
     高さが足りないと下の余白から縮み、それでも足りなければスクロールするので重ならない */
  .landing-stage {
    --landing-gap-xs: 12px;
    --landing-gap-s: 16px;
    --landing-gap-m: 24px;
    --landing-gap-l: 32px;
    position: absolute; top: 0; left: 0; right: 0;
    height: 100vh; height: 100dvh;
    z-index: 50;
    display: flex; flex-direction: column; align-items: center;
    padding-top: 72px;
    overflow-x: hidden; overflow-y: auto; scrollbar-width: none;
    pointer-events: none;
    transition: opacity 1s ease;
  }
  .landing-stage::-webkit-scrollbar { display: none; }
  .landing-stage::after { content: ''; flex: 0 1 18vh; min-height: 16px; }
  .landing-inner {
    pointer-events: auto; display: flex; flex-direction: column; flex-shrink: 0;
    align-items: center; width: 100%; padding: 0 32px; max-width: 460px;
  }

  /* 入口の文字ボタン。雰囲気は保ちつつ、暗い背景で十分に読める濃さにする。
     .hud-btn は潜航中の画面でも使うので、そちらの色は変えない */
  .landing-link { color: rgba(255, 255, 255, 0.72); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }
  .landing-link-quiet { color: rgba(255, 255, 255, 0.58); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }

  .scheduled-status {
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    margin: 16px 0;
  }
  /* 入口：今夜の約束 → いまの海の窓 → 潜る、の順に縦へ並べる */
  .sea-landing { padding: 64px 0 max(20px, env(safe-area-inset-bottom)); }
  .sea-landing::after { content: none; }
  .nightly { flex-shrink: 0; padding: 0 20px; text-align: center; pointer-events: auto; text-shadow: 0 1px 3px rgba(2, 8, 16, 0.75), 0 0 22px rgba(2, 8, 16, 0.85); }
  .phrase { display: inline-block; }
  .nightly-title { font-size: clamp(21px, 2.6vh, 28px); line-height: 1.6; letter-spacing: 0.14em; color: #fff; }
  .nightly-sub { margin-top: 4px; font-size: 13px; color: rgba(255, 255, 255, 0.86); }
  .nightly-reminder { margin-top: 6px; }
  .nightly-reminder .hud-btn, .nightly-reminder .reminder-note { color: rgba(255, 255, 255, 0.78); opacity: 1; }
  /* 窓は 3D 側で描く。ここは場所を空けるだけ */
  .window-slot { flex: 1 1 0; min-height: 130px; width: 100%; max-width: 600px; margin: 14px 0; }
  .sea-landing .landing-inner { gap: 0; }
  .sea-landing .descend-beacon { margin: 18px 0 14px; padding: 14px 44px; text-transform: none; }
  .sea-landing .descend-word { font-size: 20px; letter-spacing: 0.4em; margin-right: -0.4em; }
  .landing-note { font-size: 12px; color: rgba(255, 255, 255, 0.72); text-align: center; }
  .sea-landing .landing-link { margin-top: 14px; font-size: 11px; text-transform: none; }
  /* 仲間の部屋 */
  .room-badge { display: inline-block; margin-bottom: 8px; padding: 2px 14px; border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 999px; font-size: 11px; letter-spacing: 0.24em; color: rgba(255, 255, 255, 0.92); }
  .landing-links { display: flex; justify-content: center; flex-wrap: wrap; column-gap: 22px; }
  .data-credit { margin: 12px 0 0; font-size: 10px; letter-spacing: 0.04em; color: rgba(255, 255, 255, 0.58); text-shadow: 0 0 6px rgba(2, 5, 10, 0.9); }
  .data-credit a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  /* 狭い画面では、出典ごとに行を分ける（途中で折り返さない） */
  .data-credit span { white-space: nowrap; }
  .invite-note { margin-top: 8px; max-width: 320px; font-size: 11px; line-height: 1.6; text-align: center; color: rgba(255, 255, 255, 0.9); word-break: break-all; }
  .sea-caption-main { font-size: 18px; line-height: 1.6; color: rgba(255, 255, 255, 0.95); }
  .sea-caption-sub { display: flex; flex-wrap: wrap; justify-content: center; column-gap: 1.4em; margin-top: 2px; font-size: 12px; color: rgba(255, 255, 255, 0.68); }
  .hud-top-right .sea-caption-main { font-size: 14px; opacity: 0.85; }
  .hud-top-right .sea-caption-sub { justify-content: flex-end; font-size: 11px; }
  /* 浮上画面の「この潜航を残す」 */
  .dive-share { display: flex; flex-direction: column; align-items: center; gap: 6px; margin-top: 22px; }
  /* 「潜る」と同じく、枠も面もない、ことばだけ */
  .dive-share-main {
    padding: 9px 26px; border: none; background: none; color: rgba(236, 236, 236, 0.82);
    font: inherit; font-size: 13px; letter-spacing: 0.16em; cursor: pointer; transition: color 0.3s ease;
  }
  .dive-share-main:hover { color: rgba(255, 255, 255, 1); }
  .dive-share-status { min-height: 1.6em; font-size: 11px; color: rgba(255, 255, 255, 0.55); }
  .hud-presence { margin-top: 8px; font-size: 12px; color: rgba(255, 255, 255, 0.85); }
  .scheduled-clock {
    font-family: 'Shippori Mincho', "Noto Serif JP", "Yu Mincho", serif; font-size: 16px; letter-spacing: 0.1em;
    color: rgba(255, 255, 255, 0.9);
  }
  .scheduled-count { font-size: 12px; letter-spacing: 0.1em; color: rgba(255, 255, 255, 0.8); }
  /* 入口の画面では、ボタンを下にずらさず文章の流れの中に置く（ずらすと下のボタンに重なる） */
  .descend-beacon.in-flow { transform: none; }
  .descend-beacon.in-flow:hover { transform: translateY(-1px); }
  .descend-beacon.in-flow.is-leaving { transform: translateY(8px); }


  /* ひとりで潜るときの、長さの選択。4 つが 1 行に収まるようにする */
  .mode-selector { width: 100%; margin-bottom: var(--landing-gap-m); display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .mode-chips { display: flex; justify-content: center; gap: 8px; }
  .mode-chip { padding: 8px 12px; font-size: 13px; letter-spacing: 0.04em; }
  .mode-note { font-size: 11px; line-height: 1.6; color: rgba(255, 255, 255, 0.68); text-align: center; }
  @media (max-width: 560px) {
    .mode-chips { gap: 6px; }
    .mode-chip { padding: 8px 9px; font-size: 12px; letter-spacing: 0.02em; }
  }

  /* 画面の中央に出す文章。横向きの短い画面では行間を詰めて、ロゴに触れないようにする */
  .surface-panel {
    position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%);
    text-align: center; width: 100%;
  }
  .surface-panel.is-lower { top: 42%; }
  .surface-panel-text { font-size: 15px; line-height: 2.6; text-wrap: balance; }

  /* 毎日の潜航通知の設定 */
  .reminder { display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .reminder .hud-btn { text-transform: none; letter-spacing: 0.1em; font-size: 11px; }
  .reminder .reminder-sub { font-size: 10px; }
  .reminder-picker { display: flex; align-items: center; justify-content: center; gap: 6px; }
  .reminder-picker .hud-btn { min-width: 32px; min-height: 32px; font-size: 14px; }
  .reminder-time { font-family: 'Shippori Mincho', "Noto Serif JP", serif; font-size: 15px; letter-spacing: 0.1em; color: rgba(255, 255, 255, 0.85); }
  .reminder-status { font-size: 11px; letter-spacing: 0.08em; color: rgba(255, 255, 255, 0.85); }
  .reminder-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
  .reminder-note { font-size: 10px; opacity: 0.62; letter-spacing: 0.08em; text-align: center; line-height: 1.8; }
  .reminder-message { font-size: 10px; opacity: 0.7; letter-spacing: 0.06em; text-align: center; max-width: 280px; line-height: 1.7; }

  .echo-strip { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 4px 10px; color: rgba(255, 255, 255, 0.85); margin-top: -2px; }
  .echo-strip canvas { display: block; }
  .echo-strip-range { font-size: 10px; letter-spacing: 0.08em; color: rgba(255, 255, 255, 0.6); white-space: nowrap; }
  .hud-clock {
    display: block; padding: 0; margin-bottom: 8px;
    font-size: 13px; letter-spacing: 0.12em; text-transform: none;
    color: rgba(255, 255, 255, 0.85);
  }



  @media (max-width: 768px) {
    .fathom-logo { font-size: 14px; top: 16px; }
    .landing-stage { padding-top: 48px; }
    .hud-top-right { top: 60px; right: 16px; font-size: 8px; max-width: 70vw; }
    .hud-bottom-left { bottom: 130px; left: 16px; font-size: 8px; max-width: 45vw; }
    .hud-bottom-right { bottom: 130px; right: 16px; font-size: 8px; max-width: 45vw; }
    .hud-btn { padding: 4px; font-size: 9px; letter-spacing: 0.1em; }
    .hud-btn.hud-clock { padding: 0; font-size: 12px; }
  }

  /* スマホのブラウザー（ツールバーが出ている iPhone など）では、操作のあいだの余白を少し詰める */
  @media (max-height: 760px) {
    .landing-stage {
      --landing-gap-m: 16px;
      --landing-gap-l: 20px;
    }
  }

  /* 高さが足りない画面では、余白と文字を詰めて収める */
  @media (max-height: 620px) {
    .fathom-logo { top: 16px; }
    .landing-stage {
      --landing-gap-xs: 8px;
      --landing-gap-s: 6px;
      --landing-gap-m: 10px;
      --landing-gap-l: 12px;
      padding-top: 44px;
    }
    .landing-stage::after { min-height: 10px; }
    .scheduled-status { gap: 4px; margin: 8px 0; }
    .sea-landing { padding-top: 42px; padding-bottom: 10px; }
    .nightly-title { font-size: 18px; line-height: 1.4; }
    .nightly-sub, .landing-note { font-size: 11px; }
    .window-slot { min-height: 110px; margin: 6px 0; }
    .sea-caption-main { font-size: 15px; }
    .sea-landing .descend-beacon { margin: 10px 0 8px; padding: 10px 36px; }
    .sea-landing .landing-link { margin-top: 4px; }
    .data-credit { margin-top: 6px; }
  }

  /* 横向きの短い画面では、操作を左右の2列に分ける */
  @media (max-height: 500px) and (orientation: landscape) {
    .landing-stage { padding-top: 36px; }
    .landing-inner { flex-direction: row; justify-content: center; gap: 40px; max-width: 760px; }
    .sea-landing { display: grid; grid-template-columns: 1fr minmax(150px, 34vw) 1fr; align-items: center; padding: 34px 16px 10px; }
    .sea-landing .window-slot { height: 100%; margin: 0; }
    .sea-landing .landing-inner { flex-direction: column; padding: 0; }
    .sea-landing .sea-caption-main { font-size: 13px; letter-spacing: 0.04em; }

    /* 潜航中は、上下の表示がぶつからないよう四隅に寄せる */
    .hud-top-right { top: 12px; right: 16px; }
    .hud-bottom-left { bottom: 14px; left: 16px; }
    .hud-bottom-right { bottom: 12px; right: 16px; }
    .surface-panel, .surface-panel.is-lower { top: 52%; }
    .surface-panel-text { font-size: 13px; line-height: 1.8; }
  }

`

function EdgeResonanceOverlay({ ripples }: { ripples: { id: number, pan: number }[] }) {
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 40, overflow: 'hidden' }}>
      {ripples.map(r => {
        const leftPos = 50 + (r.pan * 60)
        return (
          <div
            key={r.id}
            style={{
              position: 'absolute',
              top: '50%',
              left: `${leftPos}%`,
              width: '40vw',
              height: '80vh',
              transform: 'translate(-50%, -50%)',
              background: 'radial-gradient(ellipse at center, rgba(255, 255, 255,0.15) 0%, rgba(255, 255, 255,0) 60%)',
              mixBlendMode: 'screen',
              animation: 'edge-glow 3s cubic-bezier(0.1, 0.8, 0.2, 1) forwards'
            }}
          />
        )
      })}
      <style>{`
        @keyframes edge-glow {
          0% { opacity: 0; transform: translate(-50%, -50%) scale(0.8); }
          15% { opacity: 1; transform: translate(-50%, -50%) scale(1.1); filter: brightness(1.2); }
          100% { opacity: 0; transform: translate(-50%, -50%) scale(1.3); }
        }
      `}</style>
    </div>
  )
}

function visibilityClass(settled: boolean, stagger?: 1 | 2 | 3 | 4 | 5 | 6): string {
  const base = settled ? 'ui-revealed' : 'ui-veiled'
  const staggerCls = stagger ? `ui-stagger-${stagger}` : ''
  return [base, staggerCls].filter(Boolean).join(' ')
}

function ModeSelector({ current, onSelect }: { current: FathomMode, onSelect: (m: FathomMode) => void }) {
  const modes: { value: FathomMode; label: string; note: string }[] = [
    { value: 'first', label: 'まず10分', note: '10分で海底へ。着いたら小さな合図。そのまま、好きなだけ。' },
    { value: 'meditate', label: '瞑想 25分', note: '25分で海底へ。5分休んで、終わる。' },
    { value: 'focus', label: '集中 90分', note: '90分で海底へ。15分休んで、終わる。' },
    { value: 'sleep', label: '睡眠 60分', note: '60分で海底へ。音は、そのあとも続きます。' },
  ]
  return (
    <div className="mode-selector">
      <div className="mode-chips">
        {modes.map((m) => {
          const isActive = current === m.value
          return (
            <button
              key={m.value}
              type="button"
              className="mode-chip font-mincho"
              aria-pressed={isActive}
              onClick={() => onSelect(m.value)}
              style={{
                // 枠も背景も置かない。選んでいる長さだけ、ことばが明るく、下に細い線が付く
                border: 'none',
                background: 'none',
                color: isActive ? '#fff' : 'rgba(255,255,255,0.55)',
                textDecoration: isActive ? 'underline' : 'none',
                textUnderlineOffset: '6px',
                textDecorationThickness: '1px',
                textShadow: '0 1px 8px rgba(0,0,0,0.5)',
                transition: 'color 0.3s ease',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {m.label}
            </button>
          )
        })}
      </div>
      {/* 狭い画面でも、ことばの途中では折り返さない（「。」のあとでだけ折り返す） */}
      <div className="mode-note font-mincho">
        {(modes.find((m) => m.value === current)?.note ?? '').split(/(?<=。)/).map((phrase, i) => <span key={i} className="phrase">{phrase}</span>)}
      </div>
    </div>
  )
}

function diveCountLabel(phase: ScheduleState['phase'], others: number): string {
  if (phase === 'diving') return others > 0 ? `いま ${others}人が潜航中` : 'いまは貸し切りの海'
  return others > 0 ? `水面で ${others}人が待機中` : 'まだ誰もいない水面。最初のひとりに。'
}

type SeaCaption = { word: string, sky: string, clock: string, windSpeed: number, temp: number }

// 見えている海の説明。数字より先に、ことばで伝える（入口の画面では、ことばだけ）
// 海の名前を、折り返してよい所（「与那国から」のあと）で分けて書く
function SeaPlaceText({ parts, after = '' }: { parts: [string, string], after?: string }) {
  return <><span className="phrase">{parts[0]}</span><span className="phrase">{parts[1]}{after}</span></>
}

function SeaCaptionText({ place, sea, align = 'center', numbers = true }: { place: [string, string] | string, sea: SeaCaption | null, align?: 'center' | 'right', numbers?: boolean }) {
  const parts: [string, string] = typeof place === 'string' ? ['', place] : place
  return (
    <div className="sea-caption font-mincho" style={{ textAlign: align }}>
      <div className="sea-caption-main">{sea ? <><SeaPlaceText parts={parts} after="は、" /><span className="phrase">いま{sea.word}。</span></> : <SeaPlaceText parts={parts} />}</div>
      {numbers ? <div className="sea-caption-sub">
        {sea
          ? <><span>現地 {sea.clock}　{sea.sky}</span><span>風 {Math.round(sea.windSpeed)}m　{Math.round(sea.temp)}℃</span></>
          : <span aria-hidden="true">&nbsp;</span>}
      </div> : null}
    </div>
  )
}

// データの出典（それぞれの利用条件で、見える場所に出すことが求められている）
function DataCredit() {
  return (
        <p className="data-credit">
          {/* 天気の出典（OpenWeather の利用条件で、見える場所に出すことが求められている） */}
          <span>
            Weather data © <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">OpenWeather</a>
            {' · '}
            <a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noopener noreferrer">ODbL</a>
          </span>
          {/* 海底の出典（GEBCO の利用条件で、出典を示すことが求められている） */}
          {' · '}
          <span>Seabed: <a href="https://www.gebco.net/" target="_blank" rel="noopener noreferrer">GEBCO 2026 Grid</a></span>
          {/* 公海の範囲の出典（CC BY 4.0 の条件で、出典と利用条件を示す） */}
          {' · '}
          <span>
            High seas: <a href="https://www.marineregions.org/" target="_blank" rel="noopener noreferrer">Marine Regions</a>
            {' '}
            (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)
          </span>
          {/* 海の色の出典（ESA Ocean Colour CCI） */}
          {' · '}
          <span>Ocean colour: <a href="https://climate.esa.int/en/projects/ocean-colour/" target="_blank" rel="noopener noreferrer">ESA OC-CCI v6.0</a></span>
          {/* 月の表面の明るさの出典（NASA SVS、LRO のカメラ） */}
          {' · '}
          <span>Moon: <a href="https://svs.gsfc.nasa.gov/4720" target="_blank" rel="noopener noreferrer">NASA SVS / LROC</a></span>
        </p>
  )
}

// 定時潜航の入口（ランディングの既定画面）。画面いっぱいに、いま潜っている回の海の海面を見せる。
// ことばは 3 つだけ：いまの海、今夜の約束、潜る
function ScheduledDiveStage({ schedule, sea, othersDiving, othersWaiting, notifyToggle, onJoin, onSolo, isLeaving, inRoom, inviteNote, onInvite, onLeaveRoom }: {
  schedule: ScheduleState
  sea: SeaCaption | null
  othersDiving: number
  othersWaiting: number
  notifyToggle: React.ReactNode
  onJoin: () => void
  onSolo: () => void
  isLeaving: boolean
  /** 招待リンクで集まった、仲間だけの部屋にいる */
  inRoom: boolean
  inviteNote: string | null
  onInvite: () => void
  onLeaveRoom: () => void
}) {
  const isDiving = schedule.phase === 'diving'
  const together = inRoom ? '仲間と' : 'みんなで'
  const others = isDiving ? othersDiving : othersWaiting
  // schedule が 1 秒ごとに変わるので、描画のたびに計算し直せばよい
  const now = Date.now()
  const nightly = getNightlyDive(now)
  const isNightly = nightly.phase !== 'before'
  const isToday = new Date(nightly.startsAt).toDateString() === new Date(now).toDateString()
  const startsAt = formatHour(nightly.startsAt)
  const tonight = seaPlaceParts(nightly.port, nightly.point)

  return (
    <div aria-hidden={isLeaving} className="landing-stage sea-landing" style={{ opacity: isLeaving ? 0 : 1 }}>
      <div className="nightly font-mincho">
        {inRoom ? <div className="room-badge">仲間の部屋</div> : null}
        {/* 5 分前からは、それだけを言う */}
        {nightly.phase === 'gathering' ? (
          <div className="nightly-title"><span className="phrase">まもなく、</span><SeaPlaceText parts={tonight} after="へ。" /></div>
        ) : (
          <>
            <SeaCaptionText place={seaPlaceParts(schedule.port, schedule.point)} sea={sea} numbers={false} />
            <div className="nightly-sub">
              {nightly.phase === 'diving'
                ? <><span className="phrase">いま、{together}</span><SeaPlaceText parts={tonight} after="に潜っています。" /></>
                : <><span className="phrase">{isToday ? '今夜' : '明日の夜'}{startsAt}、</span><SeaPlaceText parts={tonight} after="へ。" /><span className="phrase">月が昇る。</span></>}
            </div>
          </>
        )}
      </div>

      {/* 海面が見える場所（何も置かない） */}
      <div className="window-slot" aria-hidden="true" />

      <div className="landing-inner">
        <button
          type="button"
          className={`descend-beacon in-flow ${isLeaving ? 'is-leaving' : ''}`}
          onClick={onJoin}
          disabled={isLeaving}
        >
          <span className="descend-word font-mincho">{isDiving ? '潜る' : '水面で待つ'}</span>
        </button>
        <div className="landing-note font-mincho">
          {isDiving
            ? `みんなは、いま${formatDepth(scheduledDepth(schedule))}。`
            : `${formatClock(schedule.remainingInPhase)} 後に、次の25分が始まります`}
          {isNightly ? `　${diveCountLabel(schedule.phase, others)}` : others > 0 ? `　いま ${others}人` : ''}
        </div>
        {/* 招待リンクを知っている人だけが、同じ潜航に集まる。名前もチャットもなく、見えるのは人数だけ */}
        <div className="landing-links">
          <button type="button" className="hud-btn landing-link" onClick={onInvite} disabled={isLeaving}>
            <span className="font-mincho">{inRoom ? '仲間をもう一度誘う' : '仲間を誘って潜る'}</span>
          </button>
          {inRoom ? (
            <button type="button" className="hud-btn landing-link" onClick={onLeaveRoom} disabled={isLeaving}>
              <span className="font-mincho">みんなの海へ</span>
            </button>
          ) : null}
        </div>
        {inviteNote ? <div className="invite-note font-mincho" role="status">{inviteNote}</div> : null}
        <div className="landing-links">
          <button type="button" className="hud-btn landing-link" onClick={onSolo} disabled={isLeaving}>
            <span className="font-mincho">ひとりで潜る</span>
          </button>
          <span className="landing-link nightly-reminder">{notifyToggle}</span>
          <a className="hud-btn landing-link" href="/rules"><span className="font-mincho">決まり</span></a>
        </div>
        <DataCredit />
      </div>
    </div>
  )
}

// ひとりで潜る入口。後ろには、いま潜れば行く海の海面が見える。
// 海は、みんなで潜るときと同じ決まり（月の出がいちばん近い海）で決まる。選ぶのは長さだけ
function SoloDiveStage({ port, point, seaWord, moonriseOffsetMin, onDescend, onOpenRestore, onBack, isLeaving }: {
  port: FathomPort
  /** 潜る点 */
  point: { lat: number; lon: number }
  /** その点のいまの海（みんなで潜る入口と同じ決まりのことば）。新しい天気を受け取るまでは null */
  seaWord: string | null
  /** その点の月の出が、いまの何分前（-）・何分後（+）か */
  moonriseOffsetMin: number | null
  onDescend: (mode: FathomMode) => void
  onOpenRestore: () => void
  onBack: () => void
  isLeaving: boolean
}) {
  const [mode, setMode] = useState<FathomMode>('first')
  const moonWord = moonriseOffsetMin == null ? null : moonriseOffsetMin >= 0 ? '月が昇る。' : '月が昇ったところ。'
  return (
    <div aria-hidden={isLeaving} className="landing-stage sea-landing" style={{ opacity: isLeaving ? 0 : 1 }}>
      <div className="nightly font-mincho">
        <div className="nightly-title">
          <span className="phrase">いまなら、</span><SeaPlaceText parts={seaPlaceParts(port, point)} after="へ。" />
        </div>
        {seaWord || moonWord ? (
          <div className="nightly-sub">
            {seaWord ? <span className="phrase">いま{seaWord}。</span> : null}
            {moonWord ? <span className="phrase">{moonWord}</span> : null}
          </div>
        ) : null}
      </div>

      {/* 海面が見える場所（何も置かない） */}
      <div className="window-slot" aria-hidden="true" />

      <div className="landing-inner">
        <ModeSelector current={mode} onSelect={setMode} />
        <button
          type="button"
          className={`descend-beacon in-flow ${isLeaving ? 'is-leaving' : ''}`}
          onClick={() => onDescend(mode)}
          disabled={isLeaving}
        >
          <span className="descend-word font-mincho">潜る</span>
        </button>
        <div className="landing-links">
          <button type="button" className="hud-btn landing-link" onClick={onBack} disabled={isLeaving}>
            <span className="font-mincho">みんなで潜る</span>
          </button>
          <button type="button" className="hud-btn landing-link" onClick={onOpenRestore} disabled={isLeaving}>
            <span className="font-mincho">かつての座標から潜る</span>
          </button>
          <a className="hud-btn landing-link" href="/rules"><span className="font-mincho">決まり</span></a>
        </div>
        <DataCredit />
      </div>
    </div>
  )
}

const MODE_LABELS: Record<FathomMode, string> = {
  scheduled: '定時潜航',
  first: 'ひとり潜航',
  meditate: '瞑想',
  focus: '集中',
  sleep: '睡眠',
}

// 浮上画面の「記録を残す・シェアする」
// 浮上画面の「この潜航を残す」。スマホでは共有シート（X や Instagram もここから）、PC ではカードを保存する
function DiveShareActions({ info }: { info: DiveCardInfo }) {
  const [status, setStatus] = useState<string | null>(null)
  return (
    <div className="dive-share font-mincho">
      <button
        type="button"
        className="dive-share-main"
        onClick={async () => {
          const result = await shareDiveCard(info)
          setStatus(result === 'downloaded' ? '潜航カードを保存しました' : result === 'shared' ? '残しました' : null)
        }}
      >
        この潜航を残す
      </button>
      <div className="dive-share-status" aria-live="polite">{status ?? ''}</div>
    </div>
  )
}

function NotifyToggle({ state, onEnable, onDisable }: {
  state: NotificationState
  onEnable: () => void
  onDisable: () => void
}) {
  // 通知を断られている人には、何も出さない（ここからは設定を変えられないので、知らせても雑音になる）
  if (state === 'unsupported' || state === 'blocked') return null
  return (
    <button
      type="button"
      className={`hud-btn ${state === 'on' ? 'landing-link' : 'landing-link-quiet'}`}
      onClick={state === 'on' ? onDisable : onEnable}
      aria-pressed={state === 'on'}
      style={{ textTransform: 'none', letterSpacing: '0.1em', fontSize: 11 }}
    >
      <span className="font-mincho">
        {state === 'on' ? '[ 潜航の通知：オン ]' : '[ 潜航の開始を通知する ]'}
      </span>
    </button>
  )
}

export function FathomApp() {
  const [progress, setProgress] = useState(0)
  const [fathomMode, setFathomMode] = useState<FathomMode>('focus')
  
  const [sessionPhase, setSessionPhase] = useState<'diving' | 'interval' | 'completed'>('diving')
  const sessionPhaseRef = useRef<'diving' | 'interval' | 'completed'>('diving')
  
  const [resonancePulse, setResonancePulse] = useState(0)
  const [resonanceEnergy, setResonanceEnergy] = useState(0.14)


  const [hasDescended, setHasDescended] = useState(false)
  const [beaconLeaving, setBeaconLeaving] = useState(false)
  const [beaconMounted, setBeaconMounted] = useState(true)


  const [ripples, setRipples] = useState<{id: number, pan: number}[]>([])

  const [elapsedMs, setElapsedMs] = useState(0)

  // 定時潜航
  const [landingView, setLandingView] = useState<'scheduled' | 'solo'>('scheduled')
  // 招待リンク（?room=）で集まった、仲間だけの部屋。読み込み直しても同じ部屋に戻れる
  const [roomId, setRoomId] = useState<string | null>(null)
  const [inviteNote, setInviteNote] = useState<string | null>(null)
  useEffect(() => { setRoomId(readRoomFromUrl()) }, [])
  useEffect(() => {
    if (!inviteNote) return
    const id = window.setTimeout(() => setInviteNote(null), 4000)
    return () => window.clearTimeout(id)
  }, [inviteNote])

  // 仲間を誘う：部屋がなければ作り、スマホは共有シート、PC はリンクをコピーする
  const handleInvite = useCallback(async () => {
    const id = roomId ?? createRoomId()
    if (!roomId) { writeRoomToUrl(id); setRoomId(id) }
    const url = roomInviteUrl(id)
    const text = '一緒に潜ろう。同じ海で、同じ音を聞きながら25分。'
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: SITE_NAME, text, url }); return } catch (e) {
        if ((e as Error).name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(text + '\n' + url)
      setInviteNote('招待リンクをコピーしました。LINE などに貼って送ってください')
    } catch {
      setInviteNote(url)
    }
  }, [roomId])

  const handleLeaveRoom = useCallback(() => {
    writeRoomToUrl(null)
    setRoomId(null)
    setInviteNote(null)
  }, [])
  const [scheduledWaiting, setScheduledWaiting] = useState(false)
  const [lastDiveCount, setLastDiveCount] = useState(1)
  const maxDiversRef = useRef(1)

  const { seed: selfId, isLoading: isSeedLoading, restoreSeed } = useSelfSeed()
  const [showRestoreModal, setShowRestoreModal] = useState(false)

  const identity = useMemo(() => {
    if (!selfId) return makeCrystalIdentity('fathom-loading-seed')
    return makeCrystalIdentity(selfId)
  }, [selfId])

  const descentCtl = useFathomDescent({ durationMs: 8000 })
  const { descent, phase, begin: beginDescent } = descentCtl
  const settled = descent >= 1

  // 定時潜航では、その時間の海（全員共通）の天気を聴く
  const scheduleActive = fathomMode === 'scheduled' || (beaconMounted && landingView === 'scheduled')
  const schedule = useDiveSchedule(scheduleActive)
  // 定時潜航の休憩は、潜り終えた海の海底で過ごす。そのあいだは、次の海ではなく、いま居る海のまま
  const restingOnSeabed = fathomMode === 'scheduled' && hasDescended && sessionPhase === 'interval'
  const scheduledSea = restingOnSeabed ? schedule.here : { startsAt: schedule.diveStartsAt, port: schedule.port, point: schedule.point, seabedDepth: schedule.seabedDepth, pointIndex: schedule.pointIndex }
  // ひとりで潜るときも、海は月で決まる（みんなで潜るときと同じ決め方で、時刻だけが自分の潜り始め）。
  // 入口では、いま潜れば行く海を 1 分ごとに見直す。潜ったあとは、「潜る」を押した分の海のまま
  const [soloStartedAt, setSoloStartedAt] = useState(() => Date.now())
  const soloLanding = beaconMounted && landingView === 'solo'
  const [soloMinute, setSoloMinute] = useState(() => Math.floor(Date.now() / 60_000) * 60_000)
  useEffect(() => {
    if (!soloLanding) return
    const tick = () => setSoloMinute(Math.floor(Date.now() / 60_000) * 60_000)
    tick()
    const id = window.setInterval(tick, 5_000)
    return () => window.clearInterval(id)
  }, [soloLanding])
  const soloChoice = seaForDive(soloMinute)
  const soloSea = {
    startsAt: hasDescended ? soloStartedAt : soloMinute,
    port: soloChoice.port, point: soloChoice.point, seabedDepth: soloChoice.seabedDepth, pointIndex: soloChoice.pointIndex,
  }
  // いま居る海（または、これから潜る海）。潜るのは、目印の港の沖の公海
  const sea = scheduleActive ? scheduledSea : soloSea
  const divePoint = sea.point
  const weatherName = `${sea.port.name} offshore`
  const { data, loading } = useWeather(weatherName, divePoint)

  const windSpeed = data?.windSpeed ?? 4.2
  const rainAmount = (data?.rain1h ?? 0) + (data?.rain3h ?? 0)
  const snowAmount = data?.snow1h ?? 0
  const clouds = data?.clouds ?? 42
  
  const surfaceTemp = data?.temp ?? 15.0

  const weatherSnapshot = useMemo(() => {
    if (!data) return null
    return { city: data.city, windSpeed, rainAmount, clouds, temp: data.temp, description: data.description } as Record<string, unknown>
  }, [clouds, data, rainAmount, windSpeed])

  // いまの海をひとことで（音と同じ基準）。取得できないときに初期値の天気を言葉にしない
  const seaNow = useMemo(() => {
    if (!data || data.temp == null) return null
    return seaCondition({ windSpeed, rainAmount, snowAmount, clouds, temp: data.temp })
  }, [clouds, data, rainAmount, snowAmount, windSpeed])

  // 窓と説明に使う、その海の空。1 分ごとに計算し直せば十分
  const minuteNow = Math.floor(Date.now() / 60_000) * 60_000
  const seaCaption = useMemo<SeaCaption | null>(() => {
    // 海が切り替わって新しい天気を受け取るまでは、前の海の天気を新しい海の名前で見せない
    if (loading || !data || data.temp == null || !seaNow) return null
    const { lat, lon } = data.coord
    const moon = moonState(minuteNow, lat, lon)
    const plainSky = skyWord(minuteNow, lat, lon)
    // 夜に、半分以上光る月が出ていれば「月夜」
    const sky = plainSky === '夜' && moon.altitude > 5 && moon.illumination > 0.45 ? '月夜' : plainSky
    return { word: seaNow.word, sky, clock: localClock(minuteNow, data.timezone ?? 0), windSpeed, temp: data.temp }
  }, [data, loading, minuteNow, seaNow, windSpeed])
  const sun = data ? sunPosition(minuteNow, data.coord.lat, data.coord.lon) : null
  const sunAltitude = sun?.altitude ?? 0
  const moon = data ? moonState(minuteNow, data.coord.lat, data.coord.lon) : null
  // 北半球では満ちていく月の右側が光る（南半球では逆）
  const moonSide = moon ? (moon.waxing ? 1 : -1) * ((data?.coord.lat ?? 0) >= 0 ? 1 : -1) : 1
  // 視程 10km で霧なし、500m 以下でいちばん濃い
  const fog = data?.visibility != null ? Math.max(0, Math.min(1, (10_000 - data.visibility) / 9_500)) : 0

  // 潜る長さ（海底に着くまでと、そのあと海底で休む時間）
  const length = diveLength(fathomMode)
  // 海底までの進み具合 0..1（音の流れに使う）。ひとりで潜るときも、実際の時刻で進む
  const diveFraction = !hasDescended || scheduledWaiting || sessionPhase !== 'diving' ? null
    : fathomMode === 'scheduled' ? (schedule.phase === 'diving' ? schedule.elapsedInPhase / SCHEDULED_DIVE_MS : null)
    : Math.min(1, elapsedMs / length.diveMs)
  // 海底に着いて終わるので、最後に水面の光へ戻る演出はしない
  const surfaceOutro = 0
  // いま居る海の、いまの水深（m）。潜っている人だけ
  const depthMeters = !hasDescended || scheduledWaiting ? null
    : fathomMode === 'scheduled' ? scheduledDepth(schedule)
    : sinkingDepth(elapsedMs, sea.seabedDepth, length.diveMs)
  // いまの沈む速さ（m/秒）。雪は、この速さで上へ流れて見える（海底では 0）
  const sinkSpeed = depthMeters == null || sessionPhase !== 'diving' ? 0
    : fathomMode === 'scheduled' ? (schedule.phase === 'diving' ? sinkingSpeed(schedule.elapsedInPhase, schedule.seabedDepth) : 0)
    : sinkingSpeed(elapsedMs, sea.seabedDepth, length.diveMs)
  // 着地の進み具合 0..1（最後の 1 分で 0 → 1、海底と休みのあいだは 1）。見ている向きを、真下から前へ上げていく
  const landingFrom = (elapsed: number, diveMs: number) => Math.min(1, Math.max(0, (elapsed - (diveMs - LANDING_MS)) / LANDING_MS))
  const landing = depthMeters == null ? 0
    : sessionPhase !== 'diving' ? 1
    : fathomMode === 'scheduled' ? (schedule.phase === 'diving' ? landingFrom(schedule.elapsedInPhase, SCHEDULED_DIVE_MS) : 1)
    : landingFrom(elapsedMs, length.diveMs)
  // その点の、いまの月のふだんの海の色と植物プランクトンの量（人工衛星で測った 10 年平均）
  const colourMonth = new Date(sea.startsAt).getUTCMonth() + 1
  const colourKey = `${sea.port.name}|${sea.pointIndex}|${colourMonth}`
  const [seaColour, setSeaColour] = useState<SeaColour | null>(null)
  useEffect(() => {
    setSeaColour(null)
    if (!colourKey) return
    const [name, index, month] = colourKey.split('|')
    let alive = true
    void loadSeaColour(name, Number(index), Number(month)).then((c) => { if (alive) setSeaColour(c) })
    return () => { alive = false }
  }, [colourKey])
  // 正直な光：その点の空と、いまの水深と、その海の植物プランクトンの量で決まる
  const honestLight = depthMeters != null && data
    ? underwaterLight({
      sunAltitude,
      moonAltitude: moon?.altitude ?? -90,
      moonIllumination: moon?.illumination ?? 0,
      clouds,
    }, depthMeters, seaColour?.chlorophyll)
    : null
  // 水面のすぐ下の光の明るさ（水の中の背景の明るさを、ここからの比で決める）
  const surfaceLightLevel = data
    ? underwaterLight({ sunAltitude, moonAltitude: moon?.altitude ?? -90, moonIllumination: moon?.illumination ?? 0, clouds }, 0, seaColour?.chlorophyll).level
    : 0
  // ソナー：その潜航の始まりから一定の間隔で音を出す（同じ潜航の人は全員同じ時刻。ひとりなら自分の潜り始めから）
  const [pingMs] = useState(() => pingIntervalMs())
  const sonar = depthMeters != null
    ? { epochMs: sea.startsAt, intervalMs: pingMs, depthM: depthMeters, seabedM: sea.seabedDepth, pointIndex: sea.pointIndex }
    : null
  // 休みの最後の 30 秒で暗くなる。みんなで潜るときは次の海の水面から始まり、ひとりで潜るときは入口へ戻る
  const nextDiveFade = restingOnSeabed && schedule.phase === 'surfacing'
    ? Math.max(0, Math.min(1, 1 - schedule.remainingInPhase / END_FADE_MS))
    : 0
  const soloEndFade = fathomMode !== 'scheduled' && hasDescended && length.restMs != null
    ? Math.max(0, Math.min(1, 1 - (length.diveMs + length.restMs - elapsedMs) / END_FADE_MS))
    : 0

  const audio = useDeepSeaAudio({ 
    enabled: true, 
    progress, 
    windSpeed,
    rainAmount,
    snowAmount,
    clouds,
    temp: surfaceTemp,
    descent,
    // 海底で休んでいるあいだは、静かなまま
    resting: hasDescended && sessionPhase !== 'diving',
    // どの潜り方も海底へ降りて終わり、休みも海底で過ごす（水面へ浮かぶ音の流れにしない）
    onSeabed: true,
    focusMix: fathomMode === 'scheduled' || fathomMode === 'first',
    diveFraction,
    sonar,
    seaName: sea.port.name,
    harmonyEpoch: sea.startsAt,
    sunAltitude: data ? sunAltitude : undefined,
  })
  
  const { diveTimeMs } = useFathomMemory(audio.running && settled, selfId)

  const { setVolume, applySpatial } = audio

  // 表示設定（時計・音）を復元。以前の音量のつまみで下げた値は、戻す手段がないので使わない
  useEffect(() => {
    // 以前の「沈める」でこの端末に残った文は、もう見る場所がないので消しておく
    try { window.localStorage.removeItem('fathom:sunk-thoughts') } catch { /* noop */ }
    // 音は立体音だけ。聞き比べたいときは URL に ?sound=classic を付けると、今までの音で開ける
    if (new URLSearchParams(window.location.search).get('sound') === 'classic') applySpatial(false)
    // 音の部品を作る前に一度だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 潜航をやめて入口へ戻る。音を引かせてから読み込み直すので、潜った記録も残る
  const leaveDive = useCallback(() => {
    setVolume(0)
    // 仲間の部屋にいたら、同じ部屋の入口へ戻る
    window.setTimeout(() => window.location.assign(roomId ? `/?room=${roomId}` : '/'), 500)
  }, [setVolume, roomId])

  useEffect(() => {
    const nav = navigator as any
    let wakeLock: any = null
    const requestWakeLock = async () => {
      if ('wakeLock' in nav && audio.running) {
        try { wakeLock = await nav.wakeLock.request('screen') } catch (err: any) {}
      }
    }
    const releaseWakeLock = async () => {
      if (wakeLock !== null) {
        try { await wakeLock.release(); wakeLock = null } catch (err: any) {}
      }
    }
    if (audio.running) { requestWakeLock() } else { releaseWakeLock() }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && audio.running) requestWakeLock()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      releaseWakeLock()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [audio.running])

  // 深さと区切りは、実際の時刻から決まる（音が止まっても、海は待たない）
  useEffect(() => {
    if (!settled) return
    const INITIAL_DEPTH = fathomMode === 'sleep' ? 0.25 : 0.18
    const update = () => {
      let newPhase: 'diving' | 'interval' | 'completed' = 'diving'
      let currentDepth = INITIAL_DEPTH
      let elapsed = 0
      if (fathomMode === 'scheduled') {
        // 定時潜航は全員共通の時計で深さが決まる。25 分で本当の海底に着き（最後の 1 分はゆっくり）、休憩の 5 分は海底に留まる。
        // 景色と音には、海底までのどこにいるか（0..1）を渡す
        const s = getScheduleState()
        if (s.phase === 'diving') {
          const toSeabed = s.seabedDepth > 0 ? scheduledDepth(s) / s.seabedDepth : 0
          currentDepth = INITIAL_DEPTH + (1.0 - INITIAL_DEPTH) * toSeabed
        } else {
          newPhase = 'interval'
          currentDepth = 1.0
        }
      } else {
        // ひとりで潜るときは、選んだ長さで本当の海底に着く（沈み方は同じ）。そのあとは海底で休む
        const { diveMs, restMs } = diveLength(fathomMode)
        elapsed = Date.now() - soloStartedAt
        if (elapsed < diveMs) {
          currentDepth = INITIAL_DEPTH + (1.0 - INITIAL_DEPTH) * sinkingDepth(elapsed, 1, diveMs)
        } else {
          newPhase = restMs == null || elapsed < diveMs + restMs ? 'interval' : 'completed'
          currentDepth = 1.0
        }
      }
      setProgress(currentDepth)
      setElapsedMs(elapsed)
      if (sessionPhaseRef.current !== newPhase) {
        sessionPhaseRef.current = newPhase
        setSessionPhase(newPhase)
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [settled, fathomMode, soloStartedAt])

  const triggerResonance = useCallback((energy: number) => {
    setResonanceEnergy(energy)
    setResonancePulse((p) => p + 1)
  }, [])

  // 潜る瞬間。水面を抜けるところで、水の音を鳴らす
  const { triggerSubmerge, triggerGentleCue } = audio
  const [divePulse, setDivePulse] = useState(0)
  const startDiveMoment = useCallback(() => {
    setDivePulse((p) => p + 1)
    // 水に入る時刻に、水の音と、体のまわりの空気が泡になって昇るのを合わせる
    window.setTimeout(() => {
      triggerSubmerge()
      emitSeaEvent({ type: 'entry', count: 60 })
    }, DIVE_MOMENT_SECONDS * 1000 * ENTRY_AT)
  }, [triggerSubmerge])

  // audio は毎レンダー新しいオブジェクトになるため、フェーズが変わった瞬間だけ鳴らす
  const announcedPhaseRef = useRef(sessionPhase)
  useEffect(() => {
    if (announcedPhaseRef.current === sessionPhase) return
    announcedPhaseRef.current = sessionPhase
    if (sessionPhase === 'interval') {
      // 海底に着いたところ。水面へ抜ける演出はしない
      triggerResonance(0.8)
      if (fathomMode === 'scheduled') setLastDiveCount(maxDiversRef.current)
      // 「まず10分」は、海底に着いたら小さな合図を一度だけ鳴らす。続けるかどうかは聞かない
      if (fathomMode === 'first') triggerGentleCue()
    } else if (sessionPhase === 'diving' && fathomMode === 'scheduled') {
      // 次の定時潜航が始まった合図（全員同時に鳴る）
      maxDiversRef.current = 1
      startDiveMoment()
      triggerResonance(0.5)
    } else if (sessionPhase === 'completed' && fathomMode !== 'scheduled') {
      // ひとりで潜ったときは、休みを終えたら、暗いまま入口へ戻る
      leaveDive()
    }
  }, [sessionPhase, triggerResonance, fathomMode, startDiveMoment, triggerGentleCue, leaveDive])

  const handleRemoteResonance = useCallback((payload: ResonancePulsePayload) => {
    const peerSeed = (payload as any).senderId || (payload as any).letterId || 'anonymous-tide-seed'
    const peerDepth = (payload as any).depth ?? progress 
    // 定時潜航（集中）では、他の人の共鳴は遠くでかすかに届く程度にする
    const volumeDamp = fathomMode === 'meditate' ? 1.0 : fathomMode === 'scheduled' ? 0.3 : 0.5
    const damped = Math.max(0.1, Math.min(0.4, payload.energy * 0.6)) * volumeDamp
    const panValue = audio.triggerSpatialResonance(peerSeed, peerDepth, damped)
    triggerResonance(damped)
    const rippleId = Date.now() + Math.random()
    setRipples(prev => [...prev, { id: rippleId, pan: panValue }])
    setTimeout(() => {
      setRipples(prev => prev.filter(r => r.id !== rippleId))
    }, 3500)
  }, [audio, triggerResonance, fathomMode, progress])

  // Presence に載せる自分の状態。待機中・潜航中の人数を数えるのに使う
  const presenceStatus = fathomMode === 'scheduled'
    ? (hasDescended && sessionPhase !== 'interval' ? 'diving' : 'waiting')
    : (hasDescended ? 'solo' : 'landing')

  const { latestHeatmapPulse, presenceByStatus } = useRealtimeLetters({
    roomId: roomId ? roomChannelId(roomId) : ROOM_ID, selfId: selfId || 'loading', selfName: 'visitor', city: data?.city, depth: progress, descent,
    currentWeatherSnapshot: weatherSnapshot, preferredLang: null, onRemoteResonance: handleRemoteResonance,
    enableFirstSurfacing: false,
    firstSurfacingGraceMs: 1600,
    presenceStatus,
  })

  // 自分を含む人数。Realtime が繋がらないときも自分 1 人として扱う
  const diversNow = Math.max(1, presenceByStatus.diving ?? 0)
  const waitersNow = Math.max(1, presenceByStatus.waiting ?? 0)
  const isScheduledDiving = fathomMode === 'scheduled' && hasDescended && sessionPhase === 'diving'
  useEffect(() => {
    if (isScheduledDiving) maxDiversRef.current = Math.max(maxDiversRef.current, diversNow)
  }, [isScheduledDiving, diversNow])

  // 潜航 1 回ごとの記録（検証用の数字と「今週 N人」の元データ）
  const currentPortName = sea.port.name
  const currentPortLabel = sea.port.label

  // ロック画面に、いま潜っている海と、その海の様子を出す（「小笠原諸島 — いま穏やか」）。
  // 海を切り替えた直後は、新しい天気が届くまで海の名前だけにする（前の海の天気を出さない）
  const nowPlayingPlace = currentPortLabel ? seaPlace(sea.port, sea.point) : SITE_NAME
  const nowPlayingTitle = seaCaption ? `${nowPlayingPlace} — いま${seaCaption.word}` : nowPlayingPlace
  const nowPlayingAlbum = scheduledWaiting ? '水面で待つ'
    : sessionPhase !== 'diving' ? '海底'
    : fathomMode === 'scheduled' ? 'みんなで潜る　25分'
    : fathomMode === 'first' ? 'まず10分'
    : fathomMode === 'meditate' ? '瞑想　25分'
    : fathomMode === 'focus' ? '集中　90分'
    : '睡眠　60分'
  useEffect(() => {
    if (audio.running) setNowPlaying({ title: nowPlayingTitle, album: nowPlayingAlbum })
  }, [audio.running, nowPlayingTitle, nowPlayingAlbum])

  // ロック画面には、残り時間が分かる再生バーを出さない（見せるのは深さだけ）
  const openedFromPush = useOpenedFromPush()
  useDiveLog(hasDescended && settled && sessionPhase === 'diving', {
    seed: selfId,
    mode: fathomMode,
    port: currentPortName,
    slotStart: fathomMode === 'scheduled' ? schedule.diveStartsAt : null,
    source: openedFromPush ? 'push' : null,
  })

  // 潜航カード用に、潜り始めた時点の情報を覚えておき、浮上した時点で確定させる
  const isDivingNow = hasDescended && settled && sessionPhase === 'diving'
  const diveStartRef = useRef<{ at: number, cardAt: number, portLabel: string, portName: string } | null>(null)
  const [lastDive, setLastDive] = useState<DiveCardInfo | null>(null)
  useEffect(() => {
    if (isDivingNow) {
      const port = sea.port
      diveStartRef.current = {
        at: Date.now(),
        cardAt: fathomMode === 'scheduled' ? schedule.diveStartsAt : soloStartedAt,
        portLabel: port.label,
        portName: port.name,
      }
      return
    }
    const start = diveStartRef.current
    if (!start) return
    diveStartRef.current = null
    setLastDive({
      startedAt: start.cardAt,
      minutes: Math.max(1, Math.round((Date.now() - start.at) / 60000)),
      modeLabel: MODE_LABELS[fathomMode],
      portLabel: start.portLabel,
      portName: start.portName,
      weather: data && data.temp != null ? { windSpeed: data.windSpeed, temp: data.temp, word: seaNow?.word ?? null } : null,
      companions: fathomMode === 'scheduled' ? maxDiversRef.current : 1,
    })
    // 潜航の開始・終了の瞬間だけ反応させる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDivingNow])

  // タブが裏にあるとき用の通知。定時潜航に参加している人にだけ、時刻の節目で出す
  const notifications = useDiveNotifications()
  const { notify } = notifications
  // 毎日の潜航通知。オンにすると、タブが裏にあるときの通知も一緒にオンになる
  const reminder = usePushReminder({ seed: selfId, onEnabled: notifications.enable, onDisabled: notifications.disable })
  const joinedScheduled = fathomMode === 'scheduled' && (hasDescended || scheduledWaiting)
  // みんなが集まる時刻を勧める（ほかの時刻にも変えられる）
  const reminderSuggestion = localMinuteOfDay(getNightlyDive().startsAt)
  // 鍵が未設定のあいだは、今までのタブ内の通知だけを出す
  const notifyToggle = PUSH_PUBLIC_KEY ? (
    <ReminderControl reminder={reminder} suggestedMinute={reminderSuggestion} />
  ) : (
    <NotifyToggle state={notifications.state} onEnable={() => void notifications.enable()} onDisable={notifications.disable} />
  )
  const prevScheduleRef = useRef(schedule)
  useEffect(() => {
    const prev = prevScheduleRef.current
    prevScheduleRef.current = schedule
    if (!joinedScheduled) return
    const where = seaPlace(schedule.port, schedule.point)
    if (schedule.phase === 'surfacing' && prev.phase === 'surfacing' && prev.remainingInPhase > 60_000 && schedule.remainingInPhase <= 60_000) {
      void notify('まもなく潜航（1分前）', `${formatClockTime(schedule.diveStartsAt)} ・ ${where}`)
    } else if (prev.phase === 'surfacing' && schedule.phase === 'diving') {
      void notify('潜航開始', `${where} ・ 海底まで ${schedule.seabedDepth.toLocaleString('ja-JP')} m`)
    } else if (prev.phase === 'diving' && schedule.phase === 'surfacing') {
      void notify('海底に着きました', `${formatDepth(schedule.here.seabedDepth)}。次の潜航 ${formatClockTime(schedule.diveStartsAt)}`)
    }
  }, [joinedScheduled, notify, schedule])

  // ソロ潜航の区切りも、裏のタブにいる人に知らせる
  const prevSessionPhaseRef = useRef(sessionPhase)
  useEffect(() => {
    const prev = prevSessionPhaseRef.current
    prevSessionPhaseRef.current = sessionPhase
    if (fathomMode === 'scheduled' || prev === sessionPhase) return
    // 眠っている人は起こさない
    if (sessionPhase === 'interval' && fathomMode !== 'sleep') void notify('海底に着きました', `${formatDepth(sea.seabedDepth)}・${seaPlace(sea.port, sea.point)}`)
  }, [fathomMode, notify, sessionPhase, sea.seabedDepth, sea.port, sea.point])

  // タブの名前に、いまの深さを出す（残り時間は出さない）
  const defaultTitleRef = useRef<string | null>(null)
  useEffect(() => {
    if (defaultTitleRef.current == null) defaultTitleRef.current = document.title
    let prefix: string | null = null
    if (scheduledWaiting) {
      prefix = `(水面) 次の潜航 ${formatClockTime(schedule.diveStartsAt)}`
    } else if (depthMeters != null) {
      prefix = `(${Math.round(depthMeters).toLocaleString('ja-JP')} m) ${sessionPhase === 'diving' ? '潜航中' : '海底'}`
    }
    document.title = prefix ? `${prefix} · ${SITE_NAME}` : defaultTitleRef.current
  })

  const leaveLanding = useCallback(() => {
    setBeaconLeaving(true)
    void audio.resume()
    triggerResonance(0.22)
    window.setTimeout(() => setBeaconMounted(false), 650)
  }, [audio, triggerResonance])

  // 定時潜航に参加。潜航中なら途中から合流し、浮上中なら水面で次の潜航を待つ
  const handleJoinScheduled = useCallback(() => {
    if (hasDescended || scheduledWaiting) return
    setFathomMode('scheduled')
    leaveLanding()
    if (getScheduleState().phase === 'diving') {
      setHasDescended(true)
      beginDescent()
      startDiveMoment()
    } else {
      setScheduledWaiting(true)
    }
  }, [beginDescent, hasDescended, leaveLanding, scheduledWaiting, startDiveMoment])

  // 水面で待っている人は、潜航の時刻になったら全員一斉に沈み始める
  useEffect(() => {
    if (!scheduledWaiting || schedule.phase !== 'diving') return
    setScheduledWaiting(false)
    setHasDescended(true)
    beginDescent()
    startDiveMoment()
    triggerResonance(0.5)
  }, [beginDescent, schedule.phase, scheduledWaiting, startDiveMoment, triggerResonance])

  const handleDescend = useCallback((selectedMode: FathomMode) => {
    if (hasDescended) return
    setSoloStartedAt(Date.now())
    setFathomMode(selectedMode)
    setHasDescended(true)
    setBeaconLeaving(true)
    beginDescent()
    startDiveMoment()
    void audio.resume()
    triggerResonance(0.22)
    window.setTimeout(() => setBeaconMounted(false), 650)
  }, [audio, beginDescent, hasDescended, startDiveMoment, triggerResonance])

  const uiOpacity = useMemo(() => {
    if (fathomMode !== 'sleep' || !settled) return 1.0
    return Math.max(0.08, 1.0 - (Math.max(0, (progress - 0.25) / 0.75)) * 1.5)
  }, [fathomMode, settled, progress])

  if (isSeedLoading || !selfId) {
    return (
       <main className="scene-root" style={{ background: '#02050a' }}>
         <div className="font-mincho" style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', color: 'rgba(255,255,255,0.4)', fontSize: 12, letterSpacing: '0.1em' }}>
           海とつないでいます
         </div>
       </main>
    )
  }

  return (
    <main className="scene-root" style={{ background: '#02050a' }}>
      <style>{hudStyles}</style>

      {showRestoreModal && (
        <RestoreMemoryModal 
          onClose={() => setShowRestoreModal(false)} 
          onRestore={restoreSeed}
          currentSeed={selfId}
        />
      )}

      <div style={{ position: 'absolute', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 0 }}>
        <DeepSeaCanvas
          progress={progress}
          windSpeed={windSpeed}
          rainAmount={rainAmount}
          clouds={clouds}
          resonancePulse={resonancePulse}
          resonanceEnergy={resonanceEnergy}
          identity={identity}
          heatmapPulse={latestHeatmapPulse as any} 
          descent={descent}
          temp={surfaceTemp} 
          isSuspended={!audio.running}
          diveTimeMs={diveTimeMs}     
          releaseCount={0} // UIから消したので使用しない
          sessionPhase={sessionPhase} 
          companionCount={joinedScheduled ? (sessionPhase === 'interval' || scheduledWaiting ? waitersNow : diversNow) - 1 : 0}
          surfaceOutro={surfaceOutro}
          snowAmount={snowAmount}
          fog={fog}
          sunAltitude={sunAltitude}
          seaReady={Boolean(seaNow) && !loading}
          sunAzimuth={sun?.azimuth ?? 180}
          atSurface={beaconMounted || scheduledWaiting}
          divePulse={divePulse}
          windDeg={data?.windDeg ?? 0}
          moonAltitude={moon?.altitude ?? -90}
          moonAzimuth={moon?.azimuth ?? 90}
          moonIllumination={moon?.illumination ?? 0}
          moonSide={moonSide}
          moonPoleAltitude={moon?.poleAltitude ?? 90}
          moonPoleAzimuth={moon?.poleAzimuth ?? 0}
          seaName={currentPortName}
          light={honestLight}
          surfaceLightLevel={surfaceLightLevel}
          seaColour={seaColour}
          sonar={sonar}
          depthM={depthMeters}
          sinkSpeed={sinkSpeed}
          landing={landing}
        />
      </div>

      {/* 海底での休みの最後に暗くなり、次の潜航が始まると、次の海の水面から明けていく（ひとりのときは入口へ） */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed', inset: 0, zIndex: 1, background: '#000', pointerEvents: 'none',
          opacity: Math.max(nextDiveFade, soloEndFade),
          transition: nextDiveFade > 0 || soloEndFade > 0 ? 'opacity 1s linear' : 'opacity 3s ease',
        }}
      />

      <div className="scene-vignette" />

      <EdgeResonanceOverlay ripples={ripples} />

      <div className="fathom-logo" style={{ opacity: beaconMounted ? 1 : Math.max(0.3, uiOpacity) }}>
        M I N A S O K O
      </div>

      {beaconMounted && landingView === 'scheduled' ? (
        <ScheduledDiveStage
          schedule={schedule}
          sea={seaCaption}
          othersDiving={presenceByStatus.diving ?? 0}
          othersWaiting={presenceByStatus.waiting ?? 0}
          notifyToggle={notifyToggle}
          onJoin={handleJoinScheduled}
          onSolo={() => setLandingView('solo')}
          isLeaving={beaconLeaving}
          inRoom={roomId != null}
          inviteNote={inviteNote}
          onInvite={handleInvite}
          onLeaveRoom={handleLeaveRoom}
        />
      ) : null}

      {beaconMounted && landingView === 'solo' ? (
        <SoloDiveStage
          port={soloSea.port}
          point={soloSea.point}
          seaWord={seaCaption?.word ?? null}
          moonriseOffsetMin={soloChoice.moonriseOffsetMin}
          onDescend={handleDescend}
          onOpenRestore={() => setShowRestoreModal(true)}
          onBack={() => setLandingView('scheduled')}
          isLeaving={beaconLeaving}
        />
      ) : null}

      <div className="hud-overlay" style={{ position: 'absolute', inset: 0, zIndex: 50, opacity: uiOpacity, transition: 'opacity 2s linear', pointerEvents: 'none' }}>
        
        {hasDescended && !settled ? (
          <div className="surface-panel" style={{ opacity: phase === 'descending' && descent > 0.62 ? 0.85 : 0, transition: 'opacity 1.6s ease' }}>
            {/* 潜り始めに、いま聞こえている海面の音が何なのかを伝える */}
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255,255,255,0.85)' }}>
              {seaNow ? (
                <>
                  {currentPortLabel ? <><SeaPlaceText parts={seaPlaceParts(sea.port, sea.point)} after="は、" /><span className="phrase">いま{seaNow.word}。</span></> : `海は、いま${seaNow.word}。`}
                  <br/>
                  {seaNow.audible ? 'その音が、潜るほど遠くなっていく。' : '静かな水面から、ゆっくり沈んでいく。'}
                </>
              ) : (
                <>水面の音が、少しずつ遠くなる。<br/>ここから、深いところへ。</>
              )}
            </p>
          </div>
        ) : null}

        {scheduledWaiting ? (
          <div className="surface-panel" style={{ pointerEvents: 'auto' }}>
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255,255,255,0.85)' }}>
              水面で、次の潜航を待っています。<br/>{schedule.port.label}
            </p>
            <div className="scheduled-clock" style={{ marginTop: 20 }}>
              {formatClockTime(schedule.diveStartsAt)} 潜航開始 ・ あと {formatClock(schedule.remainingInPhase)}
            </div>
            <div className="font-mincho scheduled-count" style={{ marginTop: 10 }}>
              {waitersNow > 1 ? `ほかに ${waitersNow - 1}人が水面で待っています` : 'まだ誰もいない水面。最初のひとりです。'}
            </div>
            <div style={{ marginTop: 24 }}>{notifyToggle}</div>
            <button type="button" className="hud-btn landing-link-quiet" style={{ marginTop: 12 }} onClick={leaveDive}>
              <span className="font-mincho">入口へ戻る</span>
            </button>
          </div>
        ) : null}

        {hasDescended && settled && sessionPhase === 'interval' && fathomMode === 'scheduled' ? (
          <div className="surface-panel is-lower" style={{ opacity: 1, transition: 'opacity 3s ease' }}>
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255, 255, 255,0.85)' }}>
              海底に着きました。<br/>
              {lastDiveCount > 1 ? `今回は ${lastDiveCount}人と潜りました。` : '今回は、貸し切りの海でした。'}<br/>しばらく、何もしなくていい時間です。
            </p>
            {/* 休憩の残り時間は出さない。次に潜り始める時刻と海だけ */}
            <div className="scheduled-clock" style={{ marginTop: 20 }}>
              次の潜航 {formatClockTime(schedule.diveStartsAt)}
            </div>
            <div className="font-mincho" style={{ marginTop: 10, fontSize: 12, opacity: 0.6 }}>
              <SeaPlaceText parts={seaPlaceParts(schedule.port, schedule.point)} after="へ" />
            </div>
            <div style={{ pointerEvents: 'auto', display: 'inline-block' }}>
              {lastDive ? <DiveShareActions info={lastDive} /> : null}
              <div style={{ marginTop: 12 }}>{notifyToggle}</div>
            </div>
          </div>
        ) : null}

        {/* ひとりで潜って、海底に着いたあと（眠っている人には出さない） */}
        {hasDescended && settled && sessionPhase === 'interval' && fathomMode !== 'scheduled' && fathomMode !== 'sleep' ? (
          <div className="surface-panel is-lower" style={{ opacity: 1, transition: 'opacity 3s ease' }}>
            <p className="font-mincho surface-panel-text" style={{ color: 'rgba(255, 255, 255,0.85)' }}>
              海底に着きました。<br/>
              {length.restMs == null ? '好きなだけ、ここに。' : 'しばらく、何もしなくていい時間です。'}
            </p>
            <div style={{ pointerEvents: 'auto', display: 'inline-block' }}>
              {lastDive ? <DiveShareActions info={lastDive} /> : null}
            </div>
          </div>
        ) : null}

        {hasDescended && settled ? (
          <>
            {/* 深さだけを出す（残り時間は出さない） */}
            {depthMeters != null ? (
              <div className={`hud-bottom-left ${visibilityClass(settled, 2)}`}>
                <div className="hud-btn hud-clock hud-depth" aria-live="off">
                  <span className="font-mincho">
                    {formatDepth(depthMeters)}{sessionPhase !== 'diving' ? '　海底' : ''}
                  </span>
                </div>
                {/* 真下の海底までの距離を、音で測る帯 */}
                {sonar ? (
                  <EchoStrip
                    startsAt={sea.startsAt}
                    diveMs={fathomMode === 'scheduled' ? SCHEDULED_DIVE_MS : length.diveMs}
                    seabedM={sea.seabedDepth}
                    intervalMs={pingMs}
                    landed={sessionPhase !== 'diving'}
                  />
                ) : null}
              </div>
            ) : null}

            <div className={`hud-top-right ${visibilityClass(settled, 3)}`} style={{ textAlign: 'right' }}>
              <SeaCaptionText place={currentPortLabel ? seaPlaceParts(sea.port, sea.point) : (data?.city ?? '')} sea={seaCaption} align="right" />
              {fathomMode === 'scheduled' ? (
                <div className="font-mincho hud-presence">
                  {roomId ? '仲間の部屋　' : isNightlyDive(schedule.diveStartsAt) && sessionPhase !== 'interval' ? 'みんなの潜航　' : ''}
                  {sessionPhase === 'interval'
                    ? (waitersNow > 1 ? `海底に ${waitersNow}人` : '海底にあなたひとり')
                    : (diversNow > 1 ? `${diversNow}人で潜っています` : 'いまは貸し切りの海')}
                </div>
              ) : null}
            </div>

            <div className={`hud-bottom-right ${visibilityClass(settled, 4)}`}>
              {/* 海の時計は止まらないので、一時停止は置かない。電話などで音が止まったときだけ再開を出す */}
              {!audio.running ? (
                <button type="button" className="hud-btn landing-link" onClick={() => { beginDescent(); void audio.resume(); triggerResonance(0.18) }}>
                  <span className="font-mincho">音を再開する</span>
                </button>
              ) : null}
              <button type="button" className="hud-btn landing-link-quiet" onClick={leaveDive}>
                <span className="font-mincho">{sessionPhase === 'diving' ? '浮上する' : '終わる'}</span>
              </button>
            </div>

          </>
        ) : null}
      </div>
    </main>
  )
}