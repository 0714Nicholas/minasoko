'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { OFFSHORE, SEABED_SIZE, type OffshoreSea } from '@/lib/scene/offshoreData'

// その海の、ほんとうの海底の形（GEBCO 2026 Grid）。
// 潜っている点（沖の公海）を真ん中に、およそ 220 km 四方を、奥が北・右が東になるように敷く。
// 潜航の後半に、霧の奥から少しずつ浮かび上がってくる。触って動かすものは何もない。
// GEBCO の水深は航海には使えない。ここでは景色として使うだけ

const SIZE = SEABED_SIZE // public/seabed/<slug>.bin の一辺（scripts/make-offshore.py と同じ）
const MESH = 128 // 描く格子の一辺。スマホでも重くならないように
const WINDOW_KM = 220 // 敷く海底の一辺
const WIDTH = 18 // 海底の一辺（シーンの単位）
const CENTER_Z = -6
const TOP_Y = -1.7 // 水深 0 m（陸と海面の高さ）を置く高さ
const DROP = 2.3 // 水深 7000 m ぶんの下がり方
const RISE = 2.6 // 見えていないときに、どれだけ下に沈めておくか

export function seabedSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// 水深（m、負の数）を高さにする。深さの平方根にして、浅い海の起伏も見えるようにする
function heightOf(depth: number) {
  return TOP_Y - (Math.sqrt(Math.max(0, -depth)) / Math.sqrt(7000)) * DROP
}

