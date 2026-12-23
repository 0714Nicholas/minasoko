'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { computeSky, SKY_COLUMNS, SKY_ROWS } from '@/lib/scene/sky'
import type { DeepSeaCanvasProps } from './DeepSeaCanvas'
import { RISE_LOOK_UP, LOOK_DOWN, underwaterPitch } from '@/lib/scene/gaze'

// 入口の画面：いま潜っている回の海の、海面に立った眺め（docs/rules-draft.md「入口の画面」）。
// - 見ている向きは、月の方角（潜る海は月の出で決まるので、潜航の始まりには月が水平線のそばにある）
// - 空の色は物理で出す（lib/scene/sky.ts）。太陽と月は、本当の高さ・方角・大きさ（直径およそ 0.5°）
// - 風 → 波と白波、雲 → 空、雨・雪 → 降るもの、視程 → 霧。取得した天気にないもの（雷など）は描かない
// - 海そのものの色は、その海で人工衛星が測った、海から出てくる光の割合（Rrs）× 降りそそぐ光（lib/scene/sky.ts）
// - 暗いと、人の目には色が見えない（色の見え方 uColour）
// 潜ると、水面を抜けて水の中へ入り、そのあとは消える（水の中の景色は、正直な光の決まりで見える）
// 見ている向き（lib/scene/gaze.ts）も、ここで毎フレーム決めて、水の中のものと分け合う。
// 潜る瞬間は、水面に立ったまま下を向き、目の前の海面が近づいて、水に入る。境目の線は描かない
// （水面で上下が分かれた絵は、半分水に入れたカメラの見え方で、人の目には見えないため）。
// 水に入ったあとの色は、その海から上がってくる光の色（海そのものの色）。そこから先は水の中の背景が引き継ぐ

// 潜る瞬間と浮上する瞬間の長さ（秒）。水面を抜ける時刻に、FathomApp が水の音を合わせて鳴らす
export const DIVE_MOMENT_SECONDS = 7.5
// 浮上：水の中を昇る長さは深さで変わる（lib/schedule/rising.ts、riseSeconds で受け取る）。
// 水面を抜けてから、立っている目の高さに戻るまでの長さ（秒）
export const EMERGE_SECONDS = 2.8

const FOV_DEG = 45 // DeepSeaCanvas のカメラと同じ縦の画角
const HORIZON_NDC = -0.16 // 水平線を、画面の真ん中より少し下に置く（少し上を見ている）
const SUN_RADIUS_DEG = 0.27
const MOON_RADIUS_DEG = 0.26
// 潜る瞬間の進み具合（0..1）。水に入るのは 0.28（水の音が鳴る時刻、FathomApp と同じ）
export const ENTRY_AT = 0.28
// 水に入る直前に、どこまで下を向いているか
const LOOK_AT_ENTRY = (55 * Math.PI) / 180

const vertexShader = `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`

