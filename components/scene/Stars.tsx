'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { StarField } from '@/lib/scene/stars'
import { CLOUD_GLSL, NOISE_GLSL, REACH_GLSL, WATERLINE } from '@/lib/scene/surfaceGlsl'

// 入口の夜空の星（どの星をどの明るさで見せるかは lib/scene/stars.ts）。
// 海面の眺め（SurfaceView）の上に、星だけを点で足す。雲・霧・波・月の円盤・水の線に隠れるかどうかは、
// 海面の眺めと同じ式と同じ値で、星ごとに 1 回だけ調べる。画素ごとに星を探すより、ずっと軽い

const vertexShader = /* glsl */ `
  precision highp float;
  uniform float uTime, uWind, uRain, uSnow, uClouds, uFog, uReady, uAspect, uTanHalf, uPixel, uUnder, uEye, uTop, uSteep, uOpacity, uLook, uZoom, uMoonOn, uDpr, uFlicker;
  uniform vec2 uWindDir, uFocus, uMoonP, uSquash;
  uniform sampler2D uLong, uMiddle;
  attribute vec3 aColour;
  attribute vec3 aShape;   // 光の広がり（ポイント）、またたきの強さ、またたきの時期
  varying vec3 vColour;
  varying vec2 vShape;
  ${NOISE_GLSL}
  ${CLOUD_GLSL}
  ${REACH_GLSL}
  ${WATERLINE}

  void main() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);   // 見えない星は、画面の外へ置く
    gl_PointSize = 1.0;
    vColour = vec3(0.0);
    vShape = vec2(1.0);
    // 向きを、画面の上の位置にする（海面の眺めの、画面の点から向きを出す計算の逆）
    vec3 d = position;
    float cl = cos(uLook), sl = sin(uLook);
    float ahead = d.z * cl + d.y * sl;
    if (ahead < 0.05 || uOpacity * uReady < 0.004) return;
    vec2 c = vec2(d.x, d.y * cl - d.z * sl) / ahead;
    vec2 ndc = uFocus + (vec2(c.x / uAspect, c.y) / uTanHalf - uFocus) * uZoom;
    if (abs(ndc.x) > 1.02 || abs(ndc.y) > 1.02) return;
    vec2 p = d.xy / max(d.z, 0.02);
    // 月の円盤のうしろの星は見えない（欠けて暗い側でも）
    vec2 m = p - uMoonP;
    m.y /= uSquash.y;
    if (uMoonOn > 0.5 && length(m) < ${Math.tan((0.26 * Math.PI) / 180).toFixed(6)} + uPixel) return;
    // 波にさえぎられる星（低い星だけ調べる。目の高さより高く見える波は、15°より上には来ない）
    if (d.y < 0.26 && reach(vec3(0.0, uEye, 0.0), d) >= 0.0) return;

    float veil = clamp(uFog + uSnow * 0.35 + uRain * 0.22, 0.0, 1.0);
    float through = 1.0 - cloudCover(cloudPlace(p.x, p.y));
    through *= through * (1.0 - smoothstep(0.75, 1.0, uClouds));
    through *= 1.0 - veil * exp(-p.y * mix(12.0, 4.0, uFog)) * 0.92;
    through *= 1.0 - belowWaterline(ndc, uUnder, uTime);
    float t = uTime * (1.6 + 1.8 * aShape.z) + aShape.z * 40.0;
    float flicker = 1.0 + uFlicker * aShape.y * (sin(t) * 0.6 + sin(t * 2.3 + 1.0) * 0.4);
    vColour = aColour * through * flicker * uOpacity * uReady;
    float spread = aShape.x * uDpr;
    float size = ceil(spread * 6.0) + 2.0;
    vShape = vec2(size, spread);
    gl_PointSize = size;
    gl_Position = vec4(ndc, 0.0, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  precision highp float;
  varying vec3 vColour;
  varying vec2 vShape;
  void main() {
    vec2 d = (gl_PointCoord - 0.5) * vShape.x;
    gl_FragColor = vec4(vColour * exp(-dot(d, d) / (2.0 * vShape.y * vShape.y)), 1.0);
  }
`

/** uniforms は海面の眺めと同じもの（同じ物を指すので、毎フレームの値がそのまま届く） */
export function Stars({ field, uniforms }: { field: StarField | null, uniforms: Record<string, THREE.IUniform> }) {
  const dpr = useThree((s) => s.viewport.dpr)
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uDpr: { value: 1 }, uFlicker: { value: 1 } },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // 空の光に足す。画面の透け具合は変えない
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  }), [uniforms])
  useEffect(() => () => material.dispose(), [material])
  const geometry = useMemo(() => new THREE.BufferGeometry(), [])
  useEffect(() => () => geometry.dispose(), [geometry])

  useEffect(() => {
    const put = (name: string, data: Float32Array) => {
      const old = geometry.getAttribute(name) as THREE.BufferAttribute | undefined
      // 見える星の数は少しずつ変わる。入れ物は大きめに作っておき、足りなくなったときだけ作り直す
      if (!old || old.array.length < data.length) {
        const room = new Float32Array(Math.max(300 * 3, data.length * 2))
        room.set(data)
        geometry.setAttribute(name, new THREE.BufferAttribute(room, 3).setUsage(THREE.DynamicDrawUsage))
      } else {
        ;(old.array as Float32Array).set(data)
        old.needsUpdate = true
      }
    }
    if (field) {
      put('position', field.direction)
      put('aColour', field.colour)
      put('aShape', field.shape)
    }
    geometry.setDrawRange(0, field?.count ?? 0)
  }, [field, geometry])

  const ref = useRef<THREE.Points>(null)
  const still = useRef(false)
  useEffect(() => { still.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches }, [])
  useFrame(() => {
    material.uniforms.uDpr.value = dpr
    material.uniforms.uFlicker.value = still.current ? 0 : 1
    if (ref.current) ref.current.visible = (field?.count ?? 0) > 0
  })
  return <points ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={101} />
}
