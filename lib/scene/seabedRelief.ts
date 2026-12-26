import * as THREE from 'three'

// 海底の目の前の質感（docs/rules-draft.md「自分の灯り」）。
// 500 m ごとのデータでは、足もとの泥や砂の形は分からない。深海の泥の海底でふつうに見られる形
// （なだらかな起伏、低い盛り上がり、小さな穴、細かい粒）を、作り手が描く。生き物そのものは描かない。
// 一度だけ画像に描いておき、あとはそれを読むだけにする（海底に長く居ても、電池を使いすぎないように）。
// 画像の中身：RG＝傾き、B＝色の濃淡、A＝くぼみ（1：平ら、0：穴の底）

/** 画像 1 枚が表す広さ（m）。端がつながるように描くので、並べて敷ける */
export const RELIEF_TILE_M = 8
/** RG に入れる傾きの範囲（±） */
export const RELIEF_SLOPE = 0.7
const SIZE = 1024

const fragmentShader = `
  precision highp float;
  varying vec2 vUv;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  // 端がつながる雑音（n：画像 1 枚に入る升目の数）
  float noise(vec2 uv, float n, float seed) {
    vec2 p = uv * n, i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    #define H(o) hash(mod(i + o, n) + seed)
    return mix(mix(H(vec2(0.0)), H(vec2(1.0, 0.0)), u.x), mix(H(vec2(0.0, 1.0)), H(vec2(1.0)), u.x), u.y) - 0.5;
  }
  // 低い盛り上がりと、穴。x：高さ（m）、y：くぼみ
  vec2 bumps(vec2 uv, float n, float seed, float often, float radius, float high, float hole) {
    vec2 p = uv * n, i = floor(p), f = fract(p);
    vec2 sum = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 c = mod(i + o, n) + seed;
      if (hash(c) > often) continue;
      vec2 at = (o + 0.15 + 0.7 * vec2(hash(c + 3.1), hash(c + 8.7)) - f) * (${RELIEF_TILE_M}.0 / n);
      float a = hash(c + 5.5) * 6.283;
      at = mat2(cos(a), sin(a), -sin(a), cos(a)) * at;
      at.x *= 0.75 + 0.5 * hash(c + 1.7);
      float r = radius * (0.45 + 0.9 * hash(c + 12.9) * hash(c + 12.9));
      float d = length(at) / r;
      sum.x += high * r / radius * exp(-d * d * 1.6);
      if (hash(c + 21.3) < hole) {
        // 穴の大きさは、盛り上がりの 0.24 倍（72.338 = 1 / 0.24³）
        float pit = exp(-d * d * d * 72.338);
        sum.x -= high * 0.9 * pit;
        sum.y += pit;
      }
    }
    return sum;
  }
  vec2 ground(vec2 uv) {
    vec2 w = uv + vec2(noise(uv, 7.0, 3.0), noise(uv, 7.0, 13.0)) * 0.035;
    float h = noise(w, 4.0, 1.0) * 0.26 + noise(w, 9.0, 2.0) * 0.11 + noise(w, 21.0, 4.0) * 0.040;
    h += noise(uv, 53.0, 5.0) * 0.012 + noise(uv, 127.0, 6.0) * 0.0045 + noise(uv, 311.0, 7.0) * 0.0018;
    vec2 a = bumps(uv, 6.0, 31.0, 0.55, 0.30, 0.060, 0.45);
    vec2 b = bumps(uv, 17.0, 47.0, 0.45, 0.10, 0.018, 0.55);
    vec2 c = bumps(uv, 41.0, 71.0, 0.30, 0.030, -0.006, 0.0);
    return vec2(h + a.x + b.x + c.x, a.y + b.y);
  }
  void main() {
    float e = 1.0 / ${SIZE}.0;
    float m = 2.0 * e * ${RELIEF_TILE_M}.0;
    // 真ん中と、右・左・上・下。5 回並べて書かず、くり返しにする。
    // 上の穴の式を 1 行にまとめたことと合わせて、Windows での準備が 20 秒以上から 0.5 秒ほどになった（絵は同じ）
    vec2 here = vec2(0.0), slope = vec2(0.0);
    for (int k = 0; k < 5; k++) {
      vec2 o = k == 1 ? vec2(e, 0.0) : k == 2 ? vec2(-e, 0.0) : k == 3 ? vec2(0.0, e) : k == 4 ? vec2(0.0, -e) : vec2(0.0);
      vec2 g = ground(vUv + o);
      if (k == 0) here = g;
      slope += g.x * o;
    }
    slope /= e * m;
    float tone = 0.5 + noise(vUv, 5.0, 81.0) * 0.30 + noise(vUv, 23.0, 82.0) * 0.22 + noise(vUv, 180.0, 83.0) * 0.30 + noise(vUv, 400.0, 84.0) * 0.30;
    gl_FragColor = vec4(clamp(slope / ${(RELIEF_SLOPE * 2).toFixed(2)} + 0.5, 0.0, 1.0), clamp(tone, 0.0, 1.0), 1.0 - clamp(here.y, 0.0, 1.0));
  }
`

/** 海底の質感の画像を入れる場所を作る（中身は createReliefBake で描く） */
export function createRelief(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(SIZE, SIZE, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: Math.min(8, gl.capabilities.getMaxAnisotropy()),
  })
}

/** 1 こまに描く帯の高さ（画素）。一度に描くと重いので、何こまかに分ける */
const STRIP = 128

/** 海底の質感を target に描くもの。draw を、true が返るまで 1 こまに 1 回ずつ呼ぶ */
export function createReliefBake(target: THREE.WebGLRenderTarget) {
  const material = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader, depthTest: false, depthWrite: false,
  })
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  plate.frustumCulled = false
  const stage = new THREE.Scene()
  stage.add(plate)
  const camera = new THREE.Camera()
  let at = 0
  return {
    stage, camera, target,
    restart() { at = 0 },
    draw(gl: THREE.WebGLRenderer) {
      const before = gl.getRenderTarget()
      target.scissorTest = true
      target.scissor.set(0, at, SIZE, STRIP)
      gl.setRenderTarget(target)
      gl.render(stage, camera)
      gl.setRenderTarget(before)
      at = (at + STRIP) % SIZE
      return at === 0
    },
    dispose() {
      plate.geometry.dispose()
      material.dispose()
    },
  }
}
