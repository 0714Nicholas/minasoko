'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { onSeaEvent, type SeaEvent } from '@/lib/scene/seaEvents'

// 聞こえる音を、目にも見せる。
// 泡の音 → その側を小さな泡が昇る／鯨の声 → 下の遠くがかすかに明るむ／和音が移る → 水の色がほんの少し変わる

// 音の出来事を受け取って、次の描画のときに映像へ反映するための入れ物
function useSeaEventQueue(type: SeaEvent['type']) {
  const queue = useRef<SeaEvent[]>([])
  useEffect(() => onSeaEvent((event) => { if (event.type === type) queue.current.push(event) }), [type])
  return queue
}

// --- 泡 ---
const BUBBLE_MAX = 40
const BUBBLE_Z = 1.2

/** 正直な光の明るさ 0..1（lib/scene/light.ts）。暗いところでは、光を受けて見えるものも見えなくなる */
export function SoundBubbles({ lightLevel = 1 }: { lightLevel?: number }) {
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

  const shaderArgs = useMemo(() => ({
    uniforms: { uPixelsPerUnit: { value: 1 }, uLight: { value: 1 } },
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
        gl_FragColor = vec4(vec3(0.82, 0.93, 1.0) * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])

  const material = useRef<THREE.ShaderMaterial>(null)

  useFrame((frame) => {
    const now = frame.clock.elapsedTime
    // 1 ワールド単位が、距離 1 のところで何ピクセルになるか（画面の大きさが変わっても合うよう毎回求める）
    const cam = frame.camera as THREE.PerspectiveCamera
    if (material.current) {
      material.current.uniforms.uLight.value = lightLevel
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

// --- 鯨 ---
const WHALE_SLOTS = 3

/** 正直な光の明るさ 0..1（lib/scene/light.ts）。暗いところでは、光を受けて見えるものも見えなくなる */
export function WhaleGlow({ lightLevel = 1 }: { lightLevel?: number }) {
  const queue = useSeaEventQueue('whale')
  const { camera, viewport } = useThree()
  const meshes = useRef<(THREE.Mesh | null)[]>([])
  const slots = useMemo(() => Array.from({ length: WHALE_SLOTS }, () => ({ start: -1e9, level: 0, x: 0 })), [])
  const next = useRef(0)

  const shaderArgs = useMemo(() => ({
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv - 0.5;
        // 輪郭のない、ぼんやりした明るみ。深いところの水が、遠くでかすかに照らされるくらい
        float g = exp(-(p.x * p.x * 5.0 + p.y * p.y * 9.0));
        g *= 0.85 + 0.15 * sin(vUv.x * 7.0 + vUv.y * 5.0);
        // 加算で重ねる量は a に比例させる（二乗にしない）ので、明るさを細かく決められる
        gl_FragColor = vec4(vec3(0.24, 0.44, 0.58), g * uAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])
  const materials = useMemo(() => Array.from({ length: WHALE_SLOTS }, () => new THREE.ShaderMaterial(shaderArgs)), [shaderArgs])
  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials])

  useFrame((frame) => {
    const now = frame.clock.elapsedTime
    const view = viewport.getCurrentViewport(camera, new THREE.Vector3(0, 0, -6))
    while (queue.current.length > 0) {
      const event = queue.current.shift()
      if (!event || event.type !== 'whale') continue
      const slot = slots[next.current]
      next.current = (next.current + 1) % WHALE_SLOTS
      slot.start = now
      // 後ろで鳴いた声は、前で鳴いた声より弱く見せる
      slot.level = event.level * (0.45 + 0.55 * event.front)
      slot.x = event.x * view.width * 0.4
    }
    slots.forEach((slot, i) => {
      const mesh = meshes.current[i]
      if (!mesh) return
      const t = now - slot.start
      // 声と同じ形：1.4 秒かけて明るみ、4.5 秒ほどで消える
      const env = THREE.MathUtils.smoothstep(t, 0, 1.4) * (1 - THREE.MathUtils.smoothstep(t, 2.0, 4.8))
      materials[i].uniforms.uAlpha.value = env * slot.level * 0.5 * lightLevel
      mesh.visible = env * lightLevel > 0.001
      // 窓（球）の後ろに隠れないよう、画面の下のほうに出す
      mesh.position.set(slot.x, -view.height * 0.43, -6)
      // 明るみは、鳴いているあいだにゆっくり広がる
      mesh.scale.setScalar(1 + THREE.MathUtils.clamp(t / 4.8, 0, 1) * 0.15)
    })
  })

  return (
    <>
      {materials.map((material, i) => (
        <mesh key={i} ref={(m) => { meshes.current[i] = m }} material={material} visible={false} renderOrder={1}>
          <planeGeometry args={[13, 6]} />
        </mesh>
      ))}
    </>
  )
}

// --- 和音の色 ---
// 主和音は落ち着いた碧。ほかの和音へ移ると、緑がかった碧や、青、藍へゆっくり寄る。
// どの色も明るさはそろえてあるので、画面が明るくなったり暗くなったりはせず、色味だけが移る
const CHORD_TINTS: [number, number, number][] = [
  [0.06, 0.40, 0.42], // 主和音（I）：碧
  [0.20, 0.26, 0.52], // II：青紫
  [0.04, 0.38, 0.52], // III：水色
  [0.05, 0.44, 0.36], // IV：緑がかった碧
  [0.10, 0.30, 0.62], // V：青
  [0.22, 0.24, 0.56], // VI：藍
  [0.06, 0.32, 0.62], // VII：深い青
]

/** 正直な光の明るさ 0..1（lib/scene/light.ts）。暗いところでは、光を受けて見えるものも見えなくなる */
export function ChordTint({ progress, lightLevel = 1 }: { progress: number, lightLevel?: number }) {
  const queue = useSeaEventQueue('chord')
  const meshRef = useRef<THREE.Mesh>(null)
  const target = useRef({ color: new THREE.Color(...CHORD_TINTS[0]), on: 0 })

  const shaderArgs = useMemo(() => ({
    uniforms: { uColor: { value: new THREE.Color(...CHORD_TINTS[0]) }, uAlpha: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        // 水の色は、下（深いほう）ほど濃く感じる
        float g = 0.35 + 0.65 * smoothstep(0.85, 0.05, vUv.y);
        // 加算で重ねる量は a に比例させる（二乗にすると、ほとんど色が乗らない）
        gl_FragColor = vec4(uColor, g * uAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])

  useFrame((_, delta) => {
    while (queue.current.length > 0) {
      const event = queue.current.shift()
      if (!event || event.type !== 'chord') continue
      if (event.degree < 0) { target.current.on = 0; continue }
      target.current.on = 1
      target.current.color.setRGB(...CHORD_TINTS[event.degree % CHORD_TINTS.length])
    }
    const mesh = meshRef.current
    if (!mesh) return
    const mat = mesh.material as THREE.ShaderMaterial
    // 和音が溶け合うのと同じくらい、ゆっくり色を移す
    const k = Math.min(1, delta / 8)
    ;(mat.uniforms.uColor.value as THREE.Color).lerp(target.current.color, k)
    const depth = THREE.MathUtils.clamp(progress, 0, 1)
    const goal = target.current.on * 0.14 * (1 - depth * 0.35) * lightLevel
    mat.uniforms.uAlpha.value = THREE.MathUtils.lerp(mat.uniforms.uAlpha.value, goal, Math.min(1, delta / 4))
    mesh.visible = mat.uniforms.uAlpha.value > 0.002
  })

  return (
    <mesh ref={meshRef} position={[0, 0, -9]} renderOrder={-2} visible={false}>
      <planeGeometry args={[40, 24]} />
      <shaderMaterial args={[shaderArgs]} />
    </mesh>
  )
}
