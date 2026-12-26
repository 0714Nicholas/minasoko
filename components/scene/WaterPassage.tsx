'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { GazeRef } from '@/lib/scene/gaze'
import type { UnderwaterLight } from '@/lib/scene/light'
import { SKY_COLUMNS, SKY_ROWS } from '@/lib/scene/sky'
import { risingDepth } from '@/lib/schedule/rising'
import { WATERLINE } from '@/lib/scene/surfaceGlsl'
import { entering } from './SurfaceView'

// 水面を通り抜けるときの眺め：潜って水に入るとき（docs/rules-draft.md「水に入る」）と、浮上するとき（同「浮上する」）。
//
// 潜るとき
// - 水に入ると、一緒に巻き込んだ空気が白い泡になって、自分のまわりを昇っていく（泡の量と形は、作り手が決めたもの）。
//   泡は奥行きの違う何枚もの層に描き、手前ほど速く通り過ぎる
// - 泡が晴れると、浅い海。太陽が出ていれば、光の筋が深い所へ向かって差し込む。筋は、真下に近い一点へ集まって見える
// - 横のほうは、真下より少し明るい（水に散らされた光）
//
// 浮上するとき（見上げる）
// - 深い所では、上のほうがわずかに明るいだけ（光は水に散らされて、水面の形は見えない）
// - 近づくと、水面が見える。水から空気へ出る光は曲がるので、空の全部が、真上から約 48° の円の中に縮んで見える
//   （スネルの窓）。円の外は水面の裏側で、下の暗い水が映る。円の縁には、地平線のそばの空の色が集まる
// - 空の色は、入口の眺めと同じもの（lib/scene/sky.ts）。明るさは、その深さに届く光の決まりどおり
// - 水面を抜けるときは、白い泡に包まれる（泡の量と形は、作り手が決めたもの）
const REFRACTIVE_INDEX = 1.34
/** 水面の形が見える距離のめやす（m）。この距離で、見え方の差が約 1/3 になる */
const SIGHT_M = 14
/** 横からの光と光の筋を描くのは、この深さ（m）まで */
const SIDE_LIGHT_M = 70
/**
 * 潜るときに光の筋が集まる点を、真下からどれだけずらすか。作り手が決めた値。
 * 本当の向きに集めると、低い太陽では画面の端まで寄り、水面を見上げているように見えるので、真下の近くに置く
 */
const RAY_LEAN = 0.22

const vertexShader = `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`

