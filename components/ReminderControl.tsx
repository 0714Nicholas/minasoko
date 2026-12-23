'use client'

import { useEffect, useState } from 'react'
import type { usePushReminder } from '@/hooks/usePushReminder'
import { formatRemindMinute } from '@/lib/push/shared'

type Reminder = ReturnType<typeof usePushReminder>

const DAY_MINUTES = 24 * 60

// 「毎日 22:00 に、その時の海を知らせる」。押すだけで設定できる
export function ReminderControl({ reminder, suggestedMinute }: {
  reminder: Reminder
  suggestedMinute: number
}) {
  const [editing, setEditing] = useState(false)
  const [minute, setMinute] = useState(suggestedMinute)
  const [weekdaysOnly, setWeekdaysOnly] = useState(false)

  // 編集していないときは、保存済みの設定か、勧める時刻に合わせておく
  useEffect(() => {
    if (editing) return
    setMinute(reminder.settings?.remindMinute ?? suggestedMinute)
    setWeekdaysOnly(reminder.settings?.weekdaysOnly ?? false)
  }, [editing, reminder.settings, suggestedMinute])

  if (reminder.state === 'unsupported') return null

  if (reminder.state === 'needs-install') {
    return (
      <div className="reminder-note">
        ホーム画面に追加すると毎日 {formatRemindMinute(suggestedMinute)} に通知を受け取れます<br />
        （共有 →「ホーム画面に追加」）
      </div>
    )
  }

  // 通知を断られている人には、何も出さない（ここからは設定を変えられないので、知らせても雑音になる）
  if (reminder.state === 'blocked') return null

  const message = reminder.message ? <div className="reminder-message">{reminder.message}</div> : null

  if (reminder.state === 'on' && reminder.settings && !editing) {
    const days = reminder.settings.weekdaysOnly ? '平日' : '毎日'
    return (
      <div className="reminder">
        <div className="reminder-status">
          {days} {formatRemindMinute(reminder.settings.remindMinute)} に行き先の海を通知します
        </div>
        <div className="reminder-actions">
          <button type="button" className="reminder-button" disabled={reminder.busy} onClick={() => setEditing(true)}>
            変える
          </button>
          <button type="button" className="reminder-button" disabled={reminder.busy} onClick={() => void reminder.sendTest()}>
            試しに送る
          </button>
          <button type="button" className="reminder-button" disabled={reminder.busy} onClick={() => void reminder.disable()}>
            止める
          </button>
        </div>
        {message}
      </div>
    )
  }

  const days = weekdaysOnly ? '平日' : '毎日'
  const step = (delta: number) => setMinute((current) => (current + delta + DAY_MINUTES) % DAY_MINUTES)

  return (
    <div className="reminder">
      {editing ? (
        <div className="reminder-picker">
          <button type="button" className="reminder-button" aria-label="30分早くする" onClick={() => step(-30)}>‹</button>
          <span className="reminder-time">{formatRemindMinute(minute)}</span>
          <button type="button" className="reminder-button" aria-label="30分遅くする" onClick={() => step(30)}>›</button>
          <button
            type="button"
            className="reminder-button"
            aria-pressed={weekdaysOnly}
            onClick={() => setWeekdaysOnly((value) => !value)}
          >
            {days}
          </button>
        </div>
      ) : null}
      <button
        type="button"
        className="reminder-button"
        disabled={reminder.busy}
        onClick={async () => {
          await reminder.save({ remindMinute: minute, weekdaysOnly })
          setEditing(false)
        }}
      >
        {days} {formatRemindMinute(minute)} に通知する
      </button>
      <button
        type="button"
        className="reminder-button"
        disabled={reminder.busy}
        onClick={() => setEditing((value) => !value)}
      >
        {editing ? 'やめる' : '時刻を変える'}
      </button>
      {message}
    </div>
  )
}
