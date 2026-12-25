'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { flashColour } from '@/lib/scene/light'
import { lightsPerSecond } from '@/lib/scene/seaLights'
import type { GazeRef } from '@/lib/scene/gaze'

// 生き物の光（lib/scene/seaLights.ts）。真下を見て沈みながら、まわりで光ったものが、外へ流れて通り過ぎる。
// - 点：当たった瞬間に光って、すぐ弱まる
// - にじむ光：光る液を水に放ったもの。もやのように広がりながら、数秒で消える（Widder ほか 1989 で、いちばん多かった形）
// - 色：いちばん強い波長が 460〜494 nm の青（同じ論文の測定）
// - 光り始める距離（本当は体のすぐ近くで光る。沈む先の 2〜8 m で光らせて、目に入るようにする）、大きさ、明るさ、
//   明るいものと暗いものの割合は、作り手が決めた値
const MAX = 40
const LIFE = 5
const PEAKS = [464, 470, 476, 483]

export function SeaLights({ gaze, depthM, sinkSpeed, lamp, chlorophyll }: {
  gaze: GazeRef
  depthM: number | null
  sinkSpeed: number
  /** 灯りの明るさ 0..1。ついているあいだは、生き物の光は見えない */
  lamp: number
  chlorophyll?: number
}) {
  const ref = useRef<THREE.Mesh>(null)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)

  const geometry = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    const dyn = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('aAt', dyn(4))     // 場所（目から見た x, y, 距離）と、光り始めてからの秒
    g.setAttribute('aKind', dyn(4))   // にじむ光か（0/1）、大きさ（m）、明るさ、模様の種
    g.setAttribute('aColour', dyn(3))
    g.instanceCount = 0
    return g
  }, [])

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uShown: { value: 0 }, uSpeed: { value: 0 }, uTurn: { value: 0 } },
    vertexShader: `
      attribute vec4 aAt;
      attribute vec4 aKind;
      attribute vec3 aColour;
      uniform float uSpeed;
      uniform float uTurn;
      varying vec2 vXy;
      varying float vAge;
      varying vec4 vKind;
      varying vec3 vColour;
      varying float vNear;
      void main() {
        vXy = position.xy * 2.2;
        vAge = aAt.w;
        vKind = aKind;
        vColour = aColour;
        float size = aKind.y;
        vec3 at = vec3(aAt.xy, -aAt.z);
        // 浮上で見上げていくときは、光っている場所に残して、目の向きだけを回す
        float c = cos(uTurn), s = sin(uTurn);
        at = vec3(at.x, c * at.y - s * at.z, s * at.y + c * at.z);
        // 近くを速く通り過ぎるものは、流れる向きに少しのびる
        vec2 out2 = aAt.xy / max(length(aAt.xy), 1e-3);
        vec2 p = position.xy * 2.2;
        float along = dot(p, out2);
        float stretch = 1.0 + 0.22 * uSpeed * length(aAt.xy) / max(aAt.z, 0.3);
        p += out2 * along * (stretch - 1.0);
        at.xy += p * size;
        vNear = smoothstep(0.7, 2.0, aAt.z);
        gl_Position = projectionMatrix * vec4(at, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uShown;
      varying vec2 vXy;
      varying float vAge;
      varying vec4 vKind;
      varying vec3 vColour;
      varying float vNear;
      float rand(float n) { return fract(sin(n * 91.3458 + vKind.w * 317.0) * 47453.5453); }
      void main() {
        float r2 = dot(vXy, vXy);
        float light = 0.0;
        if (vKind.x < 0.5) {
          // 点：小さな芯と、水でぼやけた淡い広がり。すぐ光って、すぐ弱まる
          float flash = smoothstep(0.0, 0.05, vAge) * exp(-vAge / (0.22 + 0.55 * vKind.w));
          light = (exp(-r2 * 40.0) + 0.07 * exp(-r2 * 7.0) + 0.012 * exp(-r2 * 1.8)) * flash;
        } else {
          // にじむ光：逃げた跡に沿って順に光る細かな粒と、そのまわりの淡いにじみ。粒は散らばりながら、ばらばらに消える
          float turn = vKind.w * 6.2832;
          vec2 go = vec2(cos(turn), sin(turn)), side = vec2(-go.y, go.x);
          float curve = (rand(1.0) - 0.5) * 0.9;
          for (int k = 0; k < 16; k++) {
            float i = float(k), t = i / 15.0;
            float age = vAge - t * 0.45;
            if (age <= 0.0) break;
            vec2 at = go * (t - 0.45) * 0.95 + side * curve * (t * t - 0.3);
            float way = rand(i + 7.0) * 6.2832;
            at += vec2(cos(way), sin(way)) * (0.05 + 0.10 * rand(i + 29.0) + 0.52 * rand(i + 23.0) * (1.0 - exp(-age / 0.9)));
            vec2 d = vXy - at;
            float q = dot(d, d);
            float fall = exp(-age / (0.35 + 1.3 * rand(i + 41.0)));
            float rise = smoothstep(0.0, 0.05, age);
            float strong = 0.25 + 0.75 * rand(i + 59.0) * rand(i + 60.0);
            float tight = mix(260.0, 1100.0, rand(i + 71.0));
            light += (strong * exp(-q * tight) * 0.85 + 0.022 * exp(-q * 38.0) + 0.0045 * exp(-q * 7.0)) * fall * rise;
          }
        }
        float edge = 1.0 - smoothstep(1.5, 2.1, sqrt(r2));
        light *= vKind.z * vNear * edge * uShown;
        if (light < 0.00002) discard;
        // いちばん明るい所だけ、少し白く見える
        vec3 colour = mix(vColour, vec3(0.72, 0.92, 1.0), smoothstep(0.35, 1.1, light) * 0.65) * light;
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        // 暗い所がまっすぐ 0 へ近づくように画面の値へ直す（消えぎわに、丸い縁を出さない）
        colour = min(colour, vec3(1.0));
        vec3 seen = mix(colour * 12.92, 1.055 * pow(max(colour, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), colour));
        gl_FragColor = vec4(max(seen + (grain - 0.5) / 255.0, 0.0), 1.0);
      }
    `,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
  }), [])

  useEffect(() => {
    const stage = new THREE.Scene()
    stage.add(new THREE.Mesh(geometry, material))
    void gl.compileAsync(stage, camera).catch(() => { /* 間に合わなければ、見えたときに準備する */ })
    return () => { geometry.dispose(); material.dispose() }
  }, [gl, camera, geometry, material])

  const colours = useMemo(() => PEAKS.map((nm) => flashColour(nm, 3, chlorophyll)), [chlorophyll])
  const live = useRef<{ x: number, y: number, z: number, age: number, cloud: number, size: number, power: number, seed: number, colour: [number, number, number] }[]>([])
  const wait = useRef(1)
  const shown = useRef(0)
  // 沈みながら見ている向き
  const down = useRef(0)

  useFrame(({ camera: eye, size }, rawDelta) => {
    const mesh = ref.current
    if (!mesh) return
    const delta = Math.min(rawDelta, 0.1)
    if (sinkSpeed > 0) down.current = gaze.current.pitch
    // 灯りが消えて、目が暗さに慣れるにつれて見えてくる
    const target = depthM == null ? 0 : Math.pow(Math.max(0, 1 - lamp), 2)
    shown.current += (target - shown.current) * Math.min(1, delta * (target > shown.current ? 0.5 : 1.5))
    mesh.visible = shown.current > 0.01
    if (!mesh.visible || depthM == null) { live.current = []; return }

    const list = live.current
    for (const s of list) { s.age += delta; s.z -= sinkSpeed * delta }
    live.current = list.filter((s) => s.age < LIFE && s.z > 0.6)

    wait.current -= lightsPerSecond(depthM, sinkSpeed) * delta
    while (wait.current <= 0 && live.current.length < MAX) {
      // 次に光るまでの間は、決まった間隔ではなく、ばらばら
      wait.current += -Math.log(1 - Math.random())
      // ほとんどは暗い光で、明るいものはまれ
      const bright = Math.random() < 0.22
      const cloud = Math.random() < (bright ? 0.75 : 0.5) ? 1 : 0
      const z = 2.2 + 5.5 * Math.random()
      const tan = Math.tan(((eye as THREE.PerspectiveCamera).fov * Math.PI) / 360)
      const r = 0.12 + 0.62 * Math.sqrt(Math.random())
      const a = Math.random() * Math.PI * 2
      live.current.push({
        x: Math.cos(a) * r * z * tan * Math.max(0.55, Math.min(1.4, size.width / size.height)), y: Math.sin(a) * r * z * tan, z, age: 0, cloud,
        size: cloud ? (bright ? 0.10 + 0.08 * Math.random() : 0.05 + 0.04 * Math.random()) : bright ? 0.05 : 0.026,
        power: (cloud ? 2.0 : 1.2) * (bright ? 0.9 + 0.6 * Math.random() : 0.12 + 0.24 * Math.random()),
        seed: Math.random(), colour: colours[Math.floor(Math.random() * colours.length)],
      })
    }
    const at = geometry.getAttribute('aAt') as THREE.InstancedBufferAttribute
    const kind = geometry.getAttribute('aKind') as THREE.InstancedBufferAttribute
    const tint = geometry.getAttribute('aColour') as THREE.InstancedBufferAttribute
    live.current.forEach((s, i) => { at.setXYZW(i, s.x, s.y, s.z, s.age); kind.setXYZW(i, s.cloud, s.size, s.power, s.seed); tint.setXYZ(i, ...s.colour) })
    at.needsUpdate = kind.needsUpdate = tint.needsUpdate = true
    geometry.instanceCount = live.current.length
    material.uniforms.uShown.value = shown.current
    material.uniforms.uSpeed.value = sinkSpeed
    material.uniforms.uTurn.value = gaze.current.pitch - down.current
  })

  return <mesh ref={ref} geometry={geometry} material={material} visible={false} frustumCulled={false} renderOrder={2} />
}
