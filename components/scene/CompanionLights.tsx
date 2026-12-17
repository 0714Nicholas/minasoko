'use client'

import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { lampColour } from '@/lib/scene/light'

const MAX_COMPANIONS = 24
const GOLDEN_RATIO = 0.618034
// DeepSeaCanvas のカメラの位置
const CAMERA_Z = 4.5
// 海底に着いたときの目の高さ（m）
const EYE_M = 2

// 一緒に潜っている人の灯り。マリンスノー（青白く落ちていく粒）と区別できるよう、
// 暖かい色で、その場でゆっくり明滅する（一緒に沈んでいるので、自分から見ると止まって見える）。
// 水の中では、灯りの光も、相手までの水を通るあいだに赤から先に吸われるので、遠い人ほど青く見える
// （画面の 1 を 1 m とする。色は lib/scene/light.ts の水の吸収から出す）
// 並び（docs/rules-draft.md「一緒に潜る人」「見ている向き」）：近すぎたら離れる、だけを決める。
// 横にも上下にも離れるので、ほかの人は、少し前の、少し下に居る。沈んでいるあいだは真下を見るので、
// 下の暗がりに灯りが見える。海底に着けば、みな同じ海底に降りて、前のほうに並ぶ
// 水面にいるあいだは、みな水面に浮かんでいる
function layout(i: number) {
  const f = (x: number) => x - Math.floor(x)
  // 前を中心に、左右 60° のあいだに散らす
  const bearing = (f(i * GOLDEN_RATIO) - 0.5) * 2 * (Math.PI / 3)
  // 横の距離 4〜9 m。下へは、真下を見たとき画面に入る深さ（横の距離の約 2.6 倍）
  const across = 4 + 5 * f(i * 0.381966 + 0.2)
  const below = across * 2.6 + (i % 3)
  return { x: Math.sin(bearing) * across, z: CAMERA_Z - Math.cos(bearing) * across, below }
}

export function CompanionLights({ count, inWater = true, chlorophyll, depthM = null, seabedM = null }: {
  count: number, inWater?: boolean, chlorophyll?: number,
  /** いまの水深（m）。水面にいるときは null */
  depthM?: number | null,
  /** 海底の深さ（m） */
  seabedM?: number | null,
}) {
  const pointsRef = useRef<THREE.Points>(null)
  const alphaRef = useRef(new Float32Array(MAX_COMPANIONS))

  const seeds = useMemo(() => {
    const seeds = new Float32Array(MAX_COMPANIONS * 3)
    for (let i = 0; i < MAX_COMPANIONS; i++) {
      seeds[i * 3 + 0] = Math.random() * Math.PI * 2
      seeds[i * 3 + 1] = 0.5 + Math.random() * 0.8
      seeds[i * 3 + 2] = 0.75 + Math.random() * 0.5
    }
    return seeds
  }, [])

  // どこまで下に居られるか：水面からの深さと、海底までの高さのうち、近いほう（水面にいれば 0）
  const room = depthM == null || !inWater ? 0
    : Math.max(0, Math.min(depthM, seabedM == null ? Infinity : seabedM - Math.min(depthM, seabedM - EYE_M)))
  // 1 m 単位に丸めて、色の計算を減らす
  const roomStep = Math.round(room)

  const positions = useMemo(() => {
    const positions = new Float32Array(MAX_COMPANIONS * 3)
    for (let i = 0; i < MAX_COMPANIONS; i++) {
      const c = layout(i)
      positions[i * 3 + 0] = c.x
      positions[i * 3 + 1] = -Math.min(c.below, roomStep)
      positions[i * 3 + 2] = c.z
    }
    return positions
  }, [roomStep])

  // 相手までの水を通ったあとの色（水の外では、そのままの色）
  const tints = useMemo(() => {
    const tints = new Float32Array(MAX_COMPANIONS * 3)
    for (let i = 0; i < MAX_COMPANIONS; i++) {
      const meters = Math.hypot(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2] - CAMERA_Z)
      const c = inWater ? lampColour([1, 1, 1], meters, chlorophyll) : [1, 1, 1]
      tints.set(c, i * 3)
    }
    return tints
  }, [positions, inWater, chlorophyll])

  const shaderArgs = useMemo(() => ({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      uniform float uTime;
      attribute vec3 aSeed;
      attribute vec3 aTint;
      varying vec3 vTint;
      attribute float aAlpha;
      varying float vAlpha;

      void main() {
        vec3 pos = position;
        pos.x += sin(uTime * 0.25 * aSeed.y + aSeed.x) * 0.18;
        pos.y += cos(uTime * 0.2 * aSeed.y + aSeed.x) * 0.12;

        vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);
        float dist = -mvPosition.z;
        gl_PointSize = 26.0 * aSeed.z * (20.0 / dist);
        gl_Position = projectionMatrix * mvPosition;

        // ゆっくりした呼吸のような明滅
        float breath = 0.75 + 0.25 * sin(uTime * 0.6 * aSeed.y + aSeed.x * 3.0);
        vAlpha = aAlpha * breath;
        vTint = aTint;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying vec3 vTint;

      void main() {
        vec2 xy = gl_PointCoord.xy - vec2(0.5);
        float ll = dot(xy, xy);
        float halo = exp(-14.0 * ll) * 0.55;
        float core = exp(-120.0 * ll);
        float intensity = halo + core;
        if (intensity < 0.002) discard;
        vec3 color = mix(vec3(1.0, 0.78, 0.52), vec3(1.0, 0.95, 0.85), core);
        gl_FragColor = vec4(color * vTint, intensity * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])

  useFrame((state, delta) => {
    const points = pointsRef.current
    if (!points) return
    const visible = Math.min(MAX_COMPANIONS, Math.max(0, count))
    const alphas = alphaRef.current
    for (let i = 0; i < MAX_COMPANIONS; i++) {
      const target = i < visible ? 1 : 0
      alphas[i] = THREE.MathUtils.lerp(alphas[i], target, Math.min(1, delta * 0.8))
    }
    const attr = points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute
    attr.needsUpdate = true
    ;(points.material as THREE.ShaderMaterial).uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <points ref={pointsRef} frustumCulled={false} renderOrder={101}>
      <bufferGeometry key={`${roomStep}-${inWater}`}>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aSeed" args={[seeds, 3]} />
        <bufferAttribute attach="attributes-aTint" args={[tints, 3]} />
        <bufferAttribute attach="attributes-aAlpha" args={[alphaRef.current, 1]} />
      </bufferGeometry>
      <shaderMaterial args={[shaderArgs]} />
    </points>
  )
}
