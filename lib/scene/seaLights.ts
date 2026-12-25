// 生き物の光（docs/rules-draft.md「生き物の光」）。
// 深い海の生き物の多くは、何かが当たったり水が揺れたりすると青く光る。じっとしていれば、ほとんど光らない（Widder ほか 1989）。
// だから、沈んでいる自分のまわりだけで光る。灯りをつけていると見えないので、途中で灯りを消す

/**
 * 当たると光る生き物の数（1 立方メートルあたり）。
 * カーボベルデ沖の観測（Priede ほか 2006：500〜999 m で 26.7、2,000〜2,499 m で 1.6、2,500 m より深い所で 0.5）を通る、おおよその式。
 * ほかの海の数は分からないので、どの海でも同じにする
 */
export function lightSources(depthM: number): number {
  return Math.max(0.5, 26.7 * Math.exp((750 - depthM) * 0.001876))
}

/** 体の広さ（平方メートル）と、当たる数のうち画面に出す割合。どちらも作り手が決めた値（ぜんぶ出すと、にぎやかすぎるため） */
const BODY_M2 = 0.5
const SHOWN = 1 / 10
/** 1 秒に見せる光の数。深さによる減り方は観測どおり、数は減らしてある */
export function lightsPerSecond(depthM: number, sinkSpeed: number): number {
  return lightSources(depthM) * BODY_M2 * Math.max(0, sinkSpeed) * SHOWN
}

/** 灯りを消しておく深さ（m）と、消え終わる・つき終わるまでに進む深さ（m）。作り手が決めた値 */
const OFF_FROM = 600
const OFF_TO = 1200
const FADE_M = 75
/** 海底に着くまでに、灯りをつけて沈む深さ（m）と、消しておく深さの、いちばん短い長さ（m） */
const BEFORE_SEABED = 300
const SHORTEST_OFF = 300
/** 灯りの明るさ 0..1。海底に着く前には、必ずつける。消しておく所が短くなりすぎる浅い海では、ずっとつけておく */
export function lampOn(depthM: number | null, seabedM: number | null): number {
  if (depthM == null || seabedM == null) return 1
  const to = Math.min(OFF_TO, seabedM - BEFORE_SEABED)
  if (to - OFF_FROM < SHORTEST_OFF) return 1
  const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }
  return 1 - smooth((depthM - OFF_FROM) / FADE_M) * (1 - smooth((depthM - to) / FADE_M))
}
