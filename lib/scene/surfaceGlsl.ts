import { WAVE_SETS } from './oceanWaves'

// 海面の眺め（components/scene/SurfaceView.tsx）と、星（Stars.tsx）、流れ星（Meteors.tsx）、泡（WaterPassage.tsx）が同じ式を使うための部品。
// 使う側で、同じ名前の uniform を宣言しておく

/** 入るとき、水の線は画面の下から上へ、波打ちながら通り過ぎる。海の眺めと泡（WaterPassage）が、同じ線を使う */
export const WATERLINE = /* glsl */ `
  float belowWaterline(vec2 ndc, float entered, float time) {
    float line = -1.35 + entered * 2.7 + 0.07 * sin(ndc.x * 2.1 + time * 2.3) + 0.03 * sin(ndc.x * 5.3 - time * 3.1);
    return smoothstep(-0.05, 0.05, line - ndc.y);
  }
`

export const NOISE_GLSL = /* glsl */ `
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
    return v;
  }
`

/** 雲。uClouds・uWind・uWindDir・uTime を使う */
export const CLOUD_GLSL = /* glsl */ `
  // 雲の模様の上の位置：地平線へ向かって細かく詰まる。風下へ流れる
  vec2 cloudPlace(float x, float y) {
    return vec2(x, 1.0) / (y + 0.16) * 0.62 + uWindDir * uTime * (0.004 + uWind * 0.020);
  }
  // 雲がおおう割合
  float cloudCover(vec2 cp) {
    return smoothstep(0.78 - uClouds * 0.62, 1.02 - uClouds * 0.50, fbm(cp * 1.5) + 0.12);
  }
`

/**
 * 空の上のもの（星と流れ星）を、海面の眺めと同じ見え方で置く。CLOUD_GLSL のあとに置く。
 * uAspect・uTanHalf・uLook・uZoom・uFocus・uClouds・uFog・uSnow・uRain を使う
 */
export const SKY_POINT_GLSL = /* glsl */ `
  // 向き d（右、上、前）が、画面のどこに見えるか（z は前にある度合い。0 以下なら見えない）。海面の眺めの、画面の点から向きを出す計算の逆
  vec3 onScreen(vec3 d) {
    float cl = cos(uLook), sl = sin(uLook);
    float ahead = d.z * cl + d.y * sl;
    vec2 c = vec2(d.x, d.y * cl - d.z * sl) / max(ahead, 1e-4);
    return vec3(uFocus + (vec2(c.x / uAspect, c.y) / uTanHalf - uFocus) * uZoom, ahead);
  }
  // 空の点 p（水平な向きを基準にした位置）の光が、雲と霧を通って届く割合
  float clearness(vec2 p) {
    float veil = clamp(uFog + uSnow * 0.35 + uRain * 0.22, 0.0, 1.0);
    float through = 1.0 - cloudCover(cloudPlace(p.x, p.y));
    through *= through * (1.0 - smoothstep(0.75, 1.0, uClouds));
    return through * (1.0 - veil * exp(-p.y * mix(12.0, 4.0, uFog)) * 0.92);
  }
`

/** 目から出た光線が海面に当たるか。uLong・uMiddle・uWindDir・uTop・uSteep を使う */
export const REACH_GLSL = /* glsl */ `
  const float LONG_TILE = ${WAVE_SETS[0].tile.toFixed(1)};
  const float MIDDLE_TILE = ${WAVE_SETS[1].tile.toFixed(1)};
  const float FAR = 5000.0;

  // 風の進む向きを x とした、海の上の位置
  vec2 toWind(vec2 p) { return vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x))); }
  vec2 fromWind(vec2 g) { return g.x * uWindDir + g.y * vec2(-uWindDir.y, uWindDir.x); }

  // 海面の高さ（m）。width（m）より細かい波は、ならして見る
  float surface(vec2 q, float width) {
    float l = log2(max(width, 0.001) * 256.0);
    return textureLod(uLong, q / LONG_TILE, l - log2(LONG_TILE)).r + textureLod(uMiddle, q / MIDDLE_TILE, l - log2(MIDDLE_TILE)).r;
  }

  // 目から出た光線が、海面に当たるまでの距離（m）。当たらなければ -1
  float reach(vec3 eye, vec3 d) {
    float t = 0.0;
    if (eye.y > uTop) {
      if (d.y >= 0.0) return -1.0;
      t = (uTop - eye.y) / d.y;
    }
    float before = 0.0, gapBefore = 1.0;
    // 水平より上へ向かう光線は、目が海面に近いと、細い波の山を飛び越えやすい。
    // 近くは細かく、遠くは大きく進めて、奥の波まで届かせる
    bool up = d.y > 0.0;
    for (int i = 0; i < 72; i++) {
      if (t > FAR || (!up && i >= 32)) break;
      vec3 p = eye + d * t;
      if (up && p.y > uTop) return -1.0;
      float gap = p.y - surface(toWind(p.xz), 0.04 * t);
      if (gap < 0.0) return max(0.05, i == 0 ? t : mix(before, t, gapBefore / max(gapBefore - gap, 1e-4)));
      before = t; gapBefore = gap;
      t += max(gap / (uSteep + max(-d.y, 0.0)), up ? 0.06 + mix(0.07, 0.13, smoothstep(5.0, 15.0, t)) * t : 0.13 * t);
    }
    if (d.y >= 0.0) return -1.0;
    // 波の谷では、目が平らな海面より低くなる。そのときは、最後に調べた所を海面とする（空が抜けて見えない）
    return eye.y > 0.0 ? min(-eye.y / d.y, 60000.0) : max(before, 0.05);
  }
`
