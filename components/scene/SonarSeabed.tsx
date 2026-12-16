'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { FINE_KM, FINE_SIZE } from '@/lib/scene/offshoreData'
import { lastPingAt, SOUND_SPEED, type SonarState } from '@/lib/scene/sonar'

// 海の名前から、ファイルの名前（public/seabed/fine/<slug>.bin）を作る
export function seabedSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// ソナーで知る海底（docs/rules-draft.md「海底（音で知る）」）。
// 深い海の底は光では見えない。音を出すたびに、音が届いて跳ね返ってきた所だけ、
// その海の本当の海底（GEBCO、潜る点のまわり 24 km 四方、500 m ごと）の等深線が浮かび、また消える。
// - 大きさは本当の比率（1 = 1 km）。自分は潜る点の真上の、いまの水深にいる。奥が北、右が東
// - 各点が浮かぶのは、その点までの本当の距離を音が行って帰る時間のあと（1 秒に 1,500 m）
// - 遠い所ほど、斜めに当たる所ほど、こだまは弱い
// - こだまが返ってくる方を見下ろす向きで見る（ほかのものとは、場所の関係がないので）。
//   高い所では、音が届く範囲（およそ 6 km 先）の海底へ向けて下を向き、底に近づくほど前を向く。
//   海底に着いたら、目の高さ 2 m から、まわりの起伏を見る

const LOOK_REACH_KM = 6
const MAX_LOOK_DOWN = (35 * Math.PI) / 180
const EYE_M = 2
const CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置
const CONTOUR_M = 20 // 等深線の間隔（潜る点のまわり 7.5 km の起伏は、真ん中の値で約 300 m、少ない所で約 70 m）
const FADE_S = 2.2 // 浮かんだ線が消えていく速さ

const PATCH_BYTES = FINE_SIZE * FINE_SIZE * 2
// 1 つの海のファイルを丸ごと受け取ったときは、とっておく（Range が効かないとき）
const wholeFiles = new Map<string, ArrayBuffer>()

async function loadPatch(seaName: string, index: number): Promise<Uint16Array | null> {
  const slug = seabedSlug(seaName)
  const start = index * PATCH_BYTES
  let buffer = wholeFiles.get(slug)
  if (!buffer) {
    const res = await fetch(`/seabed/fine/${slug}.bin`, { headers: { Range: `bytes=${start}-${start + PATCH_BYTES - 1}` } })
    if (!res.ok) return null
    const body = await res.arrayBuffer()
    if (res.status === 206) return body.byteLength === PATCH_BYTES ? readPatch(body, 0) : null
    wholeFiles.set(slug, body)
    buffer = body
  }
  return buffer.byteLength >= start + PATCH_BYTES ? readPatch(buffer, start) : null
}

function readPatch(buffer: ArrayBuffer, offset: number) {
  const view = new DataView(buffer, offset, PATCH_BYTES)
  const out = new Uint16Array(FINE_SIZE * FINE_SIZE)
  for (let i = 0; i < out.length; i++) out[i] = view.getUint16(i * 2, true)
  return out
}

function buildGeometry(depth: Uint16Array) {
  const n = FINE_SIZE
  const step = FINE_KM / (n - 1) // km
  const half = FINE_KM / 2
  const positions = new Float32Array(n * n * 3)
  const depths = new Float32Array(n * n)
  const present = new Float32Array(n * n)
  const normals = new Float32Array(n * n * 3)
  const at = (r: number, c: number) => depth[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))]
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c
      positions[i * 3] = -half + c * step
      positions[i * 3 + 2] = -half + r * step // 行は北から。北が奥（-z）
      depths[i] = depth[i]
      present[i] = depth[i] > 0 ? 1 : 0
      // 本当の比率の傾き（m / m）から、面の向きを出す
      const dx = (at(r, c + 1) - at(r, c - 1)) / (2 * step * 1000)
      const dz = (at(r + 1, c) - at(r - 1, c)) / (2 * step * 1000)
      // 高さは -水深 なので、向きは (dx, 1, dz) を正規化したもの
      const len = Math.hypot(dx, 1, dz)
      normals[i * 3] = dx / len
      normals[i * 3 + 1] = 1 / len
      normals[i * 3 + 2] = dz / len
    }
  }
  const index: number[] = []
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const a = r * n + c, b = a + 1, d = a + n, e = d + 1
      index.push(a, d, b, b, d, e)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  g.setAttribute('depthM', new THREE.BufferAttribute(depths, 1))
  g.setAttribute('present', new THREE.BufferAttribute(present, 1))
  g.setIndex(index)
  g.computeBoundingSphere()
  return g
}

