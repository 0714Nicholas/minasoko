'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { computeSky, SKY_COLUMNS, SKY_ROWS } from '@/lib/scene/sky'
import type { DeepSeaCanvasProps } from './DeepSeaCanvas'
import { RISE_LOOK_UP, LOOK_DOWN, underwaterPitch } from '@/lib/scene/gaze'
import { advanceFalling, createFalling, FALLING_GLSL, rainFallSpeed, SNOW_FALL_SPEED } from '@/lib/scene/falling'
import { createOceanField } from '@/lib/scene/oceanField'
import type { OffscreenList } from '@/lib/scene/offscreen'
import { showersNow } from '@/lib/scene/meteors'
import { heightHere, seaFromWind, WAVE_SETS } from '@/lib/scene/oceanWaves'
import { starField } from '@/lib/scene/stars'
import { CLOUDY } from '@/lib/scene/moonWord'
import { CLOUD_GLSL, NOISE_GLSL, REACH_GLSL, WATERLINE } from '@/lib/scene/surfaceGlsl'
import { refraction } from '@/lib/weather/places'
import { Meteors } from './Meteors'
import { Stars } from './Stars'

// 入口の画面：いま潜っている回の海の、海面に立った眺め（docs/rules-draft.md「入口の画面」）。
// - 見ている向きは、月の方角（潜る海は月が昇って間もない海なので、潜航の始まりには月が水平線の少し上にある）
// - 空の色は物理で出す（lib/scene/sky.ts）。太陽と月は、本当の高さ・方角・大きさ（直径およそ 0.5°）
// - 風 → 波の高さと間隔、白波（lib/scene/oceanWaves.ts）、雲 → 空、雨・雪 → 降るもの、視程 → 霧。取得した天気にないもの（雷など）は描かない
// - 海そのものの色は、その海で人工衛星が測った、海から出てくる光の割合（Rrs）× 降りそそぐ光（lib/scene/sky.ts）
// - 暗いと、人の目には色が見えない（色の見え方 uColour）
// - 星は、その海からその時刻に見える本物の星と惑星（lib/scene/stars.ts、./Stars.tsx）。流星群の時期には流れ星も（lib/scene/meteors.ts、./Meteors.tsx）
// - 日食と月食のときは、欠けた形と暗さを描き、形が分かるように、海と空ごと最大 2 倍に寄る
// 潜ると、水面を抜けて水の中へ入り、そのあとは消える（水の中の景色は、正直な光の決まりで見える）
// 見ている向き（lib/scene/gaze.ts）も、ここで毎フレーム決めて、水の中のものと分け合う。
// 潜る瞬間は、前を見たまま海面へ近づいて、水に入る。入る約0.6秒だけ、水の線が下から上へ通り過ぎる
// （上下が分かれたまま止まる絵は描かない）。
// 水に入ったあとの色は、その海から上がってくる光の色（海そのものの色）。そこから先は水の中の背景が引き継ぐ

// 潜る瞬間と浮上する瞬間の長さ（秒）。水面を抜ける時刻に、FathomApp が水の音を合わせて鳴らす
export const DIVE_MOMENT_SECONDS = 7.5
// 浮上：水の中を昇る長さは深さで変わる（lib/schedule/rising.ts、riseSeconds で受け取る）。
// 水面を抜けてから、立っている目の高さに戻るまでの長さ（秒）
export const EMERGE_SECONDS = 3.8

const FOV_DEG = 45 // DeepSeaCanvas のカメラと同じ縦の画角
const HORIZON_NDC = -0.16 // 水平線を、画面の真ん中より少し下に置く（少し上を見ている）
const SUN_RADIUS_DEG = 0.27
const MOON_RADIUS_DEG = 0.26
// 日食と月食のとき、どこまで寄るか（倍）。太陽と月は画面で 10 ポイントほどしかなく、そのままでは欠けに気づかないため（作り手が決めた）
const ECLIPSE_ZOOM = 2
// そのとき、太陽や月が入口の文字にかからない高さ（画面の縦の位置、-1..1）。これより上へ出るなら、寄りかたを弱める
const ECLIPSE_TOP_NDC = 0.46
// ほとんど隠れて、残りが糸のように細くなったときの、見せる太さ（ポイント）。残った太陽は細くてもまぶしく、消えては見えない
const THIN_SUN_PX = 1.2
// 皆既月食の月の色。赤さと明るさは作り手が決めた（本物は、そのときの地球の空気の汚れで、明るい橙から黒に近い赤まで変わる）
const COPPER = 'vec3(0.66, 0.24, 0.12)'
// 「潜る」を押してから、ふだんの広さに戻すまでの長さ（秒）。水に入る（2.1 秒）より前に戻し終える
const ZOOM_OUT_SECONDS = 1.7
// 潜る瞬間の進み具合（0..1）。水に入るのは 0.28（水の音が鳴る時刻、FathomApp と同じ）
export const ENTRY_AT = 0.28
// 水に入る直前に、どこまで下を向いているか
/** 水の線が画面を通り過ぎるのにかかる長さの半分（秒） */
const ENTERING_HALF = 0.32

/** 顔が水に入っていく割合。since は、水に入る時刻からの秒 */
export const entering = (since: number) => THREE.MathUtils.smoothstep(since, -ENTERING_HALF, ENTERING_HALF)