function buildGeometry(meters: Uint16Array, sea: OffshoreSea, point: { lat: number; lon: number }) {
  const n = MESH + 1
  const positions = new Float32Array(n * n * 3)
  const depths = new Float32Array(n * n)
  const present = new Float32Array(n * n)
  const uvs = new Float32Array(n * n * 2)
  const { north, south, west, east } = sea.box
  const spanLat = WINDOW_KM / 111
  const spanLon = WINDOW_KM / (111 * Math.max(0.15, Math.cos((point.lat * Math.PI) / 180)))
  const sample = (fx: number, fy: number) => {
    // データの上で、なめらかに読み取る（双一次補間）
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const x1 = Math.min(SIZE - 1, x0 + 1), y1 = Math.min(SIZE - 1, y0 + 1)
    const tx = fx - x0, ty = fy - y0
    const m = (meters[y0 * SIZE + x0] * (1 - tx) + meters[y0 * SIZE + x1] * tx) * (1 - ty)
      + (meters[y1 * SIZE + x0] * (1 - tx) + meters[y1 * SIZE + x1] * tx) * ty
    return -m
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / MESH, v = j / MESH // v = 0 が北（奥）
      const lat = point.lat + (0.5 - v) * spanLat
      const dLon = ((point.lon + (u - 0.5) * spanLon - west) % 360 + 540) % 360 - 180
      // データの範囲の中の位置（0..1）。範囲の外は、端の値を使って見えなくする
      const x = dLon / (east - west)
      const y = (north - lat) / (north - south)
      const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1
      const depth = sample(Math.min(1, Math.max(0, x)) * (SIZE - 1), Math.min(1, Math.max(0, y)) * (SIZE - 1))
      const k = j * n + i
      positions[k * 3] = (u - 0.5) * WIDTH
      positions[k * 3 + 1] = heightOf(depth)
      positions[k * 3 + 2] = CENTER_Z + (v - 0.5) * WIDTH
      depths[k] = depth
      present[k] = inside ? 1 : 0
      uvs[k * 2] = u
      uvs[k * 2 + 1] = v
    }
  }
  const index: number[] = []
  for (let j = 0; j < MESH; j++) {
    for (let i = 0; i < MESH; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1
      index.push(a, c, b, b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('depth', new THREE.BufferAttribute(depths, 1))
  geometry.setAttribute('present', new THREE.BufferAttribute(present, 1))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

const vertexShader = `
  attribute float depth;
  attribute float present;
  uniform float uOffset;
  varying vec3 vNormal;
  varying float vPresent;
  varying float vDepth;
  varying float vDist;
  varying vec2 vUv;
  void main() {
    vec3 p = position;
    p.y += uOffset;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNormal = normal;
    vDepth = depth;
    vPresent = present;
    vDist = -mv.z;
    vUv = uv;
    gl_Position = projectionMatrix * mv;
  }
`

const fragmentShader = `
  uniform float uReveal;
  uniform float uLight;
  varying vec3 vNormal;
  varying float vPresent;
  varying float vDepth;
  varying float vDist;
  varying vec2 vUv;
  void main() {
    // 光は頭上の海面から。斜面ほど暗い
    float lit = clamp(dot(normalize(vNormal), normalize(vec3(0.15, 1.0, 0.35))), 0.0, 1.0);
    lit = pow(lit, 2.2);
    // 深いところほど、光が届かず暗い
    float shallow = clamp(1.0 + vDepth / 6000.0, 0.0, 1.0);
    vec3 col = mix(vec3(0.016, 0.042, 0.064), vec3(0.150, 0.255, 0.310), lit * (0.45 + shallow * 0.55));
    // 500 m ごとの等深線を、ごくかすかに
    float d = -vDepth / 500.0;
    float line = 1.0 - smoothstep(0.0, fwidth(d) * 1.2, abs(fract(d + 0.5) - 0.5));
    col += vec3(0.12, 0.24, 0.28) * line * 0.30 * step(5.0, -vDepth);
    col *= uLight;
    // 霧の奥へ溶け、端は見せない
    float fog = smoothstep(5.0, 15.0, vDist);
    float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x)
      * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    // データのない所（切り出した範囲の外）は描かない
    float a = uReveal * (1.0 - fog) * edge * smoothstep(0.5, 1.0, vPresent);
    gl_FragColor = vec4(col, a);
  }
`

export function Seabed({ seaName, seaPoint, progress, outro, sunAltitude = 20 }: {
  seaName?: string | null, seaPoint?: { lat: number; lon: number } | null, progress: number, outro: number, sunAltitude?: number
}) {
  const [meters, setMeters] = useState<{ name: string, data: Uint16Array } | null>(null)
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)
  const reveal = useRef(0)
  const matRef = useRef<THREE.ShaderMaterial>(null)
  const meshRef = useRef<THREE.Mesh>(null)

  useEffect(() => {
    if (!seaName || !OFFSHORE[seaName]) return
    let cancelled = false
    fetch(`/seabed/${seabedSlug(seaName)}.bin`)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
      .then((buffer) => {
        if (cancelled || buffer.byteLength !== SIZE * SIZE * 2) return
        // 水深（m）の 16 ビット、リトルエンディアン
        const view = new DataView(buffer)
        const data = new Uint16Array(SIZE * SIZE)
        for (let i = 0; i < data.length; i++) data[i] = view.getUint16(i * 2, true)
        setMeters({ name: seaName, data })
      })
      // 海底が読めなくても、潜航はそのまま続ける
      .catch(() => {})
    return () => { cancelled = true }
  }, [seaName])

  // 潜る点が変わったら、その点を真ん中に敷き直す（前の海のデータでは敷かない）
  const pointLat = seaPoint?.lat, pointLon = seaPoint?.lon
  useEffect(() => {
    const sea = seaName ? OFFSHORE[seaName] : undefined
    if (!sea || !meters || meters.name !== seaName || pointLat == null || pointLon == null) {
      setGeometry(null)
      return
    }
    setGeometry(buildGeometry(meters.data, sea, { lat: pointLat, lon: pointLon }))
  }, [meters, seaName, pointLat, pointLon])

  useEffect(() => () => geometry?.dispose(), [geometry])

  const uniforms = useMemo(() => ({
    uReveal: { value: 0 },
    uOffset: { value: -RISE },
    uLight: { value: 1 },
  }), [])

  useFrame((_, delta) => {
    const mat = matRef.current
    if (!mat) return
    // 潜航の後半（深さ 0.55 から）に現れはじめ、底に近づくころに見えきる。浮上の直前には沈んでいく
    const target = THREE.MathUtils.smoothstep(progress, 0.55, 0.92) * (1 - outro)
    // 1 分ほどかけて、ゆっくり追いかける
    reveal.current = THREE.MathUtils.lerp(reveal.current, target, Math.min(1, delta * 0.08))
    const day = THREE.MathUtils.smoothstep(sunAltitude, -6, 10)
    mat.uniforms.uReveal.value = reveal.current
    mat.uniforms.uOffset.value = -RISE * (1 - reveal.current)
    mat.uniforms.uLight.value = 0.6 + day * 0.4
    // 見えていないあいだは描かない（スマホの負担を減らす）
    if (meshRef.current) meshRef.current.visible = reveal.current > 0.003
  })

  if (!geometry) return null
  return (
    <mesh ref={meshRef} geometry={geometry} renderOrder={-0.5} frustumCulled={false} visible={false}>
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        transparent
        depthWrite
      />
    </mesh>
  )
}