const NOISE = `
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

const lookUpShader = `
  precision highp float;
  uniform float uTime;
  uniform float uAspect;
  uniform float uTanHalf;
  uniform float uUp;       // 水平より上へ向いている角度（ラジアン）
  uniform float uDepth;    // 水面までの距離（m）
  uniform float uBright;   // 水面のすぐ下を 1 とした、光の量
  uniform vec3 uTint;      // 残っている光の色
  uniform vec3 uDown;      // 下を向いて見える水の色（線形）
  uniform sampler2D uSky;
  uniform float uSkyHalf;
  uniform float uClouds;
  uniform float uWind;
  uniform float uSide;     // 横のほうの明るさを足す割合（深い所では 0）
  uniform vec3 uSun;       // 太陽（夜は月）の向き
  uniform float uRays;     // 光の筋の濃さ
  uniform vec3 uSunCol;    // その光の色と強さ
  varying vec2 vNdc;
  ${NOISE}

  vec3 skyAt(vec3 d) {
    float e = asin(clamp(d.y, 0.0, 1.0)) / 1.5707963;
    float s = clamp(atan(d.x, d.z) / uSkyHalf * 0.5 + 0.5, 0.0, 1.0);
    vec2 uv = vec2((s * ${SKY_COLUMNS - 1}.0 + 0.5) / ${SKY_COLUMNS}.0, (sqrt(e) * ${SKY_ROWS - 1}.0 + 0.5) / ${SKY_ROWS}.0);
    vec3 c = texture2D(uSky, uv).rgb;
    c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))) * 0.85, smoothstep(0.45, 1.0, uClouds) * 0.78);
    return pow(c, vec3(2.2));
  }

  // 水面の高さ（大きなうねりと、小さな波）
  float height(vec2 p) {
    float t = uTime;
    float h = sin(p.x * 0.55 + t * 0.9 + noise(p * 0.3) * 4.0) * 0.5 + sin(p.y * 0.8 - t * 1.1 + noise(p * 0.4 + 9.0) * 4.0) * 0.35;
    // 向きを変えて重ねる（同じ向きだと、波の形が角ばる）
    vec2 a = mat2(0.80, 0.60, -0.60, 0.80) * p;
    vec2 b = mat2(0.34, -0.94, 0.94, 0.34) * p;
    h += (noise(a * 1.3 + vec2(t * 0.8, -t * 0.5)) + noise(b * 1.6 + vec2(-t * 0.6, t * 0.7)) - 1.0) * 0.40;
    h += (noise(a * 3.7 + vec2(-t * 1.1, t * 0.9)) + noise(b * 4.4 + vec2(t, t * 0.4)) - 1.0) * 0.14;
    return h;
  }

  void main() {
    vec2 c = vec2(vNdc.x * uAspect, vNdc.y) * uTanHalf;
    float cu = cos(uUp), su = sin(uUp);
    vec3 dir = normalize(vec3(c.x, su + c.y * cu, cu - c.y * su));

    // 水に散らされた光：上ほど明るい
    vec3 above = skyAt(vec3(0.0, 0.5, 0.86)) * mix(uTint, vec3(0.45, 0.72, 1.0), 0.22) * uBright;
    float upward = pow(clamp(0.5 + 0.5 * dir.y, 0.0, 1.0), 7.0);
    float side = 1.0 + 1.8 * uSide * pow(1.0 - abs(dir.y), 1.5);
    vec3 glow = mix(uDown * side, above, upward);
    vec3 col = glow;

    if (dir.y > 0.02) {
      float path = uDepth / dir.y;
      float seen = exp(-path / ${SIGHT_M.toFixed(1)});
      vec2 p = dir.xz * path;
      float e = 0.04 + path * 0.012;
      float h0 = height(p);
      vec2 g = vec2(height(p + vec2(e, 0.0)) - h0, height(p + vec2(0.0, e)) - h0) / e;
      g *= (0.05 + uWind * 0.16);
      vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
      vec3 below = uDown * side * 1.05 + glow * 0.08;   // 水面の裏側に映る、下の水
      // 光が水から空気へ出られるか（0 より小さいと、水面で全部はね返る）。縁は、細かい波でぼやける
      float cosIn = max(dot(dir, n), 0.0);
      float out2 = 1.0 - ${(REFRACTIVE_INDEX * REFRACTIVE_INDEX).toFixed(4)} * (1.0 - cosIn * cosIn);
      float cosAir = sqrt(max(out2, 0.0004));
      float through = smoothstep(-0.05, 0.10, out2) * (1.0 - (0.02 + 0.98 * pow(1.0 - cosAir, 5.0)) * 0.8);
      vec3 air = normalize(${REFRACTIVE_INDEX.toFixed(2)} * dir + (cosAir - ${REFRACTIVE_INDEX.toFixed(2)} * cosIn) * n);
      vec3 light = skyAt(air);
      // 波の山と谷が、光を集めたり散らしたりする
      light *= 0.80 + 0.55 * smoothstep(-0.5, 1.0, h0);
      // 太陽や月の光。波で、きらきらと散る
      float toSun = max(dot(air, uSun), 0.0);
      light += uSunCol * (pow(toSun, 600.0) * 3.0 + pow(toSun, 40.0) * 0.25);
      vec3 surface = mix(below, light * mix(uTint, vec3(1.0), 0.6) * uBright, through);
      col = mix(glow, surface, seen);

      // 太陽の光の筋（水面の波が、光を集めたり散らしたりしてできる）
      vec3 sunIn = normalize(vec3(uSun.x / ${REFRACTIVE_INDEX.toFixed(2)}, 1.0, uSun.z / ${REFRACTIVE_INDEX.toFixed(2)}));
      vec3 off = dir - sunIn * dot(dir, sunIn);
      // 向きを円の上の点で表す（角度のままだと、一周したところに継ぎ目が出る）
      vec3 r1 = normalize(cross(sunIn, vec3(0.0, 0.0, 1.0)));
      vec2 round1 = normalize(vec2(dot(off, r1), dot(off, cross(sunIn, r1))) + 1e-5);
      float ray = noise(round1 * 6.0 + vec2(uTime * 0.20, -uTime * 0.13)) * noise(round1 * 15.0 + vec2(-uTime * 0.27, uTime * 0.18) + 5.0);
      float near = exp(-uDepth / 12.0) * smoothstep(0.02, 0.25, length(off)) * smoothstep(1.1, 0.3, length(off)) * smoothstep(0.02, 0.40, dir.y);
      col += uSunCol * uTint * ray * near * uBright * uRays * 0.35;
    } else {
      // 下を向いているとき：光の筋は、太陽と反対の側へ少しずれた、真下に近い一点へ集まる（RAY_LEAN）
      vec3 away = -normalize(vec3(uSun.x * ${RAY_LEAN.toFixed(2)}, 1.0, uSun.z * ${RAY_LEAN.toFixed(2)}));
      vec3 off = dir - away * dot(dir, away);
      vec3 e1 = normalize(cross(away, vec3(0.0, 0.0, 1.0)));
      vec3 e2 = cross(away, e1);
      float angle = atan(dot(off, e1), dot(off, e2));
      vec2 ring = vec2(cos(angle), sin(angle));
      // 斜めに差す光は水の中を長く通るので、赤が先に減る
      // 太い筋と細い筋を重ね、ゆっくり入れ替わらせる
      float broad = noise(ring * 4.0 + vec2(uTime * 0.16, -uTime * 0.10));
      float fine = noise(ring * 11.0 + vec2(-uTime * 0.22, uTime * 0.15) + 9.0) * 0.6 + noise(ring * 27.0 + vec2(uTime * 0.3, uTime * 0.2) + 31.0) * 0.4;
      float ray = smoothstep(0.25, 0.85, broad) * smoothstep(0.25, 0.90, fine);
      float reach = exp(-uDepth / 22.0) * smoothstep(0.05, 0.75, length(off)) * smoothstep(0.02, 0.45, -dir.y) * uSide * uRays;
      col += (uSunCol * 0.20 + above * 0.10 * (1.0 - smoothstep(0.5, 0.9, uClouds))) * mix(uTint, vec3(1.0), 0.12) * vec3(0.50, 0.85, 1.0) * ray * reach * uBright;
    }

    col = pow(min(max(col, 0.0), vec3(1.0)), vec3(1.0 / 2.2));
    col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0; // 暗いところで、色の段が見えないように
    gl_FragColor = vec4(col, 1.0);
  }