const vertexShader = `
  uniform float uTime;
  uniform float uWind;
  uniform vec2 uWindDir;
  uniform float uClouds;
  uniform vec2 uSunP;
  uniform vec2 uMoonP;
  varying vec2 vNdc;
  varying float vSunPath;  // 太陽と月の光が、手前の雲を通って海に届く割合。画面のどこでも同じ値なので、ここで 1 度だけ計算する
  varying float vMoonPath;
  varying float vMoonShown; // 月の円盤が見えてよい割合
  ${NOISE_GLSL}
  ${CLOUD_GLSL}
  // 空の点 at の手前の雲を通る光。1 点だけだと細かい模様で明るさが揺れるので、月の直径ほどずらした 4 点と平均する。
  // 円盤は、目の見え方に直したあとの色を雲のぶんだけ弱めている。海の光は直す前の色なので、2.2 乗すると同じ弱まり方になる
  float pathThrough(vec2 at) {
    float cover = cloudCover(cloudPlace(at.x, max(at.y, 0.0005))) * 0.2;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 1.5707963;
      cover += cloudCover(cloudPlace(at.x + cos(a) * 0.009, max(at.y + sin(a) * 0.009, 0.0005))) * 0.2;
    }
    return pow(max(1.0 - cover, 0.0), 2.2);
  }
  void main() {
    vNdc = position.xy;
    vSunPath = pathThrough(uSunP);
    // 入口で「月が雲に隠れています」と言う雲の量（70%）になったら、雲の切れ間にも月を出さない
    vMoonShown = 1.0 - smoothstep(${(CLOUDY / 100 - 0.08).toFixed(2)}, ${(CLOUDY / 100 + 0.01).toFixed(2)}, uClouds);
    vMoonPath = pathThrough(uMoonP) * vMoonShown;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`

