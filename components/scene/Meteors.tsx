'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { flight, meteorIn, SLOT_MS, type Meteor, type ShowerNow } from '@/lib/scene/meteors'
import { shine } from '@/lib/scene/stars'
import { CLOUD_GLSL, NOISE_GLSL, SKY_POINT_GLSL, WATERLINE } from '@/lib/scene/surfaceGlsl'
import type { Vec } from '@/lib/weather/places'

// 入口の夜空の流れ星（いつ、どこから、どれだけ来るかは lib/scene/meteors.ts）。
// 道の全体を細い帯で置き、光がその上を走る。通ったあとは、目に残った光が消えていく

/** 通ったあとの光が、目に残っている長さ（秒）。作り手が決めた */
const LINGER = 0.16

const vertexShader = /* glsl */ `
  precision highp float;
  uniform float uTime, uWind, uRain, uSnow, uClouds, uFog, uAspect, uTanHalf, uLook, uZoom, uHalfHeight, uWidth;
  uniform vec2 uWindDir, uFocus;
  uniform vec3 uStart, uEnd;   // 光り始める所と消える所（右、上、前。km）
  varying vec2 vNdc;
  varying vec2 vPoint;    // 画面の上の位置（ポイント）
  varying vec4 vEnds;     // 道の両端の、画面の上の位置（ポイント）
  varying vec2 vDepth;    // 両端までの奥行き
  varying vec2 vThrough;  // 両端での、雲と霧を通って届く割合
  ${NOISE_GLSL}
  ${CLOUD_GLSL}
  ${SKY_POINT_GLSL}

  void main() {
    vec3 a = onScreen(uStart), b = onScreen(uEnd);
    vec2 unit = vec2(uAspect, 1.0) * uHalfHeight;
    vEnds = vec4(a.xy * unit, b.xy * unit);
    vDepth = vec2(a.z, b.z);
    vThrough = vec2(clearness(uStart.xy / max(uStart.z, 1.0)), clearness(uEnd.xy / max(uEnd.z, 1.0)));
    vec2 run = vEnds.zw - vEnds.xy;
    run /= max(length(run), 1e-3);
    float room = uWidth * 3.0 + 1.0;
    vPoint = mix(vEnds.xy, vEnds.zw, position.x) + run * (position.x * 2.0 - 1.0) * room + vec2(-run.y, run.x) * position.y * room;
    vNdc = vPoint / unit;
    gl_Position = min(a.z, b.z) < 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(vNdc, 0.0, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform float uTime, uUnder, uOpacity, uReady, uWidth, uAge, uSeconds;
  uniform vec3 uLight;
  varying vec2 vNdc;
  varying vec2 vPoint;
  varying vec4 vEnds;
  varying vec2 vDepth;
  varying vec2 vThrough;
  ${WATERLINE}
  void main() {
    vec2 run = vEnds.zw - vEnds.xy;
    // いま光っている先頭が、画面の上で道のどこか（遠ざかるほど、画面ではゆっくり進む）
    float gone = min(1.0, uAge / uSeconds);
    float head = gone * vDepth.y / mix(vDepth.x, vDepth.y, gone);
    float k = clamp(dot(vPoint - vEnds.xy, run) / max(dot(run, run), 1e-6), 0.0, head);
    float off = length(vPoint - vEnds.xy - run * k);
    float s = k * vDepth.x / mix(vDepth.y, vDepth.x, k);
    // だんだん明るくなり、終わりぎわにいちばん明るくなって、すっと消える
    float glow = smoothstep(0.0, 0.6, s) * (1.0 - smoothstep(0.74, 1.0, s));
    float light = glow * exp(-max(0.0, uAge - s * uSeconds) / ${LINGER.toFixed(2)}) * exp(-off * off / (2.0 * uWidth * uWidth));
    light *= mix(vThrough.x, vThrough.y, s) * uOpacity * uReady * (1.0 - belowWaterline(vNdc, uUnder, uTime));
    gl_FragColor = vec4(uLight * light, 1.0);
  }
`

const HORIZON_UP = 0.07 // 水平線のすぐ上（画面の高さの半分を 1 とする）には出さない。霞と波に隠れるため

/** uniforms は海面の眺めと同じもの。viewAzimuth は見ている向き（方位、度） */
export function Meteors({ showers, place, viewAzimuth, uniforms }: {
  showers: ShowerNow[]
  place: { lat: number, lon: number } | null
  viewAzimuth: number
  uniforms: Record<string, THREE.IUniform>
}) {
  const height = useThree((s) => s.size.height)
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms,
      uStart: { value: new THREE.Vector3() }, uEnd: { value: new THREE.Vector3() }, uLight: { value: new THREE.Vector3() },
      uHalfHeight: { value: 1 }, uWidth: { value: 1 }, uAge: { value: 0 }, uSeconds: { value: 1 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  }), [uniforms])
  useEffect(() => () => material.dispose(), [material])
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 2, 1, 3])
    return g
  }, [])
  useEffect(() => () => geometry.dispose(), [geometry])

  const ref = useRef<THREE.Mesh>(null)
  const slot = useRef(0)
  const next = useRef<{ meteor: Meteor, placed: boolean } | null>(null)
  useFrame(() => {
    const mesh = ref.current
    if (!mesh) return
    const now = Date.now(), current = Math.floor(now / SLOT_MS)
    if (current !== slot.current) {
      slot.current = current
      const meteor = place && showers.length ? meteorIn(current, showers, place) : null
      next.current = meteor ? { meteor, placed: false } : null
    }
    mesh.visible = false
    if (!next.current) return
    const { meteor, placed } = next.current, u = material.uniforms
    const age = (now - meteor.at) / 1000
    if (age < 0) return
    if (!placed) {
      next.current.placed = true
      const way = route(meteor, viewAzimuth, u)
      u.uStart.value.set(...way.start)
      u.uEnd.value.set(...way.end)
      u.uSeconds.value = way.seconds
      const { peak, spread } = shine(meteor.over)
      u.uLight.value.setScalar(peak)
      u.uWidth.value = spread
    }
    if (age > u.uSeconds.value + LINGER * 5) { next.current = null; return }
    u.uAge.value = age
    u.uHalfHeight.value = height / 2
    mesh.visible = true
  })
  return <mesh ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={102} visible={false} />
}

/** その流れ星の道（右、上、前。km）。画面の空の中の、決まった割合の所を通る */
function route({ across, up, shower }: Meteor, viewAzimuth: number, u: Record<string, THREE.IUniform>) {
  const focus = u.uFocus.value as THREE.Vector2, horizon = focus.y + HORIZON_UP
  // 画面の点を、見ている向きから見た向きにする（海面の眺めと同じ式）
  const nx = across * 1.8 - 0.9, ny = horizon + up * (0.94 - horizon)
  const x = (focus.x + (nx - focus.x) / u.uZoom.value) * u.uAspect.value * u.uTanHalf.value
  const y = (focus.y + (ny - focus.y) / u.uZoom.value) * u.uTanHalf.value
  const cl = Math.cos(u.uLook.value), sl = Math.sin(u.uLook.value), long = Math.hypot(x, y, 1)
  const middle: Vec = [x / long, (y * cl + sl) / long, (cl - y * sl) / long]
  const [east, north, high] = shower.from
  const sv = Math.sin((viewAzimuth * Math.PI) / 180), cv = Math.cos((viewAzimuth * Math.PI) / 180)
  return flight(middle, [east * cv - north * sv, high, north * cv + east * sv], high, shower.speed)
}
