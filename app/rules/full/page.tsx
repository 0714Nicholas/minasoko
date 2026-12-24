import type { Metadata } from 'next'
import { readDoc, renderRules, rulesStyles } from '@/components/RulesText'

// 作り手のくわしいメモ。docs/rules-draft.md を、そのまま出す（決まりは全員に同じで、全部公開する）
export const dynamic = 'force-static'

export const metadata: Metadata = {
  title: '開発メモ',
  description: 'みなそこの計算のしかたと数字の根拠。',
}

export default function RulesFullPage() {
  return (
    <main className="rules-page font-mincho">
      <a className="rules-back" href="/rules">← このアプリについて</a>
      {renderRules(readDoc('rules-draft.md'))}
      <style>{rulesStyles}</style>
    </main>
  )
}
