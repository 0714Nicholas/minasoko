import type { Metadata } from 'next'
import { CurrentPoint } from '@/components/CurrentPoint'
import { ReminderSettings } from '@/components/ReminderSettings'
import { readDoc, renderRules, rulesStyles } from '@/components/RulesText'

// 決まりのページ。使う人が 1 分で読める長さにする（docs/rules.md と docs/credits.md をそのまま出す）。
// 作り手のくわしいメモ（docs/rules-draft.md）は /rules/full に置く
export const dynamic = 'force-static'

export const metadata: Metadata = {
  title: 'このアプリについて',
  description: 'みなそこの行き先や深さの決まり方と、使っているデータの出典。',
}

export default function RulesPage() {
  const [creditsTitle, ...credits] = renderRules(readDoc('credits.md'))
  return (
    <main className="rules-page font-mincho">
      <a className="rules-back" href="/">← みなそこ</a>
      {renderRules(readDoc('rules.md'))}
      <ReminderSettings />
      <section id="data" className="rules-credits">
        {creditsTitle}
        <CurrentPoint />
        {credits}
      </section>
      <p className="rules-more"><a href="/rules/full">くわしい開発メモ（長いです）</a></p>
      <style>{rulesStyles}</style>
    </main>
  )
}
