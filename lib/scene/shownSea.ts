// 入口に出ていた海を、「データの出典」のページへ渡す（同じタブの中だけに置く）。
// 海は開いた時刻で決まるので、時刻だけを渡せば、同じ海を出せる
const KEY = 'minasoko-shown-sea'
const FRESH_MS = 30 * 60 * 1000

export function rememberShownSea(chosenAt: number) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ chosenAt, at: Date.now() }))
  } catch { /* 置けないときは、いまの時刻の海を出す */ }
}

/** 入口に出ていた海を選んだ時刻。入口から来ていないか、30 分より前なら、いまの時刻 */
export function shownSeaTime(): number {
  const now = Date.now()
  try {
    const { chosenAt, at } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
    if (Number.isFinite(chosenAt) && Math.abs(now - at) < FRESH_MS) return chosenAt
  } catch { /* 読めないときも、いまの時刻 */ }
  return now
}

/** 「南緯10.713度、東経93.380度」 */
export function pointInWords({ lat, lon }: { lat: number; lon: number }): string {
  return `${lat < 0 ? '南緯' : '北緯'}${Math.abs(lat).toFixed(3)}度、${lon < 0 ? '西経' : '東経'}${Math.abs(lon).toFixed(3)}度`
}
