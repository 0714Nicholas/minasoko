import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ReactNode } from 'react'

/** docs の中の文書を読む（ページを組み立てるときに 1 回だけ） */
export function readDoc(name: string): string {
  return readFileSync(path.join(process.cwd(), 'docs', name), 'utf8')
}

// 見出し・箇条書き・表・太字・リンクだけの、小さな読み方
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:[^)]+\))/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    const link = /^\[([^\]]+)\]\((https?:[^)]+)\)$/.exec(part)
    return link ? <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a> : part
  })
}

type Item = { text: string, children: Item[] }

export function renderRules(md: string): ReactNode[] {
  const lines = md.replace(/\r/g, '').split('\n')
  const out: ReactNode[] = []
  let i = 0
  let key = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim() || line.trim() === '---') { i++; continue }
    const h = /^(#{1,3}) (.*)$/.exec(line)
    if (h) {
      const level = h[1].length
      const Tag = (['h1', 'h2', 'h3'] as const)[level - 1]
      out.push(<Tag key={key++}>{inline(h[2])}</Tag>)
      i++
      continue
    }
    if (line.startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[-| ]+\|$/.test(lines[i])) rows.push(lines[i].slice(1, -1).split('|').map((c) => c.trim()))
        i++
      }
      out.push(
        <div className="rules-table" key={key++}>
          <table>
            <thead><tr>{rows[0].map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    const list = /^(\s*)(-|\d+\.) /.exec(line)
    if (list) {
      const ordered = /\d/.test(list[2])
      const root: Item[] = []
      const stack: { indent: number, items: Item[] }[] = [{ indent: list[1].length, items: root }]
      while (i < lines.length) {
        const m = /^(\s*)(-|\d+\.) (.*)$/.exec(lines[i])
        if (!m) {
          // 前の項目の続きの行
          if (lines[i].trim() && /^\s+/.test(lines[i])) {
            const last = stack[stack.length - 1].items.at(-1)
            if (last) last.text += ' ' + lines[i].trim()
            i++
            continue
          }
          break
        }
        const indent = m[1].length
        while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop()
        if (indent > stack[stack.length - 1].indent) {
          const parent = stack[stack.length - 1].items.at(-1)
          if (parent) stack.push({ indent, items: parent.children })
        }
        stack[stack.length - 1].items.push({ text: m[3], children: [] })
        i++
      }
      const draw = (items: Item[], top: boolean): ReactNode => {
        const Tag = top && ordered ? 'ol' : 'ul'
        return <Tag>{items.map((it, j) => <li key={j}>{inline(it.text)}{it.children.length ? draw(it.children, false) : null}</li>)}</Tag>
      }
      out.push(<div key={key++}>{draw(root, true)}</div>)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#|\||\s*(-|\d+\.) |---)/.test(lines[i])) para.push(lines[i++].trim())
    out.push(<p key={key++}>{inline(para.join(''))}</p>)
  }
  return out
}

export const rulesStyles = `
        .rules-page { max-width: 720px; margin: 0 auto; padding: 48px 22px 80px; color: rgba(255, 255, 255, 0.86); line-height: 1.9; font-size: 15px; }
        .rules-page h1 { font-size: 24px; letter-spacing: 0.12em; margin: 24px 0 8px; color: #fff; }
        .rules-page h2 { font-size: 19px; letter-spacing: 0.08em; margin: 44px 0 10px; color: #fff; border-bottom: 1px solid rgba(255, 255, 255, 0.16); padding-bottom: 6px; }
        .rules-page h3 { font-size: 16px; margin: 28px 0 6px; color: #fff; }
        .rules-page p { margin: 10px 0; }
        .rules-page ul, .rules-page ol { margin: 8px 0; padding-left: 1.4em; }
        .rules-page li { margin: 4px 0; }
        .rules-page strong { color: #fff; font-weight: 600; }
        .rules-table { overflow-x: auto; margin: 12px 0; }
        .rules-page table { border-collapse: collapse; font-size: 13px; min-width: 100%; }
        .rules-page th, .rules-page td { border: 1px solid rgba(255, 255, 255, 0.16); padding: 6px 10px; text-align: left; vertical-align: top; }
        .rules-page th { color: #fff; font-weight: 600; }
        .rules-page p a, .rules-page li a, .rules-page td a { color: inherit; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(255, 255, 255, 0.4); overflow-wrap: anywhere; }
        .rules-back { font-size: 13px; color: rgba(255, 255, 255, 0.6); text-decoration: none; letter-spacing: 0.1em; }
        .rules-back:hover { color: #fff; }
        .rules-credits, .rules-more { font-size: 13px; color: rgba(255, 255, 255, 0.7); }
        .rules-more { margin-top: 36px !important; }
        .reminder { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
        .reminder-status, .reminder-message { width: 100%; }
        .reminder-message, .reminder-note { font-size: 13px; color: rgba(255, 255, 255, 0.7); }
        .reminder-actions, .reminder-picker { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
        .reminder-button { min-height: 44px; min-width: 44px; padding: 8px 16px; border: 1px solid rgba(255, 255, 255, 0.28); border-radius: 999px; background: transparent; color: rgba(255, 255, 255, 0.86); font: inherit; font-size: 14px; cursor: pointer; }
        .reminder-button:hover { border-color: rgba(255, 255, 255, 0.6); }
        .reminder-button:disabled { opacity: 0.4; cursor: default; }
`
