'use client'

import { useEffect, useRef, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { orbitRadius, swellFromWind } from '@/lib/scene/swell'
import { LAMP_BEAM_DEG, LAMP_BEAM_GLSL, LAMP_CANDELA, LAMP_NEAR_LUX, LAMP_TABLE_SIZE, LAMP_TABLE_STEP_M, LIGHT_BRIGHT_LOG, LIGHT_DARK_LOG, lampShare, lampTable } from '@/lib/scene/light'

// 雪（マリンスノー）の動きは、本当のものだけで決める（docs/rules-draft.md「雪の動き」）。
// - 上下：自分が沈むぶんだけ、雪は上へ流れて見える（1 画面単位 = 1 m）。海底に着けば止まる。
//   雪そのものが沈む速さ（1 日に数十 m）は、目に見えない遅さなので入れない
// - 横：水面の近くだけ、うねりで水が円を描いて動く。うねりの高さと周期は風の速さから
//   （十分に育った海のうねり、Pierson–Moskowitz）。深さとともに弱まり、数十 m で消える
// - 海底の近く：深い海の底にも、1 秒に数 cm の流れがある。本当の流れのデータはまだ使えない（利用条件を確かめている）ので、
//   速さと向きは作り手が決めた値で、ごくゆっくり横へ流す
// 雪は、自分（カメラ）のまわりに敷く。どちらを向いても、同じように見える（docs/rules-draft.md「見ている向き」）
//
// 粒の大きさと数（docs/rules-draft.md「雪の粒」）は、世界の海で測られた値（Kiko ほか 2022）に合わせる。
// - 大きさ：小さい粒ほど多い（粒の数は、大きさの約 -3.6 乗）。画面に出すのは約 1.3 mm 以上の粒だけ
// - 数：深いほど減る（0〜200 m、200〜1000 m、1000〜3000 m の真ん中の値 52.6・21.8・12.6 個/L を通る、おおよその式）
const WRAP = 12 // 雪を敷いている高さ（m）。この高さごとに、同じ雪がくり返し流れてくる
const REACH = 5 // 自分のまわり、横と前後に何 m まで敷くか
const COUNT = 48000 // 水深 100 m より浅い所の数。深い所では、下の式で減らす
const CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置
const MIN_MM = 1.3
/** 海底の近くの流れの速さ（m/秒）と、流れの乱れで粒がふらつく幅（m） */
const BOTTOM_CURRENT_M_S = 0.02
const BOTTOM_WANDER_M = 0.03
const MAX_MM = 9

/** 水に入った勢いで進む長さ（m）と、その勢いが弱まる速さ（秒）。作り手が決めた */
const COAST_M = 5, COAST_SECONDS = 2.2

/** 水深 depthM で、粒の数が水面の近くの何割になるか */
export function snowFraction(depthM: number): number {
  return Math.pow(Math.max(100, depthM) / 100, -0.48)
}

export function MarineSnow({
  windSpeed = 0, windDeg = 0, viewAzimuth = 90,
  resonancePulse = 0, lightLevel = 1, lightColor = null, lightLux = null, chlorophyll, depthM = null, lamp = 1, sinkSpeed = 0, riseSpeed = 0, landing = 0, divePulse = 0, entrySeconds = 0,
}: {
  /** 海面の風の速さ（m/秒）と、吹いてくる向き（度、北が 0） */
  windSpeed?: number, windDeg?: number,
  /** 見ている向き（度、北が 0） */
  viewAzimuth?: number,
  resonancePulse?: number,
  /** 正直な光の明るさ 0..1（lib/scene/light.ts）。雪は光を受けて見えるので、暗いところでは見えない */
  lightLevel?: number,
  /** 光の色（lib/scene/light.ts）。雪は、受けている光の色に見える */
  lightColor?: [number, number, number] | null,
  /** まわりの光の量（lux、lib/scene/light.ts）。渡すと、雪は「まわりの光＋自分の灯り」で照らされる */
  lightLux?: number | null,
  /** その海の植物プランクトンの量（灯りの光が水でどう減るか） */
  chlorophyll?: number,
  /** いまの水深（m）。潜っていないときは null */
  depthM?: number | null,
  /** 灯りの明るさ 0..1（lib/scene/seaLights.ts） */
  lamp?: number,
  /** いまの沈む速さ（m/秒） */
  sinkSpeed?: number,
  /** 浮上しているときの見かけの速さ（m/秒）。雪は、この速さで下へ流れる */
  riseSpeed?: number,
  /** 着地の進み具合 0..1（最後の 1 分で 0 → 1、海底では 1） */
  landing?: number,
  /** 潜るたびに増える数と、押してから水に入るまでの長さ（秒） */
  divePulse?: number, entrySeconds?: number,
}) {
  const pointsRef = useRef<THREE.Points>(null)
  const prevPulse = useRef(resonancePulse)
  const blastForce = useRef(0)
  // 画面の上で動かしている水深。水深は 1 秒ごとにしか届かないので、そのあいだは沈む速さで進め、少しずつ合わせる
  const shownDepth = useRef<number | null>(null)
  // 浮上で、見かけより速く通り過ぎた深さ（m）
  const skipped = useRef(0)
  // 潜り始めの時刻。水に入った勢いを、雪の流れに出すのに使う
  const dived = useRef({ pulse: divePulse, at: -Infinity })
  const shownLamp = useRef(1)
  // 海底の近くの流れで、横へ流れた長さ（m）
  const drift = useRef(0)

  const [positions, randoms] = useMemo(() => {
    const pos = new Float32Array(COUNT * 3)
    const rnd = new Float32Array(COUNT * 4)
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3 + 0] = (Math.random() - 0.5) * 2 * REACH
      pos[i * 3 + 1] = (Math.random() - 0.5) * WRAP
      pos[i * 3 + 2] = CAMERA_Z + (Math.random() - 0.5) * 2 * REACH
      rnd[i * 4 + 0] = i / COUNT                       // 深くなると、番号の大きい粒から消える
      rnd[i * 4 + 1] = Math.random() * Math.PI * 2     // 粒の向き
      rnd[i * 4 + 2] = Math.min(MAX_MM, MIN_MM * Math.pow(1 - Math.random(), -1 / 2.6)) / 1000 // 大きさ（m）
      rnd[i * 4 + 3] = Math.random()                   // 粒の形
    }
    return [pos, rnd]
  }, [])

  const shaderArgs = useMemo(() => ({
    uniforms: {
      uOpacity: { value: 1 },
      uColor: { value: new THREE.Color(0.85, 0.95, 1.0) },
      uBlast: { value: 0 },
      uRise: { value: 0 },
      uSpeed: { value: 0 },
      uFraction: { value: 1 },
      uPxPerRad: { value: 1000 },
      uDpr: { value: 1 },
      uSwell: { value: new THREE.Vector3(0, 0, 0) },
      uDrift: { value: 0 },
      uWander: { value: 0 },
      uTime: { value: 0 },
      uLit: { value: 0 },
      uAmbientLux: { value: 0 },
      uLampCandela: { value: 0 },
      uLampShare: { value: 0 },
      uLampTable: { value: Array.from({ length: LAMP_TABLE_SIZE }, () => new THREE.Vector4(1, 1, 1, 1)) },
    },
    vertexShader: `
      uniform float uLit;
      uniform float uAmbientLux;
      uniform float uLampCandela;
      uniform float uLampShare;
      uniform vec4 uLampTable[${LAMP_TABLE_SIZE}];
      uniform vec3 uColor;
      uniform float uBlast;
      uniform float uRise;
      uniform float uSpeed;
      uniform float uFraction;
      uniform float uPxPerRad;
      uniform float uDpr;
      uniform vec3 uSwell;
      uniform float uDrift;
      uniform float uWander;
      uniform float uTime;
      attribute vec4 aRandom;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vPx;
      varying vec2 vShape;
      ${LAMP_BEAM_GLSL}
      void main() {
        vec3 pos = position;

        // 自分が沈んだぶんだけ上へ。うねりは、近くの雪がみな一緒に動く（波長が数十 m あるため）
        pos.y += uRise;
        pos += uSwell;
        // 海底の近くの、ゆっくりした流れ（右へ、少し手前へ）。流れの乱れで、粒ごとに少しふらつく
        float own = aRandom.y + position.x * 0.8;
        pos += vec3(sin(uTime * 0.21 + own), sin(uTime * 0.17 + own * 1.7) * 0.7, cos(uTime * 0.19 + own * 1.3)) * uWander;
        pos.x = mod(pos.x + uDrift + ${REACH.toFixed(1)}, ${(REACH * 2).toFixed(1)}) - ${REACH.toFixed(1)};
        pos.z = mod(pos.z - ${CAMERA_Z.toFixed(1)} + uDrift * 0.35 + ${REACH.toFixed(1)}, ${(REACH * 2).toFixed(1)}) - ${REACH.toFixed(1)} + ${CAMERA_Z.toFixed(1)};
        pos.y = mod(pos.y + ${(WRAP / 2).toFixed(1)}, ${WRAP.toFixed(1)}) - ${(WRAP / 2).toFixed(1)};

        // 解放の瞬間、雪が少し外へ押しやられてクリアな視界を作る
        vec3 fromMe = pos - vec3(0.0, 0.0, ${CAMERA_Z});
        vec3 dirToCenter = normalize(fromMe);
        float blastOffset = smoothstep(10.0, 0.0, length(fromMe)) * uBlast * 8.0;
        pos += dirToCenter * blastOffset;

        mat4 toView = viewMatrix * modelMatrix;
        vec4 mvPosition = toView * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float ahead = max(-mvPosition.z, 0.05);
        float d = length(mvPosition.xyz);

        // 遠くて点にしか見えない粒は、同じ大きさの点で描き、小さいほど暗くする。
        // 目は光の量の比をちぢめて感じるので、暗くするのは面積の比の 0.4 乗。
        // 粒は、小さな画面でも形が分かるように、本当の 2.4 倍の大きさで描く（どちらも作り手が決めた値）
        float realPx = aRandom.z / ahead * uPxPerRad;
        float px = max(realPx * 2.4, 2.6 * uDpr);
        float cover = min(1.0, (realPx * realPx) / (px * px));

        // 目の前を速く横切る粒は、目には流れてうすく見える（1/60 秒のあいだに動く長さで弱める）
        vec3 v = (toView * vec4(0.0, uSpeed, 0.0, 0.0)).xyz;
        vec2 screenV = (v.xy + mvPosition.xy / ahead * v.z) / ahead * uPxPerRad;
        float smear = 1.0 / (1.0 + length(screenV) / 60.0 / (px * 4.0));

        // 敷いてある雪の端では、急に現れたり消えたりしないよう、うすくする
        vec3 edge = abs(pos - vec3(0.0, 0.0, ${CAMERA_Z}));
        float wrapFade = 1.0 - smoothstep(${(WRAP / 2 - 2).toFixed(1)}, ${(WRAP / 2).toFixed(1)}, edge.y);
        float sideFade = 1.0 - smoothstep(${(REACH - 1.5).toFixed(1)}, ${REACH.toFixed(1)}, max(edge.x, edge.z));
        float nearFade = smoothstep(0.35, 0.9, d);
        float blastFade = 1.0 - smoothstep(0.0, 0.2, uBlast);
        float here = 1.0 - smoothstep(uFraction - 0.01, uFraction, aRandom.x * 0.99);
        vAlpha = min(1.0, 3.6 * pow(cover, 0.4)) * smear * wrapFade * sideFade * nearFade * blastFade * here;

        // 照らす光：まわりの光（uAmbientLux）と、自分の灯り（見ている向きを、幅 ${LAMP_BEAM_DEG}° で照らす）。
        // 灯りの光は距離の 2 乗で弱まり、雪に当たって目に戻るまでの水（往復）で、波長ごとに減って青くなる。
        // 合わせた光の量を、ほかと同じ決まり（光の量の対数）で、見える明るさにする
        vColor = uColor;
        if (uLit > 0.5) {
          float cosA = -mvPosition.z / max(d, 1e-4);
          float beam = lampBeam(cosA);
          float f = clamp(d / ${LAMP_TABLE_STEP_M}.0, 0.0, ${LAMP_TABLE_SIZE - 1}.0 - 0.001);
          int i0 = int(floor(f));
          vec4 t = mix(uLampTable[i0], uLampTable[i0 + 1], fract(f));
          float lampLux = uLampCandela / max(d * d, 0.25) * t.w * beam;
          float total = uAmbientLux + lampLux;
          float level = clamp((log(max(total, 1e-30)) / log(10.0) - (${LIGHT_DARK_LOG}.0)) / (${LIGHT_BRIGHT_LOG - LIGHT_DARK_LOG}.0), 0.0, 1.0);
          // 暗い所では、目は灯りの明るさに慣れている。近い粒ほど明るく、遠い粒ほど暗く見える（海底と同じ決まり）
          level = mix(level, min(1.0, pow(total / ${LAMP_NEAR_LUX.toFixed(1)}, 0.6)), uLampShare);
          vColor = (uColor * uAmbientLux + t.rgb * lampLux) / max(total, 1e-30);
          vAlpha *= level;
        }

        if (vAlpha < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // 見えない粒は描かない
        vPx = px;
        vShape = vec2(aRandom.y, aRandom.w);
        gl_PointSize = px * 2.0; // 縁をぼかすぶん、広めに取る
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vPx;
      varying vec2 vShape;

      void main() {
        vec2 xy = (gl_PointCoord.xy - vec2(0.5)) * 4.0; // 粒の縁がおよそ 1
        float body = exp(-1.4 * dot(xy, xy));
        // 近くて大きく見える粒は、まん丸ではなく、小さなかけらがゆるく集まった、ふぞろいなかたまり
        float shaped = smoothstep(3.0, 9.0, vPx);
        if (shaped > 0.0) {
          float clump = 0.0;
          for (int k = 0; k < 6; k++) {
            float n = float(k) + vShape.y * 37.0;
            float a = vShape.x + n * 2.4;
            float away = 0.15 + 0.6 * fract(sin(n * 12.9898) * 43758.5453);
            float size = 0.22 + 0.33 * fract(sin(n * 78.233) * 12543.123);
            vec2 q = xy - vec2(cos(a), sin(a) * 0.65) * away;
            clump += exp(-dot(q, q) / (size * size)) * (0.35 + 0.4 * fract(n * 0.618));
          }
          body = mix(body, min(1.0, clump) * 0.85 + exp(-2.2 * dot(xy, xy)) * 0.15, shaped);
        }
        if (body < 0.01) discard;
        gl_FragColor = vec4(vColor, body * vAlpha * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])

  // 灯りの光が水でどう減るかの表（その海の植物プランクトンの量で決まる）
  useEffect(() => {
    const table = lampTable(chlorophyll)
    const mat = pointsRef.current?.material as THREE.ShaderMaterial | undefined
    if (!mat) return
    ;(mat.uniforms.uLampTable.value as THREE.Vector4[]).forEach((v, i) => v.set(table[i * 4], table[i * 4 + 1], table[i * 4 + 2], table[i * 4 + 3]))
  }, [chlorophyll])

  const height = useThree((s) => s.size.height)
  const dpr = useThree((s) => s.viewport.dpr)

  useFrame(({ camera, clock }, delta) => {
    if (resonancePulse > prevPulse.current) {
      blastForce.current = 1.0
      prevPulse.current = resonancePulse
    }
    const near = riseSpeed > 0 ? 0 : landing * landing
    drift.current = (drift.current + BOTTOM_CURRENT_M_S * near * Math.min(delta, 0.5)) % (REACH * 2 * 20)
    // 7〜8 秒で元に戻る
    blastForce.current = THREE.MathUtils.lerp(blastForce.current, 0, delta * 0.45)

    // 水深：沈む速さで進め、届いた水深へ少しずつ合わせる
    if (depthM == null) {
      shownDepth.current = null
    } else {
      if (shownDepth.current == null) { shownDepth.current = depthM; skipped.current = 0 }
      const before = shownDepth.current
      shownDepth.current += sinkSpeed * Math.min(delta, 0.5)
      shownDepth.current += (depthM - shownDepth.current) * Math.min(1, delta * (riseSpeed > 0 ? 3 : 0.5))
      // 浮上では、水深は一気に変わるが、雪は見かけの速さでしか流さない（差をためておく）
      if (riseSpeed > 0) skipped.current += before - riseSpeed * Math.min(delta, 0.5) - shownDepth.current
    }
    const depth = Math.max(0, shownDepth.current ?? 0)

    // 水に飛び込んだ勢いは、水の抵抗ですぐには消えず、何秒かかけて弱まる。水深の数字には入れない
    if (divePulse !== dived.current.pulse) dived.current = { pulse: divePulse, at: clock.elapsedTime }
    const inWater = Math.max(0, clock.elapsedTime - dived.current.at - entrySeconds)
    const left = Math.exp(-inWater / COAST_SECONDS)
    const coast = COAST_M * (1 - left)

    // うねり（lib/scene/swell.ts）：水の粒は、深さとともに弱まる円を描く
    const swell = swellFromWind(windSpeed)
    const radius = orbitRadius(swell, depth)
    const phase = swell.omega * (performance.now() / 1000)
    // 波は、風が吹いていく向きへ進む。画面の右は見ている向き +90°、奥は見ている向き
    const toward = (windDeg + 180 - viewAzimuth) * Math.PI / 180
    const along = radius * Math.cos(phase)

    if (pointsRef.current) {
      const mat = pointsRef.current.material as THREE.ShaderMaterial
      mat.uniforms.uRise.value = (depth + skipped.current + coast) % WRAP
      ;(mat.uniforms.uSwell.value as THREE.Vector3).set(along * Math.sin(toward), radius * Math.sin(phase), -along * Math.cos(toward))
      mat.uniforms.uDrift.value = drift.current
      mat.uniforms.uWander.value += (BOTTOM_WANDER_M * near - mat.uniforms.uWander.value) * Math.min(1, delta)
      mat.uniforms.uTime.value = clock.elapsedTime
      mat.uniforms.uSpeed.value = riseSpeed > 0 ? -riseSpeed : sinkSpeed + (COAST_M / COAST_SECONDS) * left
      const fraction = snowFraction(depth)
      mat.uniforms.uFraction.value = fraction
      pointsRef.current.geometry.setDrawRange(0, Math.min(COUNT, Math.ceil(COUNT * fraction * 1.02)))
      const fov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180
      mat.uniforms.uPxPerRad.value = (height * dpr) / (2 * Math.tan(fov / 2))
      mat.uniforms.uDpr.value = dpr
      mat.uniforms.uBlast.value = blastForce.current
      // 光の量が分かるとき（水の中）は、明るさを雪ごとに求める（自分の灯りを含む）。分からないときは、まわりの明るさだけ
      const lit = lightLux != null && depthM != null
      mat.uniforms.uLit.value = lit ? 1 : 0
      mat.uniforms.uAmbientLux.value = lightLux ?? 0
      shownLamp.current += (lamp - shownLamp.current) * Math.min(1, delta * 1.5)
      mat.uniforms.uLampCandela.value = LAMP_CANDELA * Math.max(0, shownLamp.current - 0.002)
      mat.uniforms.uLampShare.value = lit ? lampShare(lightLux ?? 0, depth) : 0
      // 見上げて昇るときは、明るい水面を背にするので、浅いほど粒は見えなくなる
      const against = riseSpeed > 0 ? THREE.MathUtils.smoothstep(depth, 3, 45) * 0.85 + 0.15 : 1
      mat.uniforms.uOpacity.value = (lit ? 1 : lightLevel) * against
      if (lightColor) (mat.uniforms.uColor.value as THREE.Color).setRGB(lightColor[0], lightColor[1], lightColor[2])
      else (mat.uniforms.uColor.value as THREE.Color).setRGB(0.85, 0.95, 1.0)
    }
  })

  return (
    <points ref={pointsRef} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 4]} />
      </bufferGeometry>
      <shaderMaterial args={[shaderArgs]} />
    </points>
  )
}