const fragmentShader = `
  precision highp float;
  uniform float uTime;
  uniform float uWind;
  uniform float uRain;
  uniform float uSnow;
  uniform float uClouds;
  uniform float uFog;
  uniform float uReady;
  uniform vec3 uSeaBody; // 海そのものの色（物理で出した、目に見える色）
  uniform float uDay;     // 地平線のあたりの明るさから決めた、昼らしさ 0..1
  uniform float uColour;  // 目が色を感じられる割合 0..1
  uniform float uStars;   // 星が見える割合
  uniform float uAspect;
  uniform float uTanHalf;
  uniform float uPixel;   // 1 ピクセルの大きさ（tan の単位）
  uniform sampler2D uSky;
  uniform float uSkyHalf; // 空の表の左右の端の角度（ラジアン）
  uniform vec2 uSunP;
  uniform float uSunOn;
  uniform vec3 uSunCol;
  uniform vec2 uMoonP;
  uniform float uMoonOn;
  uniform vec3 uMoonCol;
  uniform float uMoonIllum;
  uniform vec2 uMoonLimb;   // 画面の上で、月の光っている側の真ん中が向く向き（太陽の方）
  uniform vec2 uMoonNorth;  // 画面の上で、月の北が向く向き
  uniform vec2 uSquash;     // 大気の屈折で、太陽と月が縦につぶれる割合（x：太陽、y：月）
  uniform sampler2D uMoonMap; // 月の表側の明るさ（NASA の地図から作ったもの）
  uniform float uMoonMapOn;
  uniform float uUnder;   // 水に入った割合
  uniform float uEye;     // 目の高さ（水面に立っているときを 1 とした割合）。水に入る前に、海面が近づく
  uniform float uOpacity;
  uniform vec2 uWindDir;
  uniform float uLook;    // 水平線より上へ向いている角度（ラジアン、下を向くと負）
  varying vec2 vNdc;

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

  // 波の高さ。風が強いほど峰がとがる
  float waves(vec2 p) {
    float t = uTime * (0.22 + uWind * 0.35);
    vec2 dir = length(uWindDir) > 0.01 ? normalize(uWindDir) : vec2(0.0, 1.0);
    float swell = sin(dot(p, dir) * 0.9 - t * 1.3 + noise(p * 0.35) * 3.0) * 0.5 + 0.5;
    float chop = 1.0 - abs(noise(p * vec2(1.1, 2.0) - dir * t * 1.2) * 2.0 - 1.0);
    float fine = 1.0 - abs(noise(p * vec2(2.7, 4.6) - dir * t * 1.6) * 2.0 - 1.0);
    return swell * 0.45 + pow(chop, 1.0 + uWind) * 0.38 + fine * 0.17;
  }

  // 物理で出した空の色（列は左右、行は高さ）。厚い雲の下では色が抜ける
  vec3 skyAt(float x, float y) {
    float e = atan(max(y, 0.0)) / 1.5707963;
    float t = sqrt(clamp(e, 0.0, 1.0));
    float s = clamp(atan(x) / uSkyHalf * 0.5 + 0.5, 0.0, 1.0);
    vec2 uv = vec2((s * ${SKY_COLUMNS - 1}.0 + 0.5) / ${SKY_COLUMNS}.0, (t * ${SKY_ROWS - 1}.0 + 0.5) / ${SKY_ROWS}.0);
    vec3 c = texture2D(uSky, uv).rgb;
    float lum = dot(c, vec3(0.3, 0.59, 0.11));
    return mix(c, vec3(lum) * 0.85, smoothstep(0.45, 1.0, uClouds) * 0.78);
  }

  void main() {
    // 画面の点を、見ている向きで傾けて、水平な向きを基準にした位置（gnomonic）にする
    vec2 c = vec2(vNdc.x * uAspect, vNdc.y) * uTanHalf;
    float cl = cos(uLook), sl = sin(uLook);
    float fwd = max(cl - c.y * sl, 0.02);
    vec2 p = vec2(c.x, c.y * cl + sl) / fwd;
    float horizon = sin(uTime * 0.27) * (0.002 + uWind * 0.006);
    float flakes = 0.0; // 手前を降る雨と雪が、太陽と月をさえぎる割合
    float y = p.y - horizon;
    float day = uDay;
    vec3 haze = skyAt(p.x, 0.0);
    vec3 col;
    float cover = 0.0;

    if (y > 0.0) {
      col = skyAt(p.x, y);
      // 雲：地平線へ向かって細かく詰まる。風下へ流れる
      vec2 cp = vec2(p.x, 1.0) / (y + 0.16) * 0.62 + uWindDir * uTime * (0.004 + uWind * 0.020);
      cover = smoothstep(0.78 - uClouds * 0.62, 1.02 - uClouds * 0.50, fbm(cp * 1.5) + 0.12);
      vec3 cloudCol = mix(skyAt(p.x, 0.05) * 1.10 + 0.01, skyAt(p.x, 0.6) * 0.95, fbm(cp * 2.3 + 7.0));
      // 星：暗くて雲のないところだけ
      vec2 sg = p * 60.0;
      vec2 sc = fract(sg) - 0.5;
      float star = smoothstep(0.12, 0.0, length(sc)) * step(0.93, hash(floor(sg)));
      star *= 0.55 + 0.45 * sin(uTime * 0.6 + hash(floor(sg) + 3.0) * 6.28);
      col += star * uStars * smoothstep(0.01, 0.12, y) * 0.5;
      col = mix(col, cloudCol, cover * 0.88);
    } else {
      float h = -y;
      float dist = 0.30 * uEye / (h + 0.012);
      vec2 w = vec2(p.x * dist * 2.0, dist * 2.0);
      float e = 0.05 + dist * 0.03;
      float h0 = waves(w);
      vec2 g = vec2(waves(w + vec2(e, 0.0)) - h0, waves(w + vec2(0.0, e)) - h0) / e;
      float amp = (0.10 + uWind * 0.55) * smoothstep(26.0, 1.5, dist);
      float facing = clamp(0.5 - g.y * amp * 1.5, 0.0, 1.0);
      float fres = mix(0.22, 0.92, pow(clamp(1.0 - h * 2.4, 0.0, 1.0), 2.2));
      // 海面に映る空（波の向きで、映る高さが変わる）
      vec3 refl = skyAt(p.x, 0.02 + facing * 0.35);
      // 海そのものの色（その海で測った色 × 降りそそぐ光）
      vec3 body = uSeaBody;
      col = mix(body, refl, clamp(fres * (0.45 + facing * 0.65), 0.0, 1.0));
      col += body * smoothstep(0.55, 0.95, h0) * 0.8 * amp;
      // 海面に伸びる太陽と月の光の道（雲があれば弱い）
      float glint = exp(-pow((p.x - uSunP.x) * (6.0 - h * 4.0), 2.0) * 2.6) * smoothstep(0.50, 0.98, h0);
      col += uSunCol * glint * uSunOn * smoothstep(-0.02, 0.05, uSunP.y) * (1.0 - uClouds * 0.85) * 0.5;
      float mglint = exp(-pow((p.x - uMoonP.x) * (6.0 - h * 4.0), 2.0) * 2.6) * smoothstep(0.50, 0.98, h0);
      col += uMoonCol * mglint * uMoonOn * smoothstep(-0.02, 0.05, uMoonP.y) * uMoonIllum * (1.0 - uClouds * 0.85) * (1.0 - day) * 0.3;
      // 白波：約 5 m/s から立ち始める
      float cap = smoothstep(0.92 - uWind * 0.30, 1.02 - uWind * 0.16, h0 + noise(w * 3.2) * 0.14);
      col = mix(col, haze * 0.75 + 0.1 * day + 0.03, cap * smoothstep(0.24, 0.62, uWind) * 0.72);
      col = mix(col, haze, smoothstep(10.0, 26.0, dist) * 0.82);
    }

    // 霧と雪煙は、水平線から包む
    float veil = clamp(uFog + uSnow * 0.35 + uRain * 0.22, 0.0, 1.0);
    float veilA = veil * exp(-abs(y) * mix(12.0, 4.0, uFog)) * 0.92;
    col = mix(col, haze * 0.96, veilA);

    // 雨：風で斜めに流れる細い筋
    if (uRain > 0.01) {
      for (int i = 0; i < 2; i++) {
        float k = float(i);
        vec2 q = vec2(p.x - p.y * uWindDir.x * (0.06 + uWind * 0.40), p.y) * vec2(60.0 + k * 30.0, 5.0 + k * 2.0);
        q.y += uTime * (3.4 + k) + hash(vec2(floor(q.x), k)) * 9.0;
        float drop = step(1.0 - uRain * 0.55, hash(floor(q) + k * 17.0));
        vec2 f = fract(q);
        float streak = drop * smoothstep(0.5, 0.0, abs(f.x - 0.5) * 2.6) * f.y * (1.0 - f.y) * 4.0;
        col += streak * (0.03 + 0.06 * day);
        flakes += streak * 0.15;
      }
    }
    // 雪：奥行きの違う 3 層
    if (uSnow > 0.01) {
      for (int i = 0; i < 3; i++) {
        float k = float(i);
        vec2 q = p * (16.0 + k * 10.0);
        q += vec2(-uTime * (0.15 + uWind * 2.0) * uWindDir.x + sin(uTime * 0.5 + q.y) * 0.25, uTime * (0.55 + k * 0.15));
        vec2 id = floor(q);
        vec2 f = fract(q) - 0.5 - (vec2(hash(id), hash(id + 5.0)) - 0.5) * 0.55;
        float flake = smoothstep(0.17, 0.02, length(f)) * step(1.0 - 0.2 - uSnow * 0.55, hash(id + k * 11.0));
        col += flake * (0.34 - k * 0.07) * (0.25 + 0.75 * day);
        flakes += flake;
      }
    }

    // 天気が届くまでは、霧のなかの静かな海。届いたら、ゆっくり晴れていく
    vec3 mist = mix(vec3(0.03, 0.05, 0.07), vec3(0.08, 0.11, 0.14), smoothstep(-0.4, 0.4, p.y));
    mist += (fbm(p * 5.0 + vec2(uTime * 0.03, 0.0)) - 0.5) * 0.04;
    col = mix(mist, col, uReady);

    // 水に入ると、その海から上がってくる光の色だけが見える（境目の線は描かない）
    col = mix(col, uSeaBody, uUnder);

    // 人の目：暗いと、色が見えない
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(vec3(lum), col, uColour);

    // 太陽と月の円盤（本当の大きさ）。とても明るいので、まわりの暗さとは別に、目に色が見える。
    // どちらも、空に貼るのではなく、空の光に足す（手前の空気の光は、円盤の前にもある）。
    // 霧・雪・雨・雲は、円盤の手前にあるので、そのぶん弱める。水平線のそばでは、大気の屈折で縦につぶれる
    float through = (1.0 - cover) * (1.0 - veilA) * (1.0 - clamp(flakes, 0.0, 1.0));
    if (uUnder < 0.5) {
      vec2 sv = vec2(p.x, y) - uSunP;
      sv.y /= uSquash.x;
      float sd = length(sv);
      float sr = max(${Math.tan((SUN_RADIUS_DEG * Math.PI) / 180)}, uPixel * 1.2);
      float sun = smoothstep(sr + uPixel, sr - uPixel, sd) * uSunOn * step(0.0, y) * through;
      col = mix(col, uSunCol, sun);
      // まぶしさ（目の中で、明るい光がにじむ）
      col += uSunCol * exp(-sd / (sr * 6.0)) * 0.35 * uSunOn * step(0.0, uSunP.y) * (1.0 - cover) * (1.0 - veilA);

      vec2 dv = vec2(p.x, y) - uMoonP;
      dv.y /= uSquash.y;
      float mr = max(${Math.tan((MOON_RADIUS_DEG * Math.PI) / 180)}, uPixel * 1.2);
      float dm = length(dv);
      float disc = smoothstep(mr + uPixel, mr - uPixel, dm) * step(0.0, y);
      // 満ち欠け：光っている側（太陽の方）を軸にして、明暗の境目を決める
      vec2 ax = vec2(dot(dv, uMoonLimb), dot(dv, vec2(-uMoonLimb.y, uMoonLimb.x))) / mr;
      float lit = smoothstep(-0.10, 0.10, ax.x - (1.0 - 2.0 * uMoonIllum) * sqrt(max(0.0, 1.0 - ax.y * ax.y)));
      // 表面の模様：月の北を上にした、表側の明るさ（平均を 1 にしたもの）
      vec2 lp = vec2(dot(dv, vec2(uMoonNorth.y, -uMoonNorth.x)), dot(dv, uMoonNorth)) / mr;
      float albedo = uMoonMapOn > 0.5 ? texture2D(uMoonMap, lp * 0.5 + 0.5).r * 2.0 : 1.0;
      // 昼の空では、空そのものが明るいので、月は淡く見える。欠けた側も、地球の照り返しでかすかに光る
      float strength = mix(1.0, 0.3, day);
      col += uMoonCol * (0.04 + 0.96 * lit) * albedo * disc * uMoonOn * through * strength;
      // 月のまわりのにじみ（空気と目で散る光）。明るい月ほど、霧が濃いほど広く、昼の空では見えない
      float glow = exp(-dm / (mr * (4.0 + uFog * 6.0))) * 0.20 * uMoonIllum * uMoonIllum * (1.0 - day);
      col += uMoonCol * glow * uMoonOn * step(-0.01, uMoonP.y) * (1.0 - cover * 0.6) * (1.0 - clamp(flakes, 0.0, 1.0));
    }

    gl_FragColor = vec4(col, uOpacity);
  }
`

