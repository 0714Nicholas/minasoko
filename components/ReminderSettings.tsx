'use client'

import { ReminderControl } from '@/components/ReminderControl'
import { useDiveNotifications } from '@/hooks/useDiveNotifications'
import { usePushReminder } from '@/hooks/usePushReminder'
import { useSelfSeed } from '@/hooks/useSelfSeed'
import { PUSH_PUBLIC_KEY } from '@/lib/push/shared'

// 時刻を選ぶところの初期値（その人の時計で 22:00。ほかの時刻にも変えられる）
const SUGGESTED_MINUTE = 22 * 60

/**
 * 決まりのページの「通知」。海底は「何もしなくていい」場所なので、設定はここに置く。
 * 毎日の知らせをオンにすると、タブが裏にあるときの「海底に着きました」も一緒にオンになる。
 * 通知を使えない端末と、断られている人には、見出しごと出さない
 */
export function ReminderSettings() {
  const { seed } = useSelfSeed()
  const notifications = useDiveNotifications()
  const reminder = usePushReminder({ seed, onEnabled: notifications.enable, onDisabled: notifications.disable })

  if (PUSH_PUBLIC_KEY) {
    if (reminder.state === 'unsupported' || reminder.state === 'blocked') return null
    return (
      <section>
        <h2>通知</h2>
        <ReminderControl reminder={reminder} suggestedMinute={SUGGESTED_MINUTE} />
      </section>
    )
  }

  // 鍵が未設定のあいだは、タブ内の通知だけ
  if (notifications.state === 'unsupported' || notifications.state === 'blocked') return null
  const on = notifications.state === 'on'
  return (
    <section>
      <h2>通知</h2>
      <div className="reminder">
        <button type="button" className="reminder-button" aria-pressed={on} onClick={on ? notifications.disable : () => void notifications.enable()}>
          {on ? '海底に着いたら通知する：オン' : '海底に着いたら通知する'}
        </button>
      </div>
    </section>
  )
}
