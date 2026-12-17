'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { onSeaEvent, type SeaEvent } from '@/lib/scene/seaEvents'

// 泡の音には、泡が見える（泡は本当にそこにあるもの）。
// 鯨の声や和音には、色や光を付けない（音は耳で聞くもので、作り手が色を決めることになるから）

// 音の出来事を受け取って、次の描画のときに映像へ反映するための入れ物
function useSeaEventQueue(type: SeaEvent['type']) {
  const queue = useRef<SeaEvent[]>([])
  useEffect(() => onSeaEvent((event) => { if (event.type === type) queue.current.push(event) }), [type])
  return queue
}

// --- 泡 ---
// 泡の見え方（音の泡と、水に入ったときの泡で同じ）
function bubbleShader() {
  return {
    uniforms: { uPixelsPerUnit: { value: 1 }, uLight: { value: 1 }, uTint: { value: new THREE.Color(0.82, 0.93, 1.0) } },
    vertexShader: `
      attribute float aAlpha;
      attribute float aSize;
      attribute float aBlur;
      uniform float uPixelsPerUnit;
      varying float vAlpha;
      varying float vBlur;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelsPerUnit / -mv.z;
        gl_Position = projectionMatrix * mv;
        vAlpha = aAlpha;
        vBlur = aBlur;
      }
    `,
    fragmentShader: `
      uniform float uLight;
      uniform vec3 uTint;
      varying float vAlpha;
      varying float vBlur;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        if (r > 1.0 || vAlpha <= 0.001) discard;
        // 絵に描いた泡（均一な太い輪郭と大きな白い照り）にしない。
        // 水の中の本物の泡のように、上から光を受けて縁の上側だけが明るく、内側の下に小さく光が集まる。
        // 手前の泡ほどピントが外れて、縁がにじむ
        float edge = mix(0.10, 0.30, vBlur);
        float ring = smoothstep(0.86 - edge, 0.93, r) * (1.0 - smoothstep(0.93, 1.0, r));
        float lit = 0.35 + 0.65 * smoothstep(0.35, -0.5, c.y);
        float caustic = exp(-dot(c - vec2(0.08, 0.22), c - vec2(0.08, 0.22)) * 60.0) * 0.22;
        vec2 h = c - vec2(-0.2, -0.24);
        float shine = exp(-dot(h, h) * mix(260.0, 70.0, vBlur)) * 0.55;
        float a = (ring * lit * 0.6 + caustic + shine) * vAlpha * uLight;
        // 泡は、受けている光の色に見える
        gl_FragColor = vec4(uTint * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }
}

const BUBBLE_MAX = 40
const BUBBLE_Z = 1.2

/** 正直な光の明るさ 0..1（lib/scene/light.ts）。暗いところでは、光を受けて見えるものも見えなくなる */
export function SoundBubbles({ lightLevel = 1, lightColor = null }: { lightLevel?: number, lightColor?: [number, number, number] | null }) {
  const queue = useSeaEventQueue('bubbles')
  const { camera, viewport } = useThree()
  const state = useMemo(() => ({
    start: new Float32Array(BUBBLE_MAX).fill(-1e9),
    duration: new Float32Array(BUBBLE_MAX).fill(1),
    x: new Float32Array(BUBBLE_MAX),
    z: new Float32Array(BUBBLE_MAX),
    radius: new Float32Array(BUBBLE_MAX),
    seed: new Float32Array(BUBBLE_MAX),
    next: 0,
  }), [])

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BUBBLE_MAX * 3), 3))
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(BUBBLE_MAX), 1))
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(BUBBLE_MAX), 1))
    g.setAttribute('aBlur', new THREE.BufferAttribute(new Float32Array(BUBBLE_MAX), 1))
    return g
  }, [])

  const shaderArgs = useMemo(bubbleShader, [])

  const material = useRef<THREE.ShaderMaterial>(null)

  useFrame((frame) => {
    const now = frame.clock.elapsedTime
    // 1 ワールド単位が、距離 1 のところで何ピクセルになるか（画面の大きさが変わっても合うよう毎回求める）
    const cam = frame.camera as THREE.PerspectiveCamera
    if (material.current) {
      material.current.uniforms.uLight.value = lightLevel
      if (lightColor) (material.current.uniforms.uTint.value as THREE.Color).setRGB(lightColor[0], lightColor[1], lightColor[2])
      material.current.uniforms.uPixelsPerUnit.value = (frame.size.height * frame.viewport.dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360))
    }
    // 画面の端からの位置を、そのときの画面の広さで決める
    const view = viewport.getCurrentViewport(camera, new THREE.Vector3(0, 0, BUBBLE_Z))
    const halfW = view.width / 2, halfH = view.height / 2

    while (queue.current.length > 0) {
      const event = queue.current.shift()
      if (!event || event.type !== 'bubbles') continue
      const baseX = Math.sign(event.side || 1) * halfW * (0.5 + Math.random() * 0.3)
      for (let i = 0; i < event.count; i++) {
        const k = state.next
        state.next = (state.next + 1) % BUBBLE_MAX
        state.start[k] = now + i * event.step + Math.random() * 0.06
        state.duration[k] = 3.4 + Math.random() * 1.2
        state.x[k] = baseX + (Math.random() - 0.5) * 0.18
        state.z[k] = BUBBLE_Z + (Math.random() - 0.5) * 1.4
        // 小さな粒。音と同じく、あとから昇る泡ほど小さい
        state.radius[k] = (0.05 + Math.random() * 0.03) * (1 - i * 0.08)
        state.seed[k] = Math.random() * 10
      }
    }

    const pos = geometry.getAttribute('position') as THREE.BufferAttribute
    const alpha = geometry.getAttribute('aAlpha') as THREE.BufferAttribute
    const sizeAttr = geometry.getAttribute('aSize') as THREE.BufferAttribute
    const blurAttr = geometry.getAttribute('aBlur') as THREE.BufferAttribute
    for (let k = 0; k < BUBBLE_MAX; k++) {
      const t = now - state.start[k]
      const d = state.duration[k]
      if (t < 0 || t > d) { alpha.setX(k, 0); continue }
      const f = t / d
      // 足元から昇り、ゆらゆら揺れながら、上へいくほど少し膨らむ
      const y = -halfH * 1.1 + f * halfH * 2.3
      const x = state.x[k] + Math.sin(t * 2.6 + state.seed[k]) * 0.05 * (0.4 + f)
      pos.setXYZ(k, x, y, state.z[k])
      // 手前（カメラに近い）泡ほど大きく、ピントが外れてにじむ
      const near = THREE.MathUtils.clamp((state.z[k] - BUBBLE_Z + 0.7) / 1.4, 0, 1)
      sizeAttr.setX(k, state.radius[k] * (1 + f * 0.3) * (1 + near * 0.8))
      blurAttr.setX(k, near)
      alpha.setX(k, THREE.MathUtils.smoothstep(t, 0, 0.5) * (1 - THREE.MathUtils.smoothstep(f, 0.6, 1)) * (0.9 - near * 0.3))
    }
    pos.needsUpdate = true
    alpha.needsUpdate = true
    sizeAttr.needsUpdate = true
    blurAttr.needsUpdate = true
  })

  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={3}>
      <shaderMaterial ref={material} args={[shaderArgs]} />
    </points>
  )
}

// --- 水に入ったときの泡 ---
// 水に入ると、体や服のまわりに入っていた空気が、泡になって昇る（本当に起きること）。
// 泡そのものは 1 秒に約 0.2〜0.35 m で昇り（小さい泡ほど遅い）、自分はそのあいだも沈んでいるので、
// 自分から見ると、泡は「昇る速さ＋沈む速さ」で上へ離れていく。下を向いているので、こちらへ流れて画面の外へ消える
const ENTRY_MAX = 60
const ENTRY_CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置

export function EntryBubbles({ lightLevel = 1, lightColor = null, sinkSpeed = 0 }: {
  lightLevel?: number, lightColor?: [number, number, number] | null, sinkSpeed?: number
}) {
  const queue = useSeaEventQueue('entry')
  const state = useMemo(() => ({
    start: new Float32Array(ENTRY_MAX).fill(-1e9),
    x: new Float32Array(ENTRY_MAX),
    y: new Float32Array(ENTRY_MAX),
    z: new Float32Array(ENTRY_MAX),
    radius: new Float32Array(ENTRY_MAX),
    rise: new Float32Array(ENTRY_MAX),
    seed: new Float32Array(ENTRY_MAX),
    next: 0,
  }), [])
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ENTRY_MAX * 3), 3))
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(ENTRY_MAX), 1))
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(ENTRY_MAX), 1))
    g.setAttribute('aBlur', new THREE.BufferAttribute(new Float32Array(ENTRY_MAX), 1))
    return g
  }, [])
  useEffect(() => () => geometry.dispose(), [geometry])
  const shaderArgs = useMemo(bubbleShader, [])
  const material = useRef<THREE.ShaderMaterial>(null)
  const speed = useRef(sinkSpeed)
  speed.current = sinkSpeed

  useFrame((frame) => {
    const now = frame.clock.elapsedTime
    const cam = frame.camera as THREE.PerspectiveCamera
    if (material.current) {
      material.current.uniforms.uLight.value = lightLevel
      if (lightColor) (material.current.uniforms.uTint.value as THREE.Color).setRGB(lightColor[0], lightColor[1], lightColor[2])
      material.current.uniforms.uPixelsPerUnit.value = (frame.size.height * frame.viewport.dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360))
    }
    while (queue.current.length > 0) {
      const event = queue.current.shift()
      if (!event || event.type !== 'entry') continue
      for (let i = 0; i < Math.min(event.count, ENTRY_MAX); i++) {
        const k = state.next
        state.next = (state.next + 1) % ENTRY_MAX
        // 体のまわり（左右と前後に 1 m ほど、目より 0.5〜4 m 下。足の先まで）から、少しずつ時間をずらして
        state.start[k] = now + Math.random() * 0.3
        state.x[k] = (Math.random() - 0.5) * 2.0
        state.z[k] = ENTRY_CAMERA_Z + (Math.random() - 0.5) * 2.0
        state.y[k] = -0.5 - Math.random() * 3.5
        state.radius[k] = 0.01 + Math.random() * 0.03
        // 小さい泡ほどゆっくり昇る（直径 2〜8 mm で、およそ 0.2〜0.35 m/秒）
        state.rise[k] = 0.2 + (state.radius[k] - 0.01) / 0.03 * 0.15
        state.seed[k] = Math.random() * 10
      }
    }
    const pos = geometry.getAttribute('position') as THREE.BufferAttribute
    const alpha = geometry.getAttribute('aAlpha') as THREE.BufferAttribute
    const size = geometry.getAttribute('aSize') as THREE.BufferAttribute
    const blur = geometry.getAttribute('aBlur') as THREE.BufferAttribute
    for (let k = 0; k < ENTRY_MAX; k++) {
      const t = now - state.start[k]
      if (t < 0 || t > 6) { alpha.setX(k, 0); continue }
      const y = state.y[k] + (state.rise[k] + speed.current) * t
      if (y > 1.0) { alpha.setX(k, 0); continue }
      const x = state.x[k] + Math.sin(t * 5.0 + state.seed[k]) * 0.03
      pos.setXYZ(k, x, y, state.z[k])
      // 目に近い泡ほど、ピントが外れてにじむ
      const d = Math.hypot(x, y, state.z[k] - ENTRY_CAMERA_Z)
      const near = THREE.MathUtils.clamp(1 - (d - 0.4) / 1.2, 0, 1)
      size.setX(k, state.radius[k] * 2)
      blur.setX(k, near)
      alpha.setX(k, THREE.MathUtils.smoothstep(t, 0, 0.2) * (1 - THREE.MathUtils.smoothstep(y, 0.2, 1.0)) * (0.9 - near * 0.4))
    }
    pos.needsUpdate = true
    alpha.needsUpdate = true
    size.needsUpdate = true
    blur.needsUpdate = true
  })

  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={3}>
      <shaderMaterial ref={material} args={[shaderArgs]} />
    </points>
  )
}