const vertexShader = `
  attribute float depthM;
  attribute float present;
  uniform float uDiver;
  varying float vDepth;
  varying float vPresent;
  varying float vSlant;
  varying float vFacing;
  varying float vRadius;
  void main() {
    vec3 p = position;
    // 自分（いまの水深）から見た、その点の高さ（km）
    p.y = -(depthM - uDiver) / 1000.0;
    vec3 toMe = -p;
    vSlant = length(toMe) * 1000.0;
    vFacing = abs(dot(normalize(normal), normalize(toMe)));
    vDepth = depthM;
    vPresent = present;
    vRadius = length(position.xz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

const fragmentShader = `
  uniform float uSince;
  uniform float uSincePrev;
  uniform float uSpeed;
  uniform float uContour;
  uniform float uFade;
  uniform float uHalf;
  varying float vDepth;
  varying float vPresent;
  varying float vSlant;
  varying float vFacing;
  varying float vRadius;
  // その点に、音が行って帰ってきてからの明るさ
  float echo(float since, float arrive) {
    float t = since - arrive;
    return t < 0.0 ? 0.0 : smoothstep(0.0, 0.08, t) * exp(-t / uFade);
  }
  void main() {
    float arrive = 2.0 * vSlant / uSpeed;
    float t = uSince - arrive;
    float env = echo(uSince, arrive) + echo(uSincePrev, arrive);
    if (env < 0.002 || vPresent < 0.5) discard;
    float d = vDepth / uContour;
    float line = 1.0 - smoothstep(0.0, fwidth(d) * 1.6, abs(fract(d + 0.5) - 0.5));
    // 音が届いた瞬間の、うすい輪（こだまの前の端）
    float front = t >= 0.0 ? exp(-t * 6.0) : 0.0;
    // 遠いほど、斜めに当たるほど、こだまは弱い
    float strength = (0.35 + 0.65 * vFacing) / (1.0 + vSlant / 4000.0);
    // データの端は見せない
    float edge = 1.0 - smoothstep(uHalf * 0.8, uHalf, vRadius);
    // 線のほかに、こだまの強さそのもの（本物のソナーの絵と同じ）を、うすく面で見せる
    float a = (line * 1.6 + front * 0.45 + vFacing * 0.14) * env * strength * edge;
    // 音で知った形なので、光の色（青）は付けない。白に近い灰色
    gl_FragColor = vec4(vec3(0.82, 0.82, 0.80), a);
  }
`

export function SonarSeabed({ seaName, pointIndex, sonar }: {
  seaName: string, pointIndex: number, sonar: SonarState
}) {
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)
  const sonarRef = useRef(sonar)
  sonarRef.current = sonar
  const groupRef = useRef<THREE.Group>(null)

  useEffect(() => {
    let cancelled = false
    setGeometry(null)
    loadPatch(seaName, pointIndex)
      .then((patch) => { if (!cancelled && patch) setGeometry(buildGeometry(patch)) })
      // 海底が読めなくても、潜航と音はそのまま続ける
      .catch(() => {})
    return () => { cancelled = true }
  }, [seaName, pointIndex])

  useEffect(() => () => geometry?.dispose(), [geometry])

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      uDiver: { value: 0 },
      uSince: { value: 1e6 },
      uSincePrev: { value: 1e6 },
      uSpeed: { value: SOUND_SPEED },
      uContour: { value: CONTOUR_M },
      uFade: { value: FADE_S },
      uHalf: { value: FINE_KM / 2 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), [])
  useEffect(() => () => material.dispose(), [material])

  useFrame(() => {
    const s = sonarRef.current
    const now = Date.now()
    const last = lastPingAt(now, s.epochMs, s.intervalMs)
    const diver = Math.min(s.depthM, s.seabedM - EYE_M)
    material.uniforms.uDiver.value = diver
    if (groupRef.current) {
      const heightKm = Math.max(0, s.seabedM - diver) / 1000
      groupRef.current.rotation.x = Math.min(MAX_LOOK_DOWN, Math.atan2(heightKm, LOOK_REACH_KM))
    }
    material.uniforms.uSince.value = (now - last) / 1000
    material.uniforms.uSincePrev.value = (now - last + s.intervalMs) / 1000
  })

  if (!geometry) return null
  return (
    <group ref={groupRef} position={[0, 0, CAMERA_Z]}>
      <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-1} />
    </group>
  )
}