const sm = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b)

// 大気の屈折で、見える高さが上がる量（度）。Bennett (1982)、気温 10℃・1010 hPa のとき
function refraction(altDeg: number): number {
  const h = Math.max(-1.5, altDeg)
  return 1 / Math.tan(((h + 7.31 / (h + 4.4)) * Math.PI) / 180) / 60
}
// 円盤の縦の大きさが、屈折で何倍になるか（上の縁と下の縁の、上がり方の差から）
function squash(altDeg: number, radiusDeg: number): number {
  const top = altDeg + radiusDeg, bottom = altDeg - radiusDeg
  return Math.max(0.5, Math.min(1, (top + refraction(top) - bottom - refraction(bottom)) / (2 * radiusDeg)))
}
// 高さと方位（度）を、見ている向きから見た向き（右、上、前）にする
function viewVector(altDeg: number, azDeg: number, viewAzimuth: number): THREE.Vector3 {
  const d = (wrap(azDeg - viewAzimuth) * Math.PI) / 180
  const a = (altDeg * Math.PI) / 180
  return new THREE.Vector3(Math.sin(d) * Math.cos(a), Math.sin(a), Math.cos(d) * Math.cos(a))
}
// 向きを、画面の上の位置にする（水平な向きを基準にした gnomonic。シェーダーの p と同じ）
function place(altDeg: number, azDeg: number, viewAzimuth: number, target: THREE.Vector2): number {
  const v = viewVector(altDeg, azDeg, viewAzimuth)
  if (v.z <= 0.05) return 0
  target.set(v.x / v.z, v.y / v.z)
  return 1
}
// 画面の上で、点 from から、空の大円に沿って点 to へ向かう向き（長さ 1）
function towardOnScreen(fromAlt: number, fromAz: number, toAlt: number, toAz: number, viewAzimuth: number, fromP: THREE.Vector2, out: THREE.Vector2) {
  const f = viewVector(fromAlt, fromAz, viewAzimuth)
  const t = viewVector(toAlt, toAz, viewAzimuth)
  const step = t.clone().addScaledVector(f, -t.dot(f))
  if (step.lengthSq() < 1e-10 || f.z <= 0.05) return
  const near = f.clone().addScaledVector(step.normalize(), 0.002)
  if (near.z <= 0) return
  out.set(near.x / near.z - fromP.x, near.y / near.z - fromP.y)
  if (out.lengthSq() > 0) out.normalize()
}

