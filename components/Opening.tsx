import { MOON_LAYERS, MOON_SIZE } from '@/components/openingMoon'

/**
 * 開いてから、入口の海と文字がそろうまで出す、Minasoko の月（アイコンと同じ形）。
 * 最初に届く HTML に入っているので、プログラムを読み込んでいるあいだから見える。動きは CSS だけで付ける（app/globals.css）
 */
export function Opening({ leaving }: { leaving: boolean }) {
  return (
    <div className={leaving ? 'opening is-leaving' : 'opening'} role="status">
      <span className="sr-only">読み込み中</span>
      <div className="opening-moon" aria-hidden="true">
        {MOON_LAYERS.map(({ d, r, stops }, i) => (
          <div key={r}>
            <svg viewBox={`0 0 ${MOON_SIZE} ${MOON_SIZE}`}>
              <radialGradient id={`opening-moon-${i}`} gradientUnits="userSpaceOnUse" cx={MOON_SIZE / 2} cy={MOON_SIZE / 2} r={r}>
                {stops.map(([at, colour]) => <stop key={at} offset={at} stopColor={colour} />)}
              </radialGradient>
              <path d={d} fill={`url(#opening-moon-${i})`} fillRule="evenodd" />
            </svg>
          </div>
        ))}
      </div>
    </div>
  )
}
