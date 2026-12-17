// うねり（docs/rules-draft.md「雪の動き」「見ている向き」）。
// 十分に育った海のうねり（Pierson–Moskowitz）の、いちばん強い波だけを使う、おおよその値。
// 風の速さ U（m/秒）から：有義波高 Hs = 0.21 U²/g、角振動数 ω = 0.877 g/U、波数 k = ω²/g（深い海の波）
const G = 9.81

export type Swell = {
  /** 波の高さの半分（振幅、m） */
  amplitude: number
  /** 角振動数（ラジアン/秒） */
  omega: number
  /** 波数（ラジアン/m） */
  k: number
}

export function swellFromWind(windSpeed: number): Swell {
  const u = Math.min(30, Math.max(0.5, windSpeed))
  const hs = (0.21 * u * u) / G
  const omega = (0.877 * G) / u
  return { amplitude: hs / 2, omega, k: (omega * omega) / G }
}

/** 深さ depthM（m）で、水の粒が描く円の半径（m）。深くなるほど e^(−kz) で弱まる */
export function orbitRadius(swell: Swell, depthM: number): number {
  return swell.amplitude * Math.exp(-swell.k * Math.max(0, depthM))
}