const fragmentShader = `
  precision highp float;
  const float SHORT_TILE = ${WAVE_SETS[2].tile.toFixed(1)};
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
  uniform float uEye;     // 目の高さ（m、波のないときの海面から）
  uniform float uTop;     // いちばん高い波の高さ（m）
  uniform float uSteep;   // いちばん急な波の傾き
  uniform vec3 uSlopeVar; // 波の組ごとの、傾きの分散（長い波、中くらい、短い波）
  uniform vec2 uChop;     // 中くらいの波と短い波の傾きを、実測の傾きに近づける倍率
  uniform float uRipple;  // 絵に入らない、さざ波の傾きの分散
  uniform vec2 uCrestAt;  // 長い波の高さの標準偏差（m）と、白波の多さ 0..1
  uniform sampler2D uLong;
  uniform sampler2D uMiddle;
  uniform sampler2D uShort;
  uniform float uOpacity;
  uniform vec2 uWindDir;
  uniform float uLook;    // 水平線より上へ向いている角度（ラジアン、下を向くと負）
  uniform vec4 uEclipse;  // 日食：太陽の半径を 1 とした、月の真ん中の位置（右、上）と半径（日食でなければ 0）、描く強さ 0..1
  uniform float uSunLight; // 日食で弱まった、太陽の光の割合
  uniform vec4 uShadow;   // 月食：月の半径を 1 とした、地球の影の真ん中の位置（右、上）と、本影と半影の半径（月食でなければ 0）
  uniform float uCopper;  // 皆既が近いほど強く見える、影の中の赤い光 0..1
  uniform float uMoonLight; // 月食のあいだも月に届いている、太陽の光の割合
  uniform float uZoom;    // 画面を寄せる倍率（ふだんは 1）と、寄せる中心
  uniform vec2 uFocus;
  varying vec2 vNdc;
  varying float vSunPath;
  varying float vMoonPath;
  varying float vMoonShown;
  ${WATERLINE}
  ${NOISE_GLSL}
  ${CLOUD_GLSL}
  ${REACH_GLSL}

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

  ${FALLING_GLSL}
  vec3 lin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }

  // 海面に映る空。d は光が来る向き。厚い雲があれば、雲の明るさに寄る
  vec3 mirrored(vec3 d, float blur) {
    float e = abs(asin(clamp(d.y, -1.0, 1.0))) + blur;
    float x = d.z > 0.05 ? d.x / d.z : sign(d.x) * 20.0;
    vec3 sky = skyAt(x, tan(min(e, 1.5)));
    return mix(sky, skyAt(x, 0.7), uClouds * 0.45);
  }

  // 太陽や月の光が、波にきらきらと映る量。spread は、細かい波の傾きの分散
  float glitter(vec3 light, vec3 view, vec2 slope, float spread) {
    vec3 h = normalize(light + view);
    vec2 need = -h.xz / max(h.y, 0.05) - slope;
    return exp(-dot(need, need) / (2.0 * spread)) / (6.2831853 * spread) * 0.02;
  }

  // 海面に伸びる光の道。through は、手前の雲を通ってまっすぐ届く割合。
  // 残りは雲のなかで散って、淡く広くにじんで映る（にじみの強さと広さは作り手が決めた）
  float lightPath(vec2 at, vec3 view, vec2 slope, float spread, float through) {
    vec3 light = normalize(vec3(at, 1.0));
    float path = glitter(light, view, slope, spread) * through;
    if (through < 0.99) path += glitter(light, view, slope, spread + 0.04) * 0.3 * (1.0 - through);
    return path;
  }

  // 海の色。d は見ている向き、t は海面までの距離（m）
  vec3 sea(vec3 eye, vec3 d, float t, vec3 haze) {
    vec2 at = (eye + d * t).xz;
    vec2 q = toWind(at);
    // 1 画素が海の上でおおう幅。遠いほど、浅い角度ほど広い。それより細かい波は、ざらつきとして扱う
    float across = max(t * uPixel, 0.002);
    float width = across / sqrt(clamp(-d.y + 0.03, 0.03, 1.0));
    float l = log2(width * 256.0);
    vec4 a = textureLod(uLong, q / LONG_TILE, l - log2(LONG_TILE));
    vec4 b = textureLod(uMiddle, q / MIDDLE_TILE, l - log2(MIDDLE_TILE));
    vec4 c = textureLod(uShort, q / SHORT_TILE, l - log2(SHORT_TILE));
    vec2 slope = fromWind(a.gb + b.gb * uChop.x + c.gb * uChop.y);
    vec3 seen = 1.0 - vec3(smoothstep(4.0, 9.0, log2(width)), smoothstep(1.0, 5.3, log2(width)), smoothstep(-2.5, 2.3, log2(width)));
    float spread = dot(uSlopeVar, 1.0 - seen) + uRipple;
    // すぐ目の前では、さざ波も見える
    float near = 1.0 - smoothstep(2.0, 14.0, t);
    float gathered = 0.0;
    if (near > 0.0) {
      vec2 r = at * 5.0 + uWindDir * -uTime * 0.7;
      float n0 = fbm(r);
      slope += (vec2(fbm(r + vec2(0.12, 0.0)), fbm(r + vec2(0.0, 0.12))) - n0) / 0.12 * sqrt(uRipple) * 0.55 * near;
      // 顔が海面に近づくと、指の先ほどの細かい波まで見え、波が集めた光で水の中に明るい所と暗い所ができる
      float close = 1.0 - smoothstep(0.35, 2.4, t);
      if (close > 0.0) {
        // 短い波の絵を縮めて使う
        vec4 m = textureLod(uShort, q * 5.0 / SHORT_TILE + slope * 0.05, max(l - log2(SHORT_TILE) + 2.3, 0.0));
        slope += fromWind(m.gb) * uChop.y * 0.7 * close;
        gathered = close * clamp(0.45 + (m.g + m.b) * 2.0, 0.0, 1.0);
      }
    }
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
    vec3 view = -d;
    float facing = max(dot(n, view), 0.02);
    float rough = sqrt(spread * 0.5);   // 1 方向あたりの、傾きのばらつき
    float fres = 0.02 + 0.98 * pow(1.0 - facing, 5.0 * exp(-2.69 * rough)) / (1.0 + 22.7 * pow(rough, 1.5));
    vec3 refl = mirrored(reflect(d, n), rough * 0.9 * (1.0 - facing));
    vec3 body = uSeaBody * (1.0 + 0.5 * gathered * gathered);
    // 波の山では、向こう側から来た光が透けて、海の色が明るく見える
    float crest = smoothstep(0.3, 2.2, (a.r + b.r) / max(uTop * 0.33, 0.05));
    // 空の色も海の色も、目の見え方に直したあとの色なので、そのまま混ぜる
    vec3 col = lin(mix(body * (0.82 + 0.40 * crest), refl, clamp(fres, 0.0, 1.0)));

    // 海面に伸びる太陽と月の光の道。手前の雲が濃いほど弱く、ぼやける（円盤の見え方と合わせる）。
    // 空がすっかり雲なら、にじみも映らない。水平線から顔を出すまで（中心が、半径のぶんだけ下にあるあいだ）も映らない
    float clear = 1.0 - smoothstep(0.85, 1.0, uClouds);
    col += lin(uSunCol) * lightPath(uSunP, view, slope, spread, vSunPath) * fres * uSunOn * smoothstep(-0.0047, 0.05, uSunP.y) * clear * 9.0 * uSunLight;
    col += lin(uMoonCol) * lightPath(uMoonP, view, slope, spread, vMoonPath) * fres * uMoonOn * smoothstep(-0.0045, 0.05, uMoonP.y) * uMoonIllum * uMoonLight * clear * (1.0 - uDay) * 3.0;

    // 白波：高い波の山で砕け、泡はしばらく残って薄れる。風の向きに、すじになってのびる
    float foam = b.a * smoothstep(-1.3, 1.0, a.r / max(uCrestAt.x, 0.02));
    // 強い風では、うすい泡の細いすじが、風の向きに途切れながら並び、ゆっくり流される
    float fine = 1.0 - smoothstep(0.3, 3.0, width);
    float streaky = smoothstep(0.50, 1.0, uCrestAt.y) * fine * smoothstep(5.0, 16.0, t);
    vec2 drift = vec2(q.x - uTime * 0.4, q.y);
    if (streaky > 0.0) streaky *= smoothstep(0.45, 0.75, noise(drift * vec2(0.03, 0.09) + 31.0));
    if (foam > 0.02 || streaky > 0.01) {
      vec2 bend = q + (vec2(noise(q * 0.7), noise(q * 0.7 + 19.0)) - 0.5) * 0.7;
      float lace = noise(bend * vec2(0.45, 1.3)) * 0.35 + (1.0 - abs(noise(bend * vec2(1.3, 3.1) + 7.0) * 2.0 - 1.0)) * 0.28 + noise(bend * vec2(4.0, 7.0) + 3.0) * 0.22 + noise(bend * vec2(15.0, 21.0) + 5.0) * 0.15;
      // 近くでは、泡の細かい粒と穴が見える
      if (width < 0.10) lace += ((noise(q * 34.0) - 0.5) * 0.22 + (noise(q * 83.0) - 0.5) * 0.16) * (1.0 - smoothstep(0.02, 0.10, width));
      foam = mix(foam * 0.6, smoothstep(0.80, 1.34, foam * 0.58 + lace * 1.15) * smoothstep(0.02, 0.30, foam), fine);
      if (streaky > 0.01) {
        drift.y += (noise(q * 0.12) - 0.5) * 3.0;
        foam += streaky * smoothstep(0.60, 0.92, noise(drift * vec2(0.22, 2.6)) * 0.6 + noise(drift * vec2(0.7, 6.5) + 11.0) * 0.4) * 0.38 * (0.25 + 0.75 * lace);
      }
      vec3 white = lin(skyAt(d.x / max(d.z, 0.05), 0.5)) * (0.75 + 0.75 * lace) + 0.004;
      col = mix(col, white, clamp(foam, 0.0, 1.0) * 0.85);
    }
    // 遠くの海は、あいだの空気に溶ける
    float air = 1.0 - exp(-t / (9000.0 / (1.0 + uWind * 1.5 + uRain * 5.0 + uSnow * 8.0)));
    col = mix(col, lin(haze), air * 0.9);
    return pow(max(col, 0.0), vec3(1.0 / 2.2));
  }

  void main() {
    // 画面の点を、見ている向きで傾けて、水平な向きを基準にした位置（gnomonic）にする
    // 日食と月食で寄るときは、水平線と、太陽や月の横の位置を動かさずに、見えている範囲だけを狭くする
    vec2 at = uFocus + (vNdc - uFocus) / uZoom;
    vec2 c = vec2(at.x * uAspect, at.y) * uTanHalf;
    float cl = cos(uLook), sl = sin(uLook);
    float fwd = max(cl - c.y * sl, 0.02);
    vec2 p = vec2(c.x, c.y * cl + sl) / fwd;
    float flakes = 0.0; // 手前を降る雨と雪が、太陽と月をさえぎる割合
    vec3 dir = normalize(vec3(c.x, c.y * cl + sl, cl - c.y * sl));
    vec3 eye = vec3(0.0, uEye, 0.0);
    float far = reach(eye, dir);
    float open = far < 0.0 ? 1.0 : 0.0;   // 波にさえぎられず、空が見える
    float y = p.y;
    float day = uDay;
    vec3 haze = skyAt(p.x, 0.0);
    vec3 col;
    float cover = 0.0;

    if (open > 0.5) {
      y = max(y, 0.0005);
      col = skyAt(p.x, y);
      vec2 cp = cloudPlace(p.x, y);
      cover = cloudCover(cp);
      vec3 cloudCol = mix(skyAt(p.x, 0.05) * 1.10 + 0.01, skyAt(p.x, 0.6) * 0.95, fbm(cp * 2.3 + 7.0));
      col = mix(col, cloudCol, cover * 0.88);
    } else {
      col = sea(eye, dir, far, haze);
    }

    // 霧と雪煙は、水平線から包む
    float veil = clamp(uFog + uSnow * 0.35 + uRain * 0.22, 0.0, 1.0);
    float veilA = veil * exp(-abs(y) * mix(12.0, 4.0, uFog)) * 0.92;
    col = mix(col, haze * 0.96, veilA);

    // 降る雨と雪（lib/scene/falling.ts）。落ちる速さと風から決まる向きへ流れる
    if (uRain > 0.01) {
      float streak = rainAt(dir);
      col += streak * (0.03 + 0.06 * day);
      flakes += streak * 0.15;
    }
    if (uSnow > 0.01) {
      float flake = snowAt(dir);
      col += flake * 0.27 * (0.25 + 0.75 * day);
      flakes += flake;
    }

    // 天気が届くまでは、霧のなかの静かな海。届いたら、ゆっくり晴れていく
    vec3 mist = mix(vec3(0.03, 0.05, 0.07), vec3(0.08, 0.11, 0.14), smoothstep(-0.4, 0.4, p.y));
    mist += (fbm(p * 5.0 + vec2(uTime * 0.03, 0.0)) - 0.5) * 0.04;
    col = mix(mist, col, uReady);

    // 水の線より下は、その海から上がってくる光の色だけが見える
    float wet = belowWaterline(vNdc, uUnder, uTime);
    col = mix(col, uSeaBody, wet);

    // 人の目：暗いと、色が見えない
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(vec3(lum), col, uColour);

    // 太陽と月の円盤（本当の大きさ）。とても明るいので、まわりの暗さとは別に、目に色が見える。
    // どちらも、空に貼るのではなく、空の光に足す（手前の空気の光は、円盤の前にもある）。
    // 霧・雪・雨・雲は、円盤の手前にあるので、そのぶん弱める。水平線のそばでは、大気の屈折で縦につぶれる
    float through = (1.0 - cover) * (1.0 - veilA) * (1.0 - clamp(flakes, 0.0, 1.0)) * uReady;
    if (wet < 0.5) {
      vec2 sv = vec2(p.x, y) - uSunP;
      sv.y /= uSquash.x;
      float sd = length(sv);
      float sr = max(${Math.tan((SUN_RADIUS_DEG * Math.PI) / 180)}, uPixel * 1.2);
      // 日食：月に隠れた所は、手前の空気の光だけが見える（月の夜の側は、まぶしくて見えない）
      float bite = uEclipse.z > 0.0 ? smoothstep(sr * uEclipse.z - uPixel * 0.7, sr * uEclipse.z + uPixel * 0.7, length(sv - uEclipse.xy * sr)) : 1.0;
      float sun = smoothstep(sr + uPixel, sr - uPixel, sd) * uSunOn * open * through * bite;
      // まぶしさ（目の中で、明るい光がにじむ）
      float dazzle = exp(-sd / (sr * 6.0)) * 0.35 * uSunOn * step(0.0, uSunP.y) * (1.0 - cover) * (1.0 - veilA) * uReady;
      // 隠れた所には、にじみも入れない（欠けた形が見えなくなるため）
      dazzle *= mix(bite, 1.0, smoothstep(sr * 0.95, sr * 1.15, sd));
      // 目は、とても明るい光を白っぽく感じる。だから、そこの空の色を、太陽の色を少し残した白へ近づける。
      // 太陽の色をそのまま塗ると空より暗くなり、足すと、赤はもう上限なので緑と青だけが増えて、緑がかって見える
      vec3 bright = mix(sqrt(uSunCol), vec3(1.0), 0.6);
      float power = mix(0.75, 0.9, smoothstep(0.0, 0.1, uSunP.y));
      col = mix(min(col, vec3(1.0)), bright, dazzle * power);
      // 日食のときは、欠けた形が空にまぎれないように、残った太陽をいちばん明るくする
      col = mix(col, bright, sun * mix(power, 0.98, uEclipse.w));

      vec2 dv = vec2(p.x, y) - uMoonP;
      dv.y /= uSquash.y;
      float mr = max(${Math.tan((MOON_RADIUS_DEG * Math.PI) / 180)}, uPixel * 1.2);
      float dm = length(dv);
      float disc = smoothstep(mr + uPixel, mr - uPixel, dm) * open;
      // 満ち欠け：光っている側（太陽の方）を軸にして、明暗の境目を決める
      vec2 ax = vec2(dot(dv, uMoonLimb), dot(dv, vec2(-uMoonLimb.y, uMoonLimb.x))) / mr;
      float lit = smoothstep(-0.10, 0.10, ax.x - (1.0 - 2.0 * uMoonIllum) * sqrt(max(0.0, 1.0 - ax.y * ax.y)));
      // 表面の模様：月の北を上にした、表側の明るさ（平均を 1 にしたもの）
      vec2 lp = vec2(dot(dv, vec2(uMoonNorth.y, -uMoonNorth.x)), dot(dv, uMoonNorth)) / mr;
      float albedo = uMoonMapOn > 0.5 ? texture2D(uMoonMap, lp * 0.5 + 0.5).r * 2.0 : 1.0;
      // 昼の空では、空そのものが明るいので、月は淡く見える。欠けた側も、地球の照り返しでかすかに光る
      float strength = mix(1.0, 0.3, day);
      vec3 face = uMoonCol * (0.04 + 0.96 * lit);
      if (uShadow.w > 0.0) {
        // 月食：地球の影に入った所は暗い。端では太陽の一部だけが隠れるので、だんだん暗くなる。
        // 影の中にも、地球の空気を通って曲がった夕焼けの色の光が少し届く。月がすっかり入るころ、それが赤く見えてくる
        float off = length(dv / mr - uShadow.xy);
        float t = clamp((off - uShadow.z) / (uShadow.w - uShadow.z), 0.0, 1.0);
        face = face * pow(t * t * (3.0 - 2.0 * t), 0.4545) + ${COPPER} * uCopper * mix(0.5, 1.0, smoothstep(0.1, 1.0, off / uShadow.z)) * (1.0 - t);
      }
      col += face * albedo * disc * uMoonOn * through * vMoonShown * strength;
      // 月のまわりのにじみ（空気と目で散る光）。明るい月ほど、霧が濃いほど広く、昼の空では見えない
      float glow = exp(-dm / (mr * (4.0 + uFog * 6.0))) * 0.20 * uMoonIllum * uMoonIllum * uMoonLight * (1.0 - day);
      col += uMoonCol * glow * uMoonOn * smoothstep(-0.0045, 0.0045, uMoonP.y) * (1.0 - cover * 0.6) * (1.0 - clamp(flakes, 0.0, 1.0)) * uReady;
    }

    gl_FragColor = vec4(col, uOpacity);
  }
`

