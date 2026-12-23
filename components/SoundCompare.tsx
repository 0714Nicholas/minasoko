'use client'

import { useCallback, useEffect, useState } from 'react'
import { DEFAULT_MASTER_VOLUME, useDeepSeaAudio } from '@/hooks/useDeepSeaAudio'
import { sinkingDepth } from '@/lib/schedule/sinking'
import { DEFAULT_PING_MS } from '@/lib/scene/sonar'

// 本当の潜航は 20 分あまり。聴き比べでは 3 分に縮める。着いたあとは、止めるまで海底に居る
const DIVE_MS = 3 * 60 * 1000
const SEABED_M = 4500
const SEA_NAME = 'Yonaguni'
// 聴くたびに条件が変わらないよう、天気は固定する（少し風があって曇り）
const WEATHER = { windSpeed: 6, snowAmount: 0, clouds: 65, temp: 9 }
const RAIN_MM = 3

const PLACES = [
  { label: '水面の近く', at: 0 },
  { label: '途中', at: 0.5 },
  { label: '海底', at: 1 },
] as const

/** 前の音（A）と、いまの音（B、ピンクノイズと風雨だけ）を、鳴らしたまま切り替えて聴き比べる */
export function SoundCompare() {
  const [plain, setPlain] = useState(false)
  const [rain, setRain] = useState(false)
  const [started, setStarted] = useState(false)
  const [startedAt, setStartedAt] = useState(0)
  // 和音の流れとソナーの起点。場所を飛ばしても変えない（飛ばすたびに和音が鳴り直さないように）
  const [epoch, setEpoch] = useState(0)
  const [now, setNow] = useState(0)

  useEffect(() => {
    if (!started) return
    const id = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [started])

  const elapsed = Math.max(0, now - startedAt)
  const atSeabed = started && elapsed >= DIVE_MS
  const depthM = sinkingDepth(elapsed, SEABED_M, DIVE_MS)

  // progress などの渡し方は、アプリの潜航中（FathomApp）と同じにする
  const audio = useDeepSeaAudio({
    enabled: true,
    progress: 0.18 + 0.82 * (depthM / SEABED_M),
    ...WEATHER,
    rainAmount: rain ? RAIN_MM : 0,
    descent: 1,
    resting: atSeabed,
    onSeabed: true,
    focusMix: true,
    diveFraction: started && !atSeabed ? elapsed / DIVE_MS : null,
    sonar: started ? { epochMs: epoch, intervalMs: DEFAULT_PING_MS, depthM, seabedM: SEABED_M } : null,
    seaName: SEA_NAME,
    harmonyEpoch: epoch,
    plain,
  })
  const { resume, suspend, setVolume, running } = audio

  const goTo = useCallback((at: number) => {
    const t = Date.now()
    setNow(t)
    setStartedAt(t - at * DIVE_MS)
  }, [])

  // iPhone では、ボタンを押した処理の中で音を始める必要がある
  const play = useCallback(() => {
    setVolume(DEFAULT_MASTER_VOLUME)
    void resume()
    if (started) return
    setEpoch(Date.now())
    goTo(0)
    setStarted(true)
  }, [goTo, resume, setVolume, started])

  const where = atSeabed ? '海底' : elapsed < DIVE_MS * 0.12 ? '水面の近く' : '沈んでいるところ'

  return (
    <main style={styles.main}>
      <div style={styles.column}>
        <h1 style={styles.title}>音の聴き比べ</h1>
        {!started ? (
          <p style={styles.sub}>
            同じ潜航を、2つの音で聴けます。<br />
            3分で海底に着き、そのあとは止めるまで海底に居ます。<br />
            途中で画面を消して、音が続くかも試せます。
          </p>
        ) : (
          <>
            <div style={styles.row} role="group" aria-label="音">
              <Choice on={!plain} onClick={() => setPlain(false)} big="A" small="前の音" />
              <Choice on={plain} onClick={() => setPlain(true)} big="B" small="いまの音（ピンクノイズと風雨だけ）" />
            </div>
            <p style={styles.sub} aria-live="polite">{running ? `いま：${where}` : '止まっています'}</p>
            <div style={styles.row} role="group" aria-label="場所">
              {PLACES.map((p) => (
                <button key={p.label} type="button" style={styles.small} onClick={() => goTo(p.at)}>{p.label}へ</button>
              ))}
            </div>
            <button type="button" style={styles.small} aria-pressed={rain} onClick={() => setRain((v) => !v)}>
              雨：{rain ? 'あり' : 'なし'}
            </button>
          </>
        )}
        <button type="button" style={styles.main_button} onClick={running ? () => void suspend() : play}>
          {running ? '止める' : started ? '続きから聴く' : '聴く'}
        </button>
      </div>
    </main>
  )
}

function Choice({ on, onClick, big, small }: { on: boolean, onClick: () => void, big: string, small: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      style={{ ...styles.choice, borderColor: on ? '#dddddd' : '#333333', color: on ? '#ffffff' : '#8a8a8a' }}
    >
      <span style={{ fontSize: 28, lineHeight: 1.2 }}>{big}</span>
      <span style={{ fontSize: 13, lineHeight: 1.6 }}>{small}</span>
    </button>
  )
}

const buttonBase: React.CSSProperties = { background: 'transparent', border: '1px solid #444444', color: '#cccccc', cursor: 'pointer', fontFamily: 'inherit' }
const styles: Record<string, React.CSSProperties> = {
  main: {
    minHeight: '100dvh', background: '#0b0b0b', color: '#dddddd', display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: '32px 16px', boxSizing: 'border-box', fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif',
  },
  column: { width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, textAlign: 'center' },
  title: { margin: 0, fontSize: 17, fontWeight: 500 },
  sub: { margin: 0, fontSize: 14, lineHeight: 1.9, color: '#a0a0a0' },
  row: { display: 'flex', width: '100%', gap: 10, justifyContent: 'center' },
  choice: { ...buttonBase, flex: 1, minHeight: 112, padding: '14px 8px', borderRadius: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 },
  small: { ...buttonBase, minHeight: 44, padding: '10px 14px', borderRadius: 999, fontSize: 13 },
  main_button: { ...buttonBase, minWidth: 180, minHeight: 48, padding: '12px 24px', borderRadius: 999, fontSize: 15 },
}
