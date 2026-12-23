'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { GazeRef } from '@/lib/scene/gaze'
import type { UnderwaterLight } from '@/lib/scene/light'
import { SKY_COLUMNS, SKY_ROWS } from '@/lib/scene/sky'
import { risingDepth } from '@/lib/schedule/rising'

// 水面を通り抜けるときの眺め：潜って水に入るとき（docs/rules-draft.md「水に入る」）と、浮上するとき（同「浮上する」）。
//
// 潜るとき
// - 水に入ると、一緒に巻き込んだ空気が白い泡になって、自分のまわりを昇っていく（泡の量と形は、作り手が決めたもの）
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
  uniform float uRays;     // 潜るときの光の筋の濃さ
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
      float angle = atan(off.x, off.z);
      float ray = noise(vec2(angle * 9.0, uTime * 0.35)) * noise(vec2(angle * 21.0 + 5.0, uTime * 0.5));
      float near = exp(-uDepth / 12.0) * smoothstep(0.02, 0.25, length(off)) * smoothstep(1.1, 0.3, length(off)) * smoothstep(0.02, 0.40, dir.y);
      col += uSunCol * uTint * ray * near * uBright * 0.35;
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

const foamShader = `
  precision highp float;
  uniform float uTime;
  uniform float uAspect;
  uniform float uFoam;   // 泡に包まれている割合 0..1
  uniform float uFilm;   // 顔を流れ落ちる水 0..1
  uniform float uSince;  // 水面を抜けてからの秒（抜ける前は負）
  uniform float uDive;   // 1：潜って水に入るとき、0：浮上するとき
  uniform vec3 uLit;     // 泡を照らす空の色
  uniform vec3 uShade;   // 泡の影の色（その海の色）
  uniform float uPixel;  // 1 画素の大きさ（画面の高さを 2 とする）
  varying vec2 vNdc;
  ${NOISE}

  // もくもくとした、空気の多い水のかたまり（丸いふくらみと、暗い谷）
  float billow(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * abs(2.0 * noise(p) - 1.0); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; a *= 0.52; }
    return v;
  }

  // 気泡ひとつひとつ。x：明るさ、y：濃さ。
  // 小さい泡ほど多く、小さい泡は光の点に見える。大きい泡は、縁の光が当たる側だけがうっすら光り、中は水が透けて見える
  vec2 bubbles(vec2 q, float scale, float seed, vec2 along, float streak, float crowd) {
    float ca = cos(seed * 1.9), sa = sin(seed * 1.9);
    mat2 spin = mat2(ca, sa, -sa, ca);   // 重ねる層ごとに向きを変え、升目に並んで見えないようにする
    vec2 r = spin * q * scale + seed * 17.3;
    r += (vec2(noise(r * 0.37), noise(r * 0.37 + 40.0)) - 0.5) * 1.3;
    vec2 id = floor(r);
    float h = hash(id + seed);
    // 泡は固まって昇るので、多い所と少ない所がある
    if (hash(id + seed + 5.1) > crowd * (0.35 + 1.1 * noise(id * 0.23 + seed))) return vec2(0.0);
    float size = 0.035 + 0.30 * pow(h, 6.0);
    float room = min(0.49, size * 1.15 + 0.02);
    vec2 at = fract(r) - mix(vec2(room), vec2(1.0 - room), vec2(hash(id + 31.7), hash(id + 57.9)));
    at = at * spin;   // 画面の向きへ戻す
    float ahead = dot(at, along);
    at -= along * ahead * (1.0 - 1.0 / (1.0 + streak));   // 速く流れる向きに、のびて見える
    float turn = atan(at.y, at.x);
    size *= 1.0 + 0.10 * smoothstep(0.1, 0.3, size) * sin(turn * 2.0 + uTime * 7.0 + h * 40.0);
    float aa = uPixel * scale / size;
    float d = length(at) / size;
    float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
    vec2 lit = normalize(vec2(0.35 + (h - 0.5) * 0.6, 0.9));
    float side = smoothstep(-0.5, 1.0, dot(at, lit) / max(length(at), 1e-4));
    float rim = smoothstep(0.55, 0.98, d) * disc * (0.10 + 0.62 * side * side);
    float glint = exp(-dot(at / size - lit * 0.60, at / size - lit * 0.60) * 34.0);
    float big = smoothstep(1.5, 5.0, size / (uPixel * scale));   // 点より大きく見えるか
    float soft = exp(-d * d * 2.2) * disc;
    float a = mix(soft * 0.75, rim + glint * 0.75 + disc * 0.05, big) / (1.0 + streak * 0.35);
    return vec2(a * (0.9 + 0.5 * glint * big), a);
  }

  void main() {
    vec2 p = vec2(vNdc.x * uAspect, vNdc.y);
    float t = max(uSince + 0.4, 0.0);
    // 潜るときは、下を向いた自分のほうへ泡が昇ってきて、まわりへ広がる。浮上では自分が昇るので、下へ流れる。
    // 近い泡ほど速く動く（遠い・中ほど・近いの三つを重ねる）
    vec2 far = uDive > 0.5 ? p / (1.0 + 0.35 * t) - vec2(0.0, 0.10 * t) : p + vec2(0.0, uSince * 0.8);
    vec2 mid = uDive > 0.5 ? p / (1.0 + 0.80 * t) - vec2(0.0, 0.22 * t) : p + vec2(0.0, uSince * 1.5);
    vec2 near = uDive > 0.5 ? p / (1.0 + 1.70 * t) - vec2(0.0, 0.35 * t) : p + vec2(0.0, uSince * 2.6);
    vec2 along = uDive > 0.5 ? normalize(p + vec2(0.001, 0.25)) : vec2(0.0, 1.0);
    float streak = uDive > 0.5 ? 3.0 * exp(-max(uSince, 0.0) * 1.6) : 1.6;

    vec2 warp = vec2(fbm(mid * 2.1 + 3.0), fbm(mid * 2.1 + 11.0)) - 0.5;
    vec2 a1 = far * 3.4 + warp * 1.1 + 20.0;
    vec2 b1 = near * 2.3 + warp * 1.6 + 4.0;
    float back = billow(a1);
    float front = billow(b1);
    // 上からの光で、ふくらみに明暗がつく
    float relief = (front - billow(b1 + vec2(0.05, 0.12))) * 1.5 + (back - billow(a1 + vec2(0.05, 0.12))) * 0.9;
    float cloud = 0.42 + (fbm(mid * 1.7 + 4.0) - 0.47) * 0.95 + (front + back - 0.72) * 0.55;
    // 細かい気泡のざらつき
    float grain = noise(mid * 95.0) * 0.5 + noise(near * 150.0 + 9.0) * 0.5;

    float edge = 1.0 - uFoam * 1.18;
    float body = smoothstep(edge - 0.06, edge + 0.55, cloud + (grain - 0.5) * 0.22);
    float around = smoothstep(edge - 0.45, edge + 0.10, cloud) * smoothstep(0.02, 0.25, uFoam);
    vec2 b = vec2(0.0);
    vec2 s = bubbles(near, 7.0, 1.0, along, streak, 0.30 * around);  b = max(b, s);
    s = bubbles(mid, 15.0, 2.0, along, streak, 0.45 * around);        b = max(b, s);
    s = bubbles(near, 24.0, 3.0, along, streak, 0.60 * around);       b = max(b, s);
    s = bubbles(mid, 46.0, 4.0, along, streak, 0.80 * around);        b = max(b, s * 0.85);
    s = bubbles(far, 74.0, 5.0, along, streak * 0.6, 0.90 * around);  b = max(b, s * 0.65);
    s = bubbles(far, 120.0, 6.0, along, streak * 0.6, 1.0 * around);  b = max(b, s * 0.5);

    float white = body * 0.95 + b.y * (1.0 - body * 0.8);
    float shade = 0.80 + relief + (grain - 0.5) * 0.16 + (cloud - 0.5) * 0.25;
    shade = mix(shade, 1.0 + 0.15 * b.x, clamp(b.y * (1.0 - body * 0.7), 0.0, 1.0));
    // 流れ落ちる水：縦に長い筋
    // 泡の影は、水を通った光なので、その海の色になる
    float deep = clamp((shade - 0.45) / 0.65, 0.0, 1.0);
    vec3 shadow = uShade;
    shadow = mix(vec3(0.55), shadow, smoothstep(0.12, 0.40, dot(uLit, vec3(0.3, 0.59, 0.11))));   // 暗いと、目は色が分からない
    vec3 tone = mix(shadow, vec3(1.06), deep * (0.55 + 0.45 * deep));
    float line = noise(vec2(p.x * 9.0 + fbm(p * 2.0) * 1.5, p.y * 0.9 + uSince * 1.7));
    float film = smoothstep(0.62, 0.95, line) * uFilm * 0.22;
    float a = max(white * 0.94, film);
    if (film > white * 0.94) tone = vec3(1.0);
    if (a < 0.004) discard;
    gl_FragColor = vec4(uLit * mix(1.05, 1.0, step(film, white * 0.94)) * tone, a);
  }
`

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
      ...Object.fromEntries(['uTime', 'uAspect', 'uFoam', 'uFilm', 'uSince', 'uDive', 'uPixel'].map((n) => [n, { value: 0 }])),
      uLit: { value: new THREE.Color(1, 1, 1) },
      uShade: { value: new THREE.Vector3(0.34, 0.6, 0.82) },
    },
    vertexShader, fragmentShader: foamShader, transparent: true, depthTest: false, depthWrite: false,
  }), [])
  useEffect(() => () => { back.dispose(); foam.dispose() }, [back, foam])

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
    const showBack = start.current != null && (dive ? diving && since > -0.2 && shownDepth.current < SIDE_LIGHT_M : rising || since < 0.8)
    const showFoam = start.current != null && since > -0.8 && since < (dive ? 5 : 2.4)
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
      u.uTime.value = t
      u.uAspect.value = size.width / Math.max(1, size.height)
      u.uSince.value = since
      u.uPixel.value = 2 / Math.max(1, size.height * state.viewport.dpr)
      u.uDive.value = dive ? 1 : 0
      u.uFoam.value = dive
        ? sm(since, -0.22, 0.12) * (1 - 0.45 * sm(since, 0.35, 1.6) - 0.55 * sm(since, 1.4, 4.6))
        : sm(since, -0.75, 0) * (1 - sm(since, 0.1, 1.3))
      u.uFilm.value = dive ? 0 : sm(since, 0.1, 0.5) * (1 - sm(since, 0.8, 2.3))
      const body = gaze.current.seaBody
      const most = Math.max(...body, 1e-6)
      ;(u.uShade.value as THREE.Vector3).set(...(body.map((v) => 0.34 + 0.46 * (v / most)) as [number, number, number]))
      if (sky) (u.uLit.value as THREE.Color).setRGB(...sky.foam)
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