`

/** 乱数の絵の、一辺の大きさ（画素） */
const SCATTER = 128

/** どの画素にも、ばらばらの数が 4 つ入った絵。泡の場所と大きさ、かたまりの濃さを決めるのに使う */
function scatterTexture(): THREE.DataTexture {
  const data = new Uint8Array(SCATTER * SCATTER * 4)
  // いつも同じ絵になる乱数（xorshift）
  let x = 20261224
  for (let i = 0; i < data.length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    data[i] = (x >>> 11) & 255
  }
  const t = new THREE.DataTexture(data, SCATTER, SCATTER, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = t.minFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** 泡を何枚の奥行きに分けて描くか。多いほど、奥と手前の動きの差がなめらかになる */
const FOAM_LAYERS = 6

const foamShader = `
  precision highp float;
  uniform float uAspect;
  uniform float uFoam;    // 泡の多さ 0..1（1 で、まわりが真っ白になる）
  uniform float uPhase;   // 泡の中を進んだ長さ（1 で、奥行き 1 枚ぶん）
  uniform float uStreak;  // 速く動いているあいだ、泡がのびて見える割合
  uniform vec2 uCentre;   // 進んでいく先（画面の高さを 2 とした位置）。泡はここから広がって、横を通り過ぎる
  uniform float uEntered, uTime;   // 水に入った割合と時刻（水の線の位置）
  uniform float uDrain;   // 水面を抜けたあと、水が流れ落ちた割合 0..1
  uniform vec3 uLit;      // 泡を照らす空の色
  uniform vec3 uShade;    // 奥の泡の色（その海の色が重なる）
  uniform float uPixel;   // 1 画素の大きさ（画面の高さを 2 とする）
  varying vec2 vNdc;
  ${WATERLINE}
  // 乱数の絵（scatterTexture）から読む。式で毎回作るより、ずっと軽い
  uniform sampler2D uScatter;
  vec4 pick(vec2 id) { return texture2D(uScatter, (id + 0.5) / ${SCATTER}.0); }
  vec2 soft(vec2 p) {
    vec2 i = floor(p), f = p - i;
    return texture2D(uScatter, (i + f * f * (3.0 - 2.0 * f) + 0.5) / ${SCATTER}.0).rg;
  }

  // 細かい気泡の粒。遠くの小さい粒は光の点に、近くの粒はピントの外れたにじみに見える（輪郭の線は描かない）
  float specks(vec2 q, float px, vec2 along, float chance, float seed) {
    // 升目に並んで見えないように、段ごとにずらす
    q += seed;
    q.x += pick(vec2(floor(q.y), 77.0)).b * 7.0;
    vec2 id = floor(q);
    vec4 r = pick(id);
    if (r.a >= chance) return 0.0;
    // 出るか出ないかの境目に近い粒ほど小さくする。かたまりのふちで、粒の形が途中で切れない
    float h = 1.0 - r.a / max(chance, 0.001);
    float size = 0.09 + 0.17 * h * h;
    float wide = max(size, px);
    float room = min(0.40, wide * (1.2 + uStreak * 0.25));
    vec2 at = fract(q) - mix(vec2(room), vec2(1.0 - room), r.gb);
    at -= along * dot(at, along) * (1.0 - 1.0 / (1.0 + uStreak));
    float d = dot(at, at) / (wide * wide);
    return exp(-d * 2.6) * min(1.0, (size * size) / (px * px)) * smoothstep(0.0, 0.25, h) * (0.45 + 0.55 * h) / (1.0 + uStreak * 0.4);
  }

  void main() {
    vec2 screen = vec2(vNdc.x * uAspect, vNdc.y);
    // 水面を抜けると、泡まじりの水が、上から筋になって流れ落ちる
    float gone = 0.0;
    if (uDrain > 0.0) {
      float ragged = soft(vec2(screen.x * 1.7, 3.0)).r * 0.55 + soft(vec2(screen.x * 7.0, screen.y * 0.7 + 8.0)).r * 0.35 + soft(vec2(screen.x * 23.0, screen.y * 1.6)).r * 0.30;
      gone = smoothstep(-0.50, 0.50, screen.y - (1.7 - uDrain * 4.4) - ragged);
      if (gone > 0.995) discard;
      screen.y += uDrain * uDrain * 1.6;
    }
    // 潜るときは、水の線より下だけが泡になる
    if (uEntered < 1.0) gone = 1.0 - belowWaterline(vNdc, uEntered, uTime);
    if (gone > 0.995) discard;
    vec2 p = screen - uCentre;
    vec2 out1 = normalize(p + vec2(1e-4, 1e-4));
    float step1 = fract(uPhase), first = floor(uPhase);
    vec3 col = vec3(0.0);
    float left = 1.0;   // まだ奥が見えている割合
    // 手前から奥へ重ねる。手前の泡ほど速く広がり、横を通り過ぎて消える
    for (int i = 0; i < ${FOAM_LAYERS}; i++) {
      float z = (float(i) + 1.0 - step1) / ${FOAM_LAYERS}.0;
      float id = first + float(i);
      float a = id * 2.4;
      mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
      float zoom = 0.22 + z * 1.9;
      vec2 q = turn * p * zoom + pick(vec2(id, 11.0)).rg * 90.0;
      float seed = floor(pick(vec2(id, 23.0)).b * 90.0);
      float shown = smoothstep(0.02, 0.30, z) * (1.0 - smoothstep(${((FOAM_LAYERS - 1) / FOAM_LAYERS).toFixed(4)}, 1.0, z));
      if (shown < 0.01) continue;
      // 泡のかたまり：多い所と少ない所がある。ふちは、ひとつひとつの気泡にほどけていく
      vec2 bend = soft(q * 1.9 + 5.0) - 0.5;
      float many = soft(q * 1.4 + bend * 1.8).r * 0.56 + soft(q * 3.6 + bend * 2.6 + 9.0).r * 0.29 + soft(q * 9.0 + bend * 3.0 + 17.0).r * 0.15;
      float edge = 0.92 - uFoam * 0.72;
      float dense = smoothstep(edge, edge + 0.40, many);
      vec2 along = turn * out1;
      float few = dense + 0.10 * uFoam;
      float big = specks(q * 10.0, uPixel * zoom * 10.0, along, few * 0.32, seed);
      float mid = specks(q * 24.0, uPixel * zoom * 24.0, along, few * 0.62, seed + 2.3);
      float fine = dense < 0.02 ? 0.0 : specks(q * 53.0 + 7.0, uPixel * zoom * 53.0, along, dense * 0.80, seed + 4.9);
      float dots = big + mid + fine * 0.9;
      // 数えきれないほど細かい泡は、白いもやに見える
      float mist = dense * dense * (0.10 + 0.26 * uFoam * uFoam);
      float a1 = (1.0 - exp(-(mist + dots * 1.7))) * shown;
      // 上から光が当たるので、手前は白く、奥は水を通った光で青くなる。かたまりの厚い所ほど明るい
      vec3 tone = mix(vec3(1.08), uShade * 0.80, smoothstep(0.0, 0.95, z)) * (0.50 + 0.46 * smoothstep(0.20, 0.85, many) + min(dots, 1.0) * 0.46);
      col += left * a1 * tone;
      left *= 1.0 - a1;
      if (left < 0.01) break;
    }
    float alpha = (1.0 - left) * (1.0 - gone);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uLit * col / max(1.0 - left, 1e-3), alpha);
  }