// 月の表側の明るさの地図（public/moon/nearside.png）。北が上、東（危難の海の側）が右の、正射図
const BLANK = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat)
BLANK.needsUpdate = true
let moonMapCache: THREE.Texture | null = null
function useMoonMap(): THREE.Texture {
  const [map, setMap] = useState<THREE.Texture>(moonMapCache ?? BLANK)
  useEffect(() => {
    if (moonMapCache) return
    let cancelled = false
    new THREE.TextureLoader().load('/moon/nearside.png', (tex) => {
      tex.minFilter = THREE.LinearMipmapLinearFilter
      tex.magFilter = THREE.LinearFilter
      moonMapCache = tex
      if (!cancelled) setMap(tex)
    }, undefined, () => {})
    return () => { cancelled = true }
  }, [])
  return map
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const wrap = (deg: number) => ((deg + 540) % 360) - 180

export function SurfaceView({
  windSpeed = 0, clouds = 0, rainAmount = 0, snowAmount = 0, fog = 0, sunAltitude = 0, sunAzimuth = 180, seaReady = false,
  divePulse = 0, surfacePulse = 0, windDeg = 0,
  moonAltitude = -90, moonAzimuth = 90, moonIllumination = 0, atSurface = true, seaColour = null,
  moonPoleAltitude = 90, moonPoleAzimuth = 0,
  landing = 0, gaze, riseSeconds = 6,
}: DeepSeaCanvasProps) {
  const meshRef = useRef<THREE.Mesh>(null)
  const seen = useRef({ dive: divePulse, surface: surfacePulse })
  const moment = useRef<{ kind: 'dive' | 'surface', start: number, pitch: number } | null>(null)
  const pitch = useRef(0)
  const started = useRef(false)
  const { size } = useThree()
  const aspect = size.width / Math.max(1, size.height)
  const tanHalf = Math.tan(((FOV_DEG / 2) * Math.PI) / 180)
  const halfWidthDeg = (Math.atan(aspect * tanHalf) * 180) / Math.PI
  // 月の方を向く。月が画面の少し右に見えるよう、向きを少しだけ左へずらす
  const viewAzimuth = moonAzimuth - halfWidthDeg * 0.45

  const texture = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(SKY_COLUMNS * SKY_ROWS * 4), SKY_COLUMNS, SKY_ROWS, THREE.RGBAFormat)
    t.magFilter = THREE.LinearFilter
    t.minFilter = THREE.LinearFilter
    t.needsUpdate = true
    return t
  }, [])
  useEffect(() => () => texture.dispose(), [texture])

  // 月の表側の明るさの地図（まだ届いていないときは、模様なし）
  const moonMap = useMoonMap()

  // 空は、太陽と月が動くのに合わせて計算し直す（高さと方角を 0.2° 単位に丸めて、計算の回数を抑える）
  const r = (v: number) => Math.round(v * 5) / 5
  const sky = useMemo(() => computeSky({
    sunAltitude: r(sunAltitude), sunAzimuth: r(sunAzimuth), moonAltitude: r(moonAltitude), moonAzimuth: r(moonAzimuth),
    moonIllumination: r(moonIllumination), clouds: Math.round(clouds), viewAzimuth: r(viewAzimuth), halfWidthDeg: r(halfWidthDeg),
    rrs: seaColour?.rrs,
  }), [sunAltitude, sunAzimuth, moonAltitude, moonAzimuth, moonIllumination, clouds, viewAzimuth, halfWidthDeg, seaColour]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ;(texture.image.data as Uint8Array).set(sky.texture)
    texture.needsUpdate = true
  }, [sky, texture])

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ...Object.fromEntries(
        ['uTime', 'uWind', 'uRain', 'uSnow', 'uClouds', 'uFog', 'uReady', 'uDay', 'uColour', 'uStars', 'uAspect', 'uTanHalf',
          'uPixel', 'uSkyHalf', 'uSunOn', 'uMoonOn', 'uMoonIllum', 'uMoonMapOn', 'uUnder', 'uEye', 'uOpacity', 'uLook']
          .map((name) => [name, { value: 0 }]),
      ),
      uSky: { value: texture },
      uSeaBody: { value: new THREE.Color() },
      uSunP: { value: new THREE.Vector2() },
      uMoonP: { value: new THREE.Vector2() },
      uSunCol: { value: new THREE.Color() },
      uMoonCol: { value: new THREE.Color() },
      uWindDir: { value: new THREE.Vector2(0, 1) },
      uMoonLimb: { value: new THREE.Vector2(1, 0) },
      uMoonNorth: { value: new THREE.Vector2(0, 1) },
      uSquash: { value: new THREE.Vector2(1, 1) },
      uMoonMap: { value: BLANK as THREE.Texture },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }), [texture])
  useEffect(() => () => material.dispose(), [material])

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1)
    const u = material.uniforms
    const ease = (name: string, target: number, speed: number) => {
      u[name].value = THREE.MathUtils.lerp(u[name].value, target, Math.min(1, delta * speed))
    }
    u.uTime.value = state.clock.elapsedTime
    const speed = u.uReady.value < 0.02 ? 1000 : 1.2
    ease('uWind', THREE.MathUtils.clamp(windSpeed / 18, 0, 1), speed)
    ease('uRain', THREE.MathUtils.clamp(Math.log1p(rainAmount) / Math.log1p(10), 0, 1), speed)
    ease('uSnow', THREE.MathUtils.clamp(Math.log1p(snowAmount * 4) / Math.log1p(8), 0, 1), speed)
    ease('uClouds', clouds / 100, speed)
    ease('uFog', fog, speed)
    ;(u.uSeaBody.value as THREE.Color).lerp(new THREE.Color(...sky.seaBody), Math.min(1, delta * (speed > 100 ? 1000 : 1.2)))
    ease('uDay', clamp01((sky.horizonLevel - 0.3) / 0.6), speed)
    ease('uColour', sky.colour, speed)
    ease('uStars', clamp01((0.45 - sky.horizonLevel) / 0.15) * (1 - clouds / 100), speed)
    ease('uReady', seaReady ? 1 : 0, 1.3)
    u.uAspect.value = aspect
    u.uTanHalf.value = tanHalf
    u.uPixel.value = (2 * tanHalf) / Math.max(1, size.height)
    u.uSkyHalf.value = (halfWidthDeg * Math.PI) / 180
    // 太陽と月の位置（見ている向きからの角度を、画面の上の位置にする）。
    // 見える高さは、大気の屈折で少し上がる（Bennett の式）。上の縁と下の縁で上がり方が違うので、縦につぶれる
    const sunApp = sunAltitude + refraction(sunAltitude)
    const moonApp = moonAltitude + refraction(moonAltitude)
    const sunP = u.uSunP.value as THREE.Vector2
    const moonP = u.uMoonP.value as THREE.Vector2
    u.uSunOn.value = place(sunApp, sunAzimuth, viewAzimuth, sunP)
    u.uMoonOn.value = place(moonApp, moonAzimuth, viewAzimuth, moonP) * (moonApp > -1 ? 1 : 0)
    ;(u.uSquash.value as THREE.Vector2).set(squash(sunAltitude, SUN_RADIUS_DEG), squash(moonAltitude, MOON_RADIUS_DEG))
    ;(u.uSunCol.value as THREE.Color).setRGB(...sky.sunDisc)
    ;(u.uMoonCol.value as THREE.Color).setRGB(...sky.moonDisc)
    u.uMoonIllum.value = moonIllumination
    // 画面の上で、月から太陽の方へ（光っている側）と、月の北の方へ（模様の向き）
    towardOnScreen(moonApp, moonAzimuth, sunApp, sunAzimuth, viewAzimuth, moonP, u.uMoonLimb.value as THREE.Vector2)
    towardOnScreen(moonApp, moonAzimuth, moonPoleAltitude, moonPoleAzimuth, viewAzimuth, moonP, u.uMoonNorth.value as THREE.Vector2)
    u.uMoonMap.value = moonMap
    u.uMoonMapOn.value = moonMap.image && (moonMap.image as { width?: number }).width! > 1 ? 1 : 0
    const to = ((windDeg + 180) * Math.PI) / 180
    const dir = u.uWindDir.value as THREE.Vector2
    dir.lerp(new THREE.Vector2(Math.sin(to - (viewAzimuth * Math.PI) / 180), Math.cos(to - (viewAzimuth * Math.PI) / 180)), Math.min(1, delta * (speed > 100 ? 1000 : 0.8)))

    // 潜る瞬間：下を向き、海面が近づき、水に入る。浮上する瞬間はその逆
    const t = state.clock.elapsedTime
    if (divePulse !== seen.current.dive) { seen.current.dive = divePulse; moment.current = { kind: 'dive', start: t, pitch: pitch.current } }
    if (surfacePulse !== seen.current.surface) { seen.current.surface = surfacePulse; moment.current = { kind: 'surface', start: t, pitch: pitch.current } }
    let under = 0, eye = 1
    // 見ている向き：水面では水平線、水の中では lib/scene/gaze.ts の決まり
    let look = atSurface ? 0 : underwaterPitch(landing)
    const m = moment.current
    if (m?.kind === 'dive') {
      const d = clamp01((t - m.start) / DIVE_MOMENT_SECONDS)
      // 水面に立ったまま下を向き、海面が近づいて（目の高さが下がって）、水に入る
      eye = 1 - 0.85 * sm(d, 0.04, ENTRY_AT)
      under = sm(d, ENTRY_AT - 0.015, ENTRY_AT + 0.02)
      // 入るまでに 55° 下を向き、水の中で真下を向き終える
      look = d < ENTRY_AT
        ? m.pitch + (LOOK_AT_ENTRY - m.pitch) * sm(d, 0.0, ENTRY_AT)
        : LOOK_AT_ENTRY + (LOOK_DOWN - LOOK_AT_ENTRY) * sm(d, ENTRY_AT, 0.7)
      if (d >= 1) moment.current = null
    } else if (m?.kind === 'surface') {
      const s = t - m.start
      under = 0
      eye = 0.15 + 0.85 * sm(s, riseSeconds, riseSeconds + EMERGE_SECONDS)
      // 暗いうちに顔を上げ、水面を見上げながら昇る（WaterPassage）。抜けるときに、水平線へ戻す
      const up = m.pitch + (-RISE_LOOK_UP - m.pitch) * sm(s, 0.2, riseSeconds * 0.42)
      const atBreach = -14 * Math.PI / 180
      look = up + (atBreach - up) * sm(s, riseSeconds - 1.1, riseSeconds + 0.3)
      look *= 1 - sm(s, riseSeconds + 0.2, riseSeconds + EMERGE_SECONDS)
      if (s >= riseSeconds + EMERGE_SECONDS) moment.current = null
    }
    // 潜る瞬間と浮上する瞬間のほかは、ゆっくり向きを変える（着地の進み具合は 1 秒ごとに届くため）
    pitch.current = m ? look : pitch.current + (look - pitch.current) * Math.min(1, delta * 1.5)
    if (gaze) gaze.current.pitch = pitch.current
    // 海面の眺めの真ん中は、水平線より少し上（水平線を画面の真ん中より少し下に置く）。そこから下へ傾ける
    u.uLook.value = Math.atan(-HORIZON_NDC * tanHalf) - pitch.current
    if (gaze) {
      const sunUp = sunAltitude > -1
      const strength = sunUp ? sm(sunAltitude, -1, 8) * (1 - clouds / 100 * 0.9) : moonIllumination * sm(moonAltitude, -1, 8) * 0.4 * (1 - clouds / 100 * 0.9)
      const v = sunUp ? viewVector(sunAltitude, sunAzimuth, viewAzimuth) : viewVector(moonAltitude, moonAzimuth, viewAzimuth)
      const disc = sunUp ? sky.sunDisc : sky.moonDisc
      const mid = (Math.round(SKY_ROWS * 0.6) * SKY_COLUMNS + 2) * 4
      gaze.current.sky = {
        texture,
        halfWidth: (halfWidthDeg * Math.PI) / 180,
        lightDir: [v.x, v.y, v.z],
        lightColour: [disc[0] * strength, disc[1] * strength, disc[2] * strength],
        rays: sunUp ? 1 : 0.35,
        foam: [0, 1, 2].map((k) => Math.min(1, 0.03 + (sky.texture[mid + k] / 255) * 1.1)) as [number, number, number],
      }
    }
    if (gaze) gaze.current.seaBody = [u.uSeaBody.value.r, u.uSeaBody.value.g, u.uSeaBody.value.b]
    // 水の中に居るあいだは、水に入った色のまま
    if (!atSurface && moment.current == null) { under = 1; eye = 0.15 }
    u.uUnder.value = under
    u.uEye.value = eye
    // 水面にいるあいだと、水に入るまでと、浮上する瞬間だけ見える。
    // 水に入ったら、すぐに消えて、同じ色の水の中の背景に引き継ぐ（泡や雪が見えるように）
    const inWater = m?.kind === 'dive' && clamp01((t - m.start) / DIVE_MOMENT_SECONDS) > ENTRY_AT + 0.01
    // 浮上では、上の光が見えている水の中から、海面の眺めへ、そのまま溶けるように替わる
    const rising = m?.kind === 'surface' && t - m.start < riseSeconds - 0.2
    const show = !rising && (atSurface || (moment.current != null && !inWater)) ? 1 : 0
    // 開いたときに水面にいるなら、はじめから見せる（水の中のものが透けて見えないように）
    if (!started.current) { started.current = true; u.uOpacity.value = show }
    u.uOpacity.value = THREE.MathUtils.lerp(u.uOpacity.value, show, Math.min(1, delta * (show ? (m?.kind === 'surface' ? 4 : 1.5) : inWater ? 10 : 0.8)))
    if (meshRef.current) meshRef.current.visible = u.uOpacity.value > 0.003
  })

  return (
    <mesh ref={meshRef} material={material} frustumCulled={false} renderOrder={100}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  )
}
