'use client'

import { useEffect, useRef, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { orbitRadius, swellFromWind } from '@/lib/scene/swell'
import { LAMP_BEAM_DEG, LAMP_CANDELA, LAMP_TABLE_SIZE, LAMP_TABLE_STEP_M, LIGHT_BRIGHT_LOG, LIGHT_DARK_LOG, lampTable } from '@/lib/scene/light'

// 雪（マリンスノー）の動きは、本当のものだけで決める（docs/rules-draft.md「雪の動き」）。
// - 上下：自分が沈むぶんだけ、雪は上へ流れて見える（1 画面単位 = 1 m）。海底に着けば止まる。
//   雪そのものが沈む速さ（1 日に数十 m）は、目に見えない遅さなので入れない
// - 横：水面の近くだけ、うねりで水が円を描いて動く。うねりの高さと周期は風の速さから
//   （十分に育った海のうねり、Pierson–Moskowitz）。深さとともに弱まり、数十 m で消える
// - 潮の流れは、まだ入れていない（データの利用条件を確かめている）
// 雪は、自分（カメラ）のまわりに敷く。どちらを向いても、同じように見える（docs/rules-draft.md「見ている向き」）
const WRAP = 20 // 雪を敷いている高さ（m）。この高さごとに、同じ雪がくり返し流れてくる
const CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置

export function MarineSnow({
  variant = 'near', progress = 0, windSpeed = 0, windDeg = 0, viewAzimuth = 90,
  resonancePulse = 0, lightLevel = 1, lightColor = null, lightLux = null, chlorophyll, depthM = null, sinkSpeed = 0, riseSpeed = 0,
}: {
  variant?: 'near' | 'far', progress?: number,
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
  /** いまの沈む速さ（m/秒） */
  sinkSpeed?: number,
  /** 浮上しているときの見かけの速さ（m/秒）。雪は、この速さで下へ流れる */
  riseSpeed?: number,
}) {
  const pointsRef = useRef<THREE.Points>(null)
  const prevPulse = useRef(resonancePulse)
  const blastForce = useRef(0)
  // 画面の上で動かしている水深。水深は 1 秒ごとにしか届かないので、そのあいだは沈む速さで進め、少しずつ合わせる
  const shownDepth = useRef<number | null>(null)
  // 浮上で、見かけより速く通り過ぎた深さ（m）
  const skipped = useRef(0)

  const count = variant === 'near' ? 350 : 1600
  // 近い雪は自分のまわり 6 m、遠い雪は 12 m まで（横と前後）
  const reach = variant === 'near' ? 6 : 12

  const [positions, randoms] = useMemo(() => {
    const pos = new Float32Array(count * 3)
    const rnd = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      pos[i * 3 + 0] = (Math.random() - 0.5) * 2 * reach
      pos[i * 3 + 1] = (Math.random() - 0.5) * WRAP
      pos[i * 3 + 2] = CAMERA_Z + (Math.random() - 0.5) * 2 * reach
      rnd[i * 3 + 0] = Math.random() * Math.PI * 2
      rnd[i * 3 + 1] = 0.2 + Math.random() * 0.8
      rnd[i * 3 + 2] = 0.5 + Math.random() * 1.5
    }
    return [pos, rnd]
  }, [count, reach])

  const shaderArgs = useMemo(() => ({
    uniforms: {
      uOpacity: { value: variant === 'near' ? 0.6 : 0.3 },
      uColor: { value: new THREE.Color(0.85, 0.95, 1.0) },
      uDepth: { value: 0 },
      uBlast: { value: 0 },
      uRise: { value: 0 },
      uSwell: { value: new THREE.Vector3(0, 0, 0) },
      uLit: { value: 0 },
      uAmbientLux: { value: 0 },
      uLampCandela: { value: 0 },
      uLampTable: { value: Array.from({ length: LAMP_TABLE_SIZE }, () => new THREE.Vector4(1, 1, 1, 1)) },
    },
    vertexShader: `
      uniform float uLit;
      uniform float uAmbientLux;
      uniform float uLampCandela;
      uniform vec4 uLampTable[${LAMP_TABLE_SIZE}];
      uniform vec3 uColor;
      varying vec3 vColor;
      uniform float uDepth;
      uniform float uBlast;
      uniform float uRise;
      uniform vec3 uSwell;
      attribute vec3 aRandom;
      varying float vAlpha;

      void main() {
        vec3 pos = position;

        // 自分が沈んだぶんだけ上へ。うねりは、近くの雪がみな一緒に動く（波長が数十 m あるため）
        pos.y += uRise;
        pos += uSwell;
        pos.y = mod(pos.y + ${WRAP / 2}.0, ${WRAP}.0) - ${WRAP / 2}.0;

        // 解放の瞬間、雪が少し外へ押しやられてクリアな視界を作る
        vec3 fromMe = pos - vec3(0.0, 0.0, ${CAMERA_Z});
        vec3 dirToCenter = normalize(fromMe);
        float distToCenter = length(fromMe);
        float blastOffset = smoothstep(10.0, 0.0, distToCenter) * uBlast * 8.0;
        pos += dirToCenter * blastOffset;

        vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);

        float distToCamera = -mvPosition.z;
        float focusDist = 4.5;
        float blur = abs(distToCamera - focusDist) * 0.25;

        float baseSize = 25.0 * aRandom.z * (1.0 - uDepth * 0.4);
        float pointSize = baseSize + (blur * 30.0);

        gl_PointSize = pointSize * (20.0 / distToCamera);
        gl_Position = projectionMatrix * mvPosition;

        float energyConservation = 1.0 / (1.0 + blur * 2.0);
        float depthFade = 1.0 - smoothstep(12.0, 20.0, distToCamera);

        // 吹き飛んだ粒子は透明になる
        float blastFade = 1.0 - smoothstep(0.0, 0.2, uBlast);
        // くり返しの上と下の端では、雪が急に現れたり消えたりしないよう、うすくする
        float wrapFade = 1.0 - smoothstep(${WRAP / 2 - 3}.0, ${WRAP / 2}.0, abs(pos.y));
        // 目のすぐそば（2.5〜4.5 m より近く）の雪は、ピントが合わず大きくにじむだけなので、うすくする
        float nearFade = smoothstep(2.5, 4.5, distToCamera);
        vAlpha = energyConservation * depthFade * blastFade * wrapFade * nearFade;

        // 照らす光：まわりの光（uAmbientLux）と、自分の灯り（見ている向きを、幅 ${LAMP_BEAM_DEG}° で照らす）。
        // 灯りの光は距離の 2 乗で弱まり、雪に当たって目に戻るまでの水（往復）で、波長ごとに減って青くなる。
        // 合わせた光の量を、ほかと同じ決まり（光の量の対数）で、見える明るさにする
        vColor = uColor;
        if (uLit > 0.5) {
          float d = length(mvPosition.xyz);
          float cosA = -mvPosition.z / max(d, 1e-4);
          float beam = smoothstep(${Math.cos(((LAMP_BEAM_DEG / 2 + 5) * Math.PI) / 180).toFixed(4)}, ${Math.cos(((LAMP_BEAM_DEG / 2 - 5) * Math.PI) / 180).toFixed(4)}, cosA);
          float f = clamp(d / ${LAMP_TABLE_STEP_M}.0, 0.0, ${LAMP_TABLE_SIZE - 1}.0 - 0.001);
          int i0 = int(floor(f));
          vec4 a = uLampTable[0];
          vec4 b = uLampTable[1];
          for (int k = 0; k < ${LAMP_TABLE_SIZE - 1}; k++) { if (k == i0) { a = uLampTable[k]; b = uLampTable[k + 1]; } }
          vec4 t = mix(a, b, fract(f));
          float lampLux = uLampCandela / max(d * d, 0.25) * t.w * beam;
          float total = uAmbientLux + lampLux;
          float level = clamp((log(max(total, 1e-30)) / log(10.0) - (${LIGHT_DARK_LOG}.0)) / (${LIGHT_BRIGHT_LOG - LIGHT_DARK_LOG}.0), 0.0, 1.0);
          vColor = (uColor * uAmbientLux + t.rgb * lampLux) / max(total, 1e-30);
          vAlpha *= level;
        }
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec2 xy = gl_PointCoord.xy - vec2(0.5);
        float ll = dot(xy, xy);

        float intensity = exp(-16.0 * ll);
        float core = exp(-60.0 * ll) * 0.6;

        if (intensity < 0.001) discard;

        gl_FragColor = vec4(vColor, (intensity + core) * vAlpha * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [variant])

  // 灯りの光が水でどう減るかの表（その海の植物プランクトンの量で決まる）
  useEffect(() => {
    const table = lampTable(chlorophyll)
    const mat = pointsRef.current?.material as THREE.ShaderMaterial | undefined
    if (!mat) return
    ;(mat.uniforms.uLampTable.value as THREE.Vector4[]).forEach((v, i) => v.set(table[i * 4], table[i * 4 + 1], table[i * 4 + 2], table[i * 4 + 3]))
  }, [chlorophyll])

  useFrame((_, delta) => {
    if (resonancePulse > prevPulse.current) {
      blastForce.current = 1.0
      prevPulse.current = resonancePulse
    }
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

    // うねり（lib/scene/swell.ts）：水の粒は、深さとともに弱まる円を描く
    const swell = swellFromWind(windSpeed)
    const radius = orbitRadius(swell, depth)
    const phase = swell.omega * (performance.now() / 1000)
    // 波は、風が吹いていく向きへ進む。画面の右は見ている向き +90°、奥は見ている向き
    const toward = (windDeg + 180 - viewAzimuth) * Math.PI / 180
    const along = radius * Math.cos(phase)

    if (pointsRef.current) {
      const mat = pointsRef.current.material as THREE.ShaderMaterial
      mat.uniforms.uRise.value = (depth + skipped.current) % WRAP
      ;(mat.uniforms.uSwell.value as THREE.Vector3).set(along * Math.sin(toward), radius * Math.sin(phase), -along * Math.cos(toward))
      mat.uniforms.uDepth.value = THREE.MathUtils.lerp(mat.uniforms.uDepth.value, progress, 0.05)
      mat.uniforms.uBlast.value = blastForce.current
      // 光の量が分かるとき（水の中）は、明るさを雪ごとに求める（自分の灯りを含む）。分からないときは、まわりの明るさだけ
      const lit = lightLux != null && depthM != null
      mat.uniforms.uLit.value = lit ? 1 : 0
      mat.uniforms.uAmbientLux.value = lightLux ?? 0
      mat.uniforms.uLampCandela.value = LAMP_CANDELA
      mat.uniforms.uOpacity.value = (variant === 'near' ? 0.6 : 0.3) * (lit ? 1 : lightLevel)
      if (lightColor) (mat.uniforms.uColor.value as THREE.Color).setRGB(lightColor[0], lightColor[1], lightColor[2])
      else (mat.uniforms.uColor.value as THREE.Color).setRGB(0.85, 0.95, 1.0)
    }
  })

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 3]} />
      </bufferGeometry>
      <shaderMaterial args={[shaderArgs]} />
    </points>
  )
}