const sm = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b)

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
  landing = 0, gaze, riseSeconds = 6, eclipse = null, lunar = null, skyPlace = null, skyMs = 0,
  covered = false, complete = false, onDrawn, offscreen,
}: DeepSeaCanvasProps & { offscreen: OffscreenList }) {
  const viewRef = useRef<THREE.Group>(null)
  const seen = useRef({ dive: divePulse, surface: surfacePulse })
  const moment = useRef<{ kind: 'dive' | 'surface', start: number, pitch: number, zoom: number } | null>(null)
  const zoom = useRef(1)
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

  // 空の色は、1 分ごとと、天気や海が変わったときに計算し直す（1 分で空は 0.25° しか回らない）
  const minute = skyPlace ? Math.floor(skyMs / 60_000) : 0
  const sunShare = eclipse ? Math.round((1 - eclipse.covered) * 100) / 100 : 1
  const moonLight = lunar ? Math.round(lunar.light * 1000) / 1000 : 1
  const sky = useMemo(() => computeSky({
    sunAltitude, sunAzimuth, moonAltitude, moonAzimuth, moonIllumination, clouds, viewAzimuth, halfWidthDeg,
    rrs: seaColour?.rrs, sunShare, moonLight,
  }), [minute, skyPlace?.lat, skyPlace?.lon, clouds, halfWidthDeg, seaColour, sunShare, moonLight]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ;(texture.image.data as Uint8Array).set(sky.texture)
    texture.needsUpdate = true
  }, [sky, texture])

  // いま見えている星と惑星
  const stars = useMemo(() => skyPlace ? starField({
    ms: skyMs, lat: skyPlace.lat, lon: skyPlace.lon, viewAzimuth, halfWidthDeg, luminance: sky.luminance,
    moonAltitude: moonAltitude + refraction(moonAltitude), moonAzimuth,
    // 月の光は、欠けるほど急に暗くなる（光っている割合のおおよそ 3 乗。lib/scene/sky.ts と同じ）。雲があれば弱い
    moonLight: Math.pow(moonIllumination, 3) * moonLight * (1 - (clouds / 100) * 0.9),
  }) : null, [skyMs, skyPlace?.lat, skyPlace?.lon, viewAzimuth, halfWidthDeg, sky, moonAltitude, moonAzimuth, moonIllumination, moonLight, clouds]) // eslint-disable-line react-hooks/exhaustive-deps

  // いま流れ星が見えるはずの流星群
  const showers = useMemo(() => skyPlace ? showersNow(skyPlace, skyMs, clouds) : [], [minute, skyPlace?.lat, skyPlace?.lon, clouds]) // eslint-disable-line react-hooks/exhaustive-deps

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ...Object.fromEntries(
        ['uTime', 'uWind', 'uRain', 'uSnow', 'uClouds', 'uFog', 'uReady', 'uDay', 'uColour', 'uAspect', 'uTanHalf',
          'uPixel', 'uSkyHalf', 'uSunOn', 'uMoonOn', 'uMoonIllum', 'uMoonMapOn', 'uUnder', 'uEye', 'uOpacity', 'uLook', 'uTop', 'uSteep', 'uRipple', 'uSunLight', 'uCopper', 'uMoonLight']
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
      uEclipse: { value: new THREE.Vector4() }, uShadow: { value: new THREE.Vector4() }, uZoom: { value: 1 }, uFocus: { value: new THREE.Vector2(0, HORIZON_NDC) },
      uSlopeVar: { value: new THREE.Vector3() },
      uRainFrame: { value: new THREE.Matrix3() }, uRainRun: { value: new THREE.Vector3() }, uRainCell: { value: new THREE.Vector3(1, 1, 1) },
      uSnowFrame: { value: new THREE.Matrix3() }, uSnowRun: { value: new THREE.Vector3() }, uSnowCell: { value: new THREE.Vector3(1, 1, 1) },
      uChop: { value: new THREE.Vector2(1, 1) },
      uCrestAt: { value: new THREE.Vector2(1, 0) },
      uLong: { value: null }, uMiddle: { value: null }, uShort: { value: null },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }), [texture])
  useEffect(() => () => material.dispose(), [material])

  // 波の絵（lib/scene/oceanField.ts）。風が変わっても波が急に跳ばないよう、風の強さはゆっくり追いかける
  const gl = useThree((s) => s.gl)
  const field = useMemo(() => createOceanField(), [])
  useEffect(() => {
    const list = offscreen.current
    list.add(field.offscreen)
    return () => { list.delete(field.offscreen); field.dispose() }
  }, [field, offscreen])
  const sea = useRef({ wind: -1, state: seaFromWind(0) })
  const seaClock = useRef(Math.random() * 3600)   // 開くたびに、ちがう波から始まる
  const rainFall = useRef({ ...createFalling(), speed: rainFallSpeed(rainAmount) })
  const snowFall = useRef(createFalling())
  const calmView = useRef(false)
  useEffect(() => { calmView.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches }, [])

  // 入口の月に隠れているあいだに、天気の入った景色を何こま描いたか
  const drawn = useRef(0)

  useFrame((state, rawDelta) => {
    // 描く部品の準備ができるまでは、何も描かない（Prepare.tsx）
    if (!state.scene.visible) return
    const delta = Math.min(rawDelta, 0.1)
    const u = material.uniforms
    const ease = (name: string, target: number, speed: number) => {
      u[name].value = THREE.MathUtils.lerp(u[name].value, target, Math.min(1, delta * speed))
    }
    u.uTime.value = state.clock.elapsedTime
    // 入口の月に隠れているあいだなど（covered）と、まだ霧のなかのときは、見えないので一度に変える
    const speed = covered || u.uReady.value < 0.02 ? 1000 : 1.2
    ease('uWind', THREE.MathUtils.clamp(windSpeed / 18, 0, 1), speed)
    ease('uRain', THREE.MathUtils.clamp(Math.log1p(rainAmount) / Math.log1p(10), 0, 1), speed)
    ease('uSnow', THREE.MathUtils.clamp(Math.log1p(snowAmount * 4) / Math.log1p(8), 0, 1), speed)
    ease('uClouds', clouds / 100, speed)
    ease('uFog', fog, speed)
    ;(u.uSeaBody.value as THREE.Color).lerp(new THREE.Color(...sky.seaBody), Math.min(1, delta * (speed > 100 ? 1000 : 1.2)))
    ease('uDay', clamp01((sky.horizonLevel - 0.3) / 0.6), speed)
    ease('uColour', sky.colour, speed)
    // 海が替わるときは、替わる前に霧で閉じる（hooks/useOwnDive.ts の CHANGE_MS までに、ほとんど見えなくなる速さ）
    ease('uReady', seaReady ? 1 : 0, covered ? 1000 : seaReady ? 1.3 : 2.6)
    u.uAspect.value = aspect
    u.uTanHalf.value = tanHalf
    u.uSkyHalf.value = (halfWidthDeg * Math.PI) / 180
    // 太陽と月の位置（見ている向きからの角度を、画面の上の位置にする）。
    // 見える高さは、大気の屈折で少し上がる。上の縁と下の縁で上がり方が違うので、縦につぶれる
    const sunApp = sunAltitude + refraction(sunAltitude)
    const moonApp = moonAltitude + refraction(moonAltitude)
    const sunP = u.uSunP.value as THREE.Vector2
    const moonP = u.uMoonP.value as THREE.Vector2
    u.uSunOn.value = place(sunApp, sunAzimuth, viewAzimuth, sunP)
    // 日食のあいだの月は、太陽の欠けとして描く
    u.uMoonOn.value = place(moonApp, moonAzimuth, viewAzimuth, moonP) * (moonApp > -1 && !eclipse ? 1 : 0)
    u.uSunLight.value = sky.sunLight
    ;(u.uShadow.value as THREE.Vector4).set(lunar?.x ?? 0, lunar?.y ?? 0, lunar?.umbra ?? 0, lunar?.penumbra ?? 0)
    // 月の一部がまだ明るいうちは、まぶしくて、影の中の赤さは見えない
    u.uCopper.value = lunar ? sm(lunar.magnitude, 0.6, 1) : 0
    u.uMoonLight.value = moonLight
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
    if (divePulse !== seen.current.dive) { seen.current.dive = divePulse; moment.current = { kind: 'dive', start: t, pitch: pitch.current, zoom: zoom.current } }
    if (surfacePulse !== seen.current.surface) { seen.current.surface = surfacePulse; moment.current = { kind: 'surface', start: t, pitch: pitch.current, zoom: 1 } }
    let under = 0, eye = 1
    // 見ている向き：水面では水平線、水の中では lib/scene/gaze.ts の決まり
    let look = atSurface ? 0 : underwaterPitch(landing)
    const m = moment.current
    if (m?.kind === 'dive') {
      const d = clamp01((t - m.start) / DIVE_MOMENT_SECONDS)
      // 水面に立ったまま下を向き、海面が近づいて（目の高さが下がって）、水に入る
      // だんだん速く落ちて、勢いのあるまま水に触れる
      eye = 1 - 0.97 * Math.pow(clamp01((d - 0.03) / (ENTRY_AT - 0.03)), 1.9)
      under = entering((d - ENTRY_AT) * DIVE_MOMENT_SECONDS)
      // ひと続きの動きで真下を向く。水に入るときは約25°で、近づいてくる海面がまだ画面に残っている
      look = m.pitch + (LOOK_DOWN - m.pitch) * sm(d, 0, 0.8)
      if (d >= 1) moment.current = null
    } else if (m?.kind === 'surface') {
      const s = t - m.start
      under = 0
      const out = s - riseSeconds   // 水面を抜けてからの秒
      // 顔が水から出て、浮いた体がひと息ぶん上下してから落ち着く
      const bob = calmView.current ? 0 : 0.16 * Math.sin(clamp01(out / 2.6) * Math.PI * 2) * (1 - clamp01(out / 2.6))
      eye = 0.15 + 0.85 * sm(out, -0.1, EMERGE_SECONDS) + bob
      // 暗いうちに顔を上げ、水面を見上げながら昇る（WaterPassage）。
      // 上を向いたまま水面を抜け、そのままひと続きの動きで、ゆっくり水平線へ目を下ろす
      const up = m.pitch + (-RISE_LOOK_UP - m.pitch) * sm(s, 0.2, riseSeconds * 0.42)
      const k = clamp01((out + 2.0) / (EMERGE_SECONDS + 1.8))
      look = up * (1 - k * k * k * (k * (k * 6 - 15) + 10))
      if (s >= riseSeconds + EMERGE_SECONDS) moment.current = null
    }
    // 日食の太陽や月食の月が見えているあいだは、水面にいるときだけ寄る。潜り始めたら、下を向きながら、ふだんの広さに戻す。
    // 欠けが小さいうちと、雲で見えないときは寄らない
    let near = 1
    const missing = eclipse?.magnitude ?? lunar?.magnitude ?? 0, height = eclipse ? sunApp : moonApp
    if (missing > 0 && atSurface && !m && height > 0) {
      const most = THREE.MathUtils.clamp((ECLIPSE_TOP_NDC - HORIZON_NDC) * tanHalf / Math.tan((height * Math.PI) / 180), 1, ECLIPSE_ZOOM)
      near = 1 + (most - 1) * sm(missing, 0.05, 0.15) * (1 - sm(clouds, 55, 70))
    }
    if (m) zoom.current = Math.pow(m.zoom, 1 - sm(t - m.start, 0, ZOOM_OUT_SECONDS))
    else zoom.current += (near - zoom.current) * (speed > 100 ? 1 : Math.min(1, delta * 0.9))
    u.uZoom.value = zoom.current
    u.uPixel.value = (2 * tanHalf) / Math.max(1, size.height) / zoom.current
    const bite = u.uEclipse.value as THREE.Vector4
    if (eclipse) {
      // 残りが細すぎるときは、見える太さになるまで、月を反対側へ少しずらして描く。
      // すっかり隠れたとき（皆既）と、まわりが輪になって残るとき（金環）は、ずらさない
      const apart = Math.hypot(eclipse.x, eclipse.y), left = 2 * (1 - eclipse.magnitude)
      const least = (THIN_SUN_PX * u.uPixel.value) / Math.tan((SUN_RADIUS_DEG * Math.PI) / 180)
      const shift = left > 0 && apart + eclipse.size >= 1 ? 1 + Math.max(0, least - left) / apart : 1
      bite.set(eclipse.x * shift, eclipse.y * shift, eclipse.size, sm(eclipse.magnitude, 0, 0.1))
    } else bite.set(0, 0, 0, 0)
    const [centreOn, centre] = lunar ? [u.uMoonOn.value, moonP] : [u.uSunOn.value, sunP]
    ;(u.uFocus.value as THREE.Vector2).set(centreOn > 0 ? THREE.MathUtils.clamp(centre.x / (aspect * tanHalf), -1, 1) : 0, HORIZON_NDC)
    // 潜る瞬間と浮上する瞬間のほかは、ゆっくり向きを変える（着地の進み具合は 1 秒ごとに届くため）
    pitch.current = m ? look : pitch.current + (look - pitch.current) * Math.min(1, delta * 1.5)
    if (gaze) gaze.current.pitch = pitch.current
    // 海面の眺めの真ん中は、水平線より少し上（水平線を画面の真ん中より少し下に置く）。そこから下へ傾ける
    u.uLook.value = Math.atan(-HORIZON_NDC * tanHalf) - pitch.current
    if (gaze) {
      const sunUp = sunAltitude > -1
      const strength = sunUp ? sm(sunAltitude, -1, 8) * (1 - clouds / 100 * 0.9) * sky.sunLight : moonIllumination * moonLight * sm(moonAltitude, -1, 8) * 0.4 * (1 - clouds / 100 * 0.9)
      const v = sunUp ? viewVector(sunAltitude, sunAzimuth, viewAzimuth) : viewVector(moonAltitude, moonAzimuth, viewAzimuth)
      const disc = sunUp ? sky.sunDisc : sky.moonDisc
      // 暗い水の中では、目は光の色が分からない
      const grey = disc[0] * 0.3 + disc[1] * 0.59 + disc[2] * 0.11
      const mid = (Math.round(SKY_ROWS * 0.6) * SKY_COLUMNS + 2) * 4
      gaze.current.sky = {
        texture,
        halfWidth: (halfWidthDeg * Math.PI) / 180,
        lightDir: [v.x, v.y, v.z],
        lightColour: [0, 1, 2].map((k) => (grey + (disc[k] - grey) * sky.colour) * strength) as [number, number, number],
        rays: sunUp ? 1 : 0.18,
        foam: [0, 1, 2].map((k) => Math.min(1, 0.03 + (sky.texture[mid + k] / 255) * 1.1)) as [number, number, number],
      }
    }
    if (gaze) gaze.current.seaBody = [u.uSeaBody.value.r, u.uSeaBody.value.g, u.uSeaBody.value.b]
    // 水の中に居るあいだは、水に入った色のまま
    if (!atSurface && moment.current == null) { under = 1; eye = 0.15 }
    u.uUnder.value = under
    const wind = sea.current.wind < 0 || speed > 100 ? windSpeed : sea.current.wind + (windSpeed - sea.current.wind) * Math.min(1, delta * 0.3)
    if (Math.abs(wind - sea.current.state.wind) > 0.01 || sea.current.wind < 0) sea.current.state = seaFromWind(wind)
    sea.current.wind = wind
    const waves = sea.current.state
    // 雨と雪は、波と同じ風で流れる
    const rainNow = rainFall.current, snowNow = snowFall.current
    if (rainAmount > 0) rainNow.speed += (rainFallSpeed(rainAmount) - rainNow.speed) * Math.min(1, delta * 0.3)
    const pace = calmView.current ? 0.4 : 1
    advanceFalling(rainNow, 'rain', rainNow.speed, dir.x * wind, dir.y * wind, delta, pace)
    advanceFalling(snowNow, 'snow', SNOW_FALL_SPEED, dir.x * wind, dir.y * wind, delta, pace)
    u.uRainFrame.value = rainNow.frame; u.uRainRun.value = rainNow.run; u.uRainCell.value = rainNow.cell
    u.uSnowFrame.value = snowNow.frame; u.uSnowRun.value = snowNow.run; u.uSnowCell.value = snowNow.cell
    const rough = Math.hypot(waves.height[0], waves.height[1])
    // 目は、いつも足もとの海面から 2 m。波に浮いて、ゆっくり上下する。谷では、まわりの波が水平線より高く見える。
    // 体の傾きは入れない（酔わないように。作り手が決めた）。動きを減らす設定の人には、上下をほとんど止め、高い所から見せる
    const here = heightHere(waves, seaClock.current + t)
    const ride = calmView.current ? 0.15 : 1
    const standing = Math.max(here + 1, here * ride + 2 + (1 - ride) * 2.3 * rough)
    u.uEye.value = here + (standing - here) * eye
    u.uTop.value = rough * 3.6 + 0.02
    u.uSteep.value = 0.06 + 2.2 * Math.sqrt(waves.slope[0] + waves.slope[1])
    // 海面の傾きの分散は、風の速さで決まる（Cox と Munk, 1954 の実測）。式の波だけでは足りないので、
    // 足りない分の半分を、見えている波の傾きに足し、残りの半分を、見えないほど細かいさざ波とする（分け方は作り手が決めた）
    const [long, middle, short] = waves.slope
    const lack = Math.max(0, 0.003 + 0.00512 * waves.wind - long - middle - short)
    const chopMiddle = middle + lack * 0.15, chopShort = short + lack * 0.35
    ;(u.uChop.value as THREE.Vector2).set(middle > 1e-6 ? Math.min(2.5, Math.sqrt(chopMiddle / middle)) : 1, Math.sqrt(chopShort / Math.max(short, 1e-6)))
    ;(u.uSlopeVar.value as THREE.Vector3).set(long, chopMiddle, chopShort)
    u.uRipple.value = Math.max(0.002, lack * 0.5)
    ;(u.uCrestAt.value as THREE.Vector2).set(waves.height[0], clamp01((waves.wind - 4.5) / 12))
    // 水面にいるあいだと、水に入るまでと、浮上する瞬間だけ見える。
    // 水に入ったら、すぐに消えて、同じ色の水の中の背景に引き継ぐ（泡や雪が見えるように）
    const inWater = m?.kind === 'dive' && t - m.start > DIVE_MOMENT_SECONDS * ENTRY_AT + ENTERING_HALF
    // 浮上では、上の光が見えている水の中から、海面の眺めへ、そのまま溶けるように替わる
    const rising = m?.kind === 'surface' && t - m.start < riseSeconds - 0.35
    const show = !rising && (atSurface || (moment.current != null && !inWater)) ? 1 : 0
    // 開いたときに水面にいるなら、はじめから見せる（水の中のものが透けて見えないように）
    if (!started.current) { started.current = true; u.uOpacity.value = show }
    u.uOpacity.value = THREE.MathUtils.lerp(u.uOpacity.value, show, Math.min(1, delta * (show ? (m?.kind === 'surface' ? 5 : 1.5) : inWater ? 10 : 0.8)))
    const visible = u.uOpacity.value > 0.003
    if (viewRef.current) viewRef.current.visible = visible
    if (visible) {
      field.draw(gl, waves, seaClock.current + t, delta)
      ;[u.uLong.value, u.uMiddle.value, u.uShort.value] = field.textures()
    }
    // 3 こま描いて、画面に出たことを確かめてから知らせる
    if (covered && complete && ++drawn.current === 3) onDrawn?.()
  })

  return (
    <group ref={viewRef}>
      <mesh material={material} frustumCulled={false} renderOrder={100}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      <Stars field={stars} uniforms={material.uniforms} />
      <Meteors showers={showers} place={skyPlace} viewAzimuth={viewAzimuth} uniforms={material.uniforms} />
    </group>
  )
}
