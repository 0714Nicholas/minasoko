'use client'

import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { UnderwaterLight } from '@/lib/scene/light'

// 頭上の海面から差し込む光。潜るほど遠く・暗くなり、浮上の直前にまた近づいてくる。
// 曇天の海では弱く、快晴の海では明るい。現地が夜なら暗く、月が出ていれば銀色の光の筋が深いところまで差す
// light を渡したとき（みんなで潜るとき）は、正直な光の決まり（lib/scene/light.ts）だけで明るさと色を決める。
// 最低限の明るさを足さないので、深いところでは見えなくなる
export function SurfaceLight({ progress, clouds, outro, sunAltitude = 20, moonAltitude = -90, moonIllumination = 0, light = null, rising = false }: {
  progress: number, clouds: number, outro: number, sunAltitude?: number, moonAltitude?: number, moonIllumination?: number,
  light?: UnderwaterLight | null
  /** 浮上しているとき。顔を上げるので光が正面に入る。まぶしすぎないように弱める */
  rising?: boolean
}) {
  const meshRef = useRef<THREE.Mesh>(null)
  const intensity = useRef(0)
  const moonLight = useRef(0)

  const shaderArgs = useMemo(() => ({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uMoon: { value: 0 },
      uColor: { value: new THREE.Color(0.62, 0.84, 1.0) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uMoon;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv - vec2(0.5, 0.62);
        // 横に広い楕円のにじみ（海面）
        float glow = exp(-(p.x * p.x * 5.0 + p.y * p.y * 22.0));
        // 下へ伸びるかすかな光の筋（ゆっくり揺れる）
        float rays = 0.5 + 0.5 * sin(vUv.x * 38.0 + sin(uTime * 0.15 + vUv.x * 6.0) * 2.0);
        rays *= smoothstep(0.95, 0.2, vUv.y) * smoothstep(0.0, 0.5, vUv.y) * exp(-p.x * p.x * 6.0);
        // 月の光の筋：細く、ゆっくり揺れ、潜っても上のほうに残る
        float moonRays = pow(0.5 + 0.5 * sin(vUv.x * 23.0 + sin(uTime * 0.09 + vUv.x * 4.0) * 1.6), 3.0);
        moonRays *= smoothstep(1.0, 0.25, vUv.y) * smoothstep(0.0, 0.6, vUv.y) * exp(-p.x * p.x * 3.0);
        float a = (glow + rays * 0.18) * uIntensity;
        float m = moonRays * uMoon * 0.26;
        // 加算合成では色に不透明度がもう一度かかる。海面の光はこれまでどおり（a の二乗）にし、
        // 月の筋だけは m に比例して足す（二乗すると、ほとんど見えなくなる）
        float alpha = max(a + m, 1e-4);
        vec3 col = (uColor * a * a + vec3(0.82, 0.88, 0.97) * m) / alpha;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])

  useFrame((state, delta) => {
    const mesh = meshRef.current
    if (!mesh) return
    const depth = THREE.MathUtils.clamp(progress, 0, 1)
    // 現地の空の明るさ：昼は 1、夜は暗く（真っ暗にはしない）、月夜は月の満ち欠けのぶん明るい
    const day = THREE.MathUtils.smoothstep(sunAltitude, -6, 10)
    const moon = THREE.MathUtils.smoothstep(moonAltitude, -2, 5) * moonIllumination * (1 - day) * (1 - (clouds / 100) * 0.8)
    const sky = 0.55 + day * 0.45 + moon * 0.2
    const target = light
      ? light.level * (rising ? 0.55 : 1.28)
      : (Math.pow(1 - depth, 1.6) * 1.2 + 0.08 + outro * 0.6) * (1 - (clouds / 100) * 0.5) * sky
    const moonTarget = light ? light.moonShare * light.level : moon
    intensity.current = THREE.MathUtils.lerp(intensity.current, target, Math.min(1, delta * (rising ? 1.5 : 0.5)))
    moonLight.current = THREE.MathUtils.lerp(moonLight.current, moonTarget, Math.min(1, delta * 0.3))
    const mat = mesh.material as THREE.ShaderMaterial
    if (light) (mat.uniforms.uColor.value as THREE.Color).setRGB(light.color[0], light.color[1], light.color[2])
    else (mat.uniforms.uColor.value as THREE.Color).setRGB(0.62, 0.84, 1.0)
    mat.uniforms.uIntensity.value = intensity.current
    mat.uniforms.uMoon.value = moonLight.current
    mat.uniforms.uTime.value = state.clock.elapsedTime
    // 深くなるほど海面は上へ遠ざかり、小さくなる
    // 浅いうちは光の中心が画面の上端あたり、深くなると上へ抜けて見えなくなっていく
    const recede = depth * (1 - outro)
    mesh.position.y = 3.0 + recede * 1.6
    const s = 1 - recede * 0.35
    mesh.scale.set(s, s, 1)
  })

  return (
    <mesh ref={meshRef} position={[0, 3.0, -6]} renderOrder={-1}>
      <planeGeometry args={[22, 9]} />
      <shaderMaterial args={[shaderArgs]} />
    </mesh>
  )
}