`

/** 水面を抜けてから、顔の水が流れ落ちるまで（秒） */
const DRAIN_SECONDS = 1.7

/** 泡の中を進んだ長さ。水に入った勢いで速く始まり、だんだん落ち着く（潜るとき） */
function divePhase(since: number): number {
  return since < 0 ? since * 6.4 : 6 * 1.7 * (1 - Math.exp(-since / 1.7)) + 0.4 * since
}

const sm = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b)

export function WaterPassage({ gaze, divePulse = 0, diving = false, entrySeconds, surfacePulse = 0, riseSeconds = 6, rising = false, depthM, light, surfaceLevel, windSpeed = 0, clouds = 0 }: {
  gaze: GazeRef
  /** 潜り始めるたびに増える数と、押してから水に入るまでの長さ（秒） */
  divePulse?: number
  entrySeconds: number
  /** 沈んでいるあいだ（海底に着くまで） */
  diving?: boolean
  surfacePulse?: number
  riseSeconds?: number
  /** 浮上しているあいだ（水面を抜けるまで） */
  rising?: boolean
  depthM: number | null
  light: UnderwaterLight | null | undefined
  surfaceLevel: number
  windSpeed?: number
  clouds?: number
}) {
  const backRef = useRef<THREE.Mesh>(null)
  const foamRef = useRef<THREE.Mesh>(null)
  const seen = useRef(surfacePulse)
  const seenDive = useRef(divePulse)
  const start = useRef<{ kind: 'dive' | 'rise', at: number, fromM: number } | null>(null)
  const shownDepth = useRef(0)
  const { size } = useThree()

  const back = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ...Object.fromEntries(['uTime', 'uAspect', 'uUp', 'uDepth', 'uBright', 'uClouds', 'uWind', 'uSide', 'uRays'].map((n) => [n, { value: 0 }])),
      uTanHalf: { value: Math.tan((22.5 * Math.PI) / 180) },
      uSkyHalf: { value: 0.5 },
      uTint: { value: new THREE.Color(1, 1, 1) },
      uDown: { value: new THREE.Color(0, 0, 0) },
      uSky: { value: null },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(0, 0, 0) },
    },
    vertexShader, fragmentShader: lookUpShader, depthTest: false, depthWrite: false,
  }), [])
  const foam = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ...Object.fromEntries(['uAspect', 'uFoam', 'uPhase', 'uStreak', 'uDrain', 'uPixel', 'uTime', 'uEntered'].map((n) => [n, { value: 0 }])),
      uCentre: { value: new THREE.Vector2() },
      uScatter: { value: scatterTexture() },
      uLit: { value: new THREE.Color(1, 1, 1) },
      uShade: { value: new THREE.Vector3(0.34, 0.6, 0.82) },
    },
    vertexShader, fragmentShader: foamShader, transparent: true, depthTest: false, depthWrite: false,
  }), [])
  useEffect(() => () => { back.dispose(); foam.uniforms.uScatter.value.dispose(); foam.dispose() }, [back, foam])

  // 描く準備には時間がかかるので、入口の画面のうちに済ませておく（初めて水に入る瞬間に、画面が止まらないように）
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    const stage = new THREE.Scene()
    const plate = new THREE.PlaneGeometry(2, 2)
    stage.add(new THREE.Mesh(plate, back), new THREE.Mesh(plate, foam))
    void gl.compileAsync(stage, camera).catch(() => { /* 間に合わなければ、水に入るときに準備する */ })
    return () => plate.dispose()
  }, [gl, camera, back, foam])

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime
    if (surfacePulse !== seen.current) {
      seen.current = surfacePulse
      start.current = { kind: 'rise', at: t, fromM: depthM ?? 0 }
    }
    if (divePulse !== seenDive.current) {
      seenDive.current = divePulse
      start.current = { kind: 'dive', at: t, fromM: 0 }
      shownDepth.current = 0
    }
    const dive = start.current?.kind === 'dive'
    const s = start.current ? t - start.current.at : Infinity
    const since = s - (dive ? entrySeconds : riseSeconds)
    if (dive) shownDepth.current += ((depthM ?? 0) - shownDepth.current) * Math.min(1, delta * 1.5)
    const showBack = start.current != null && (dive ? diving && since > -0.2 && shownDepth.current < SIDE_LIGHT_M : rising || since < 1.6)
    const showFoam = start.current != null && since > (dive ? -0.35 : -2.1) && since < (dive ? 7 : DRAIN_SECONDS)
    if (backRef.current) backRef.current.visible = showBack
    if (foamRef.current) foamRef.current.visible = showFoam
    if (!showBack && !showFoam) return
    const sky = gaze.current.sky

    if (showBack && sky) {
      const u = back.uniforms
      u.uTime.value = t
      u.uAspect.value = size.width / Math.max(1, size.height)
      u.uUp.value = -gaze.current.pitch
      u.uDepth.value = dive
        ? Math.max(0.15, shownDepth.current)
        : Math.max(0.15, risingDepth(s * 1000, start.current!.fromM, riseSeconds * 1000))
      u.uSide.value = 1 - sm(u.uDepth.value, SIDE_LIGHT_M * 0.4, SIDE_LIGHT_M)
      const ratio = light && surfaceLevel > 0 ? Math.min(1, Math.pow(Math.max(0, light.level) / surfaceLevel, 2.8)) : 0
      // 押した瞬間は、いまの暗さから始める
      u.uBright.value = s < 0.1 ? ratio : THREE.MathUtils.lerp(u.uBright.value, ratio, Math.min(1, delta * 6))
      if (light) {
        const top = Math.max(...light.color, 1e-6)
        ;(u.uTint.value as THREE.Color).setRGB(light.color[0] / top, light.color[1] / top, light.color[2] / top, THREE.SRGBColorSpace)
      }
      if (state.scene.background instanceof THREE.Color) (u.uDown.value as THREE.Color).copy(state.scene.background)
      u.uSky.value = sky.texture
      u.uSkyHalf.value = sky.halfWidth
      u.uClouds.value = clouds / 100
      u.uWind.value = Math.min(1, windSpeed / 18)
      ;(u.uSun.value as THREE.Vector3).set(...sky.lightDir)
      ;(u.uSunCol.value as THREE.Color).setRGB(...sky.lightColour)
      u.uRays.value = sky.rays
    }
    if (showFoam) {
      const u = foam.uniforms
      const tanHalf = Math.tan((22.5 * Math.PI) / 180)
      u.uAspect.value = size.width / Math.max(1, size.height)
      u.uPixel.value = 2 / Math.max(1, size.height * state.viewport.dpr)
      // 潜るときは真下へ、浮上するときは真上へ進む。見ている向きから、それが画面のどこに当たるか
      const off = (dive ? gaze.current.pitch : -gaze.current.pitch) - Math.PI / 2
      ;(u.uCentre.value as THREE.Vector2).set(0, THREE.MathUtils.clamp((Math.tan(Math.max(-1.3, off)) / tanHalf) * (dive ? 1 : -1), dive ? -2.2 : -4, 4))
      u.uPhase.value = 100 + (dive ? divePhase(since) : since * 5 - 1.1 * since * Math.abs(since))
      u.uStreak.value = dive ? 2.2 * Math.exp(-Math.max(0, since) * 1.1) : 1.4
      u.uFoam.value = dive
        ? sm(since, -0.32, 0.12) * Math.exp(-0.27 * Math.max(0, since)) * (1 - sm(since, 4.5, 7))
        : 0.9 * sm(since, -2.1, 0.1)
      u.uTime.value = t
      u.uEntered.value = dive ? entering(since) : 1
      u.uDrain.value = dive ? 0 : Math.min(1, Math.max(0, since) / DRAIN_SECONDS)
      const body = gaze.current.seaBody
      const most = Math.max(...body, 1e-6)
      ;(u.uShade.value as THREE.Vector3).set(...(body.map((v) => {
        const shade = 0.34 + 0.46 * (v / most)
        // 見上げるときは、奥の泡にも水面からの光がよく当たる
        return dive ? shade : shade + (1 - shade) * 0.75
      }) as [number, number, number]))
      // 浮上では、水を通った光の色から、空の光の色へ、少しずつ変わる
      const inAir = dive ? 1 : sm(since, -1.2, 0.7)
      const lit = (i: number) => { const w = 0.72 + 0.28 * (body[i] / most); return sky!.foam[i] * (w + (1 - w) * inAir) }
      if (sky) (u.uLit.value as THREE.Color).setRGB(lit(0), lit(1), lit(2))
    }
  })

  return (
    <>
      <mesh ref={backRef} material={back} frustumCulled={false} renderOrder={-10} visible={false}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      <mesh ref={foamRef} material={foam} frustumCulled={false} renderOrder={110} visible={false}>
        <planeGeometry args={[2, 2]} />
      </mesh>
    </>
  )
}
