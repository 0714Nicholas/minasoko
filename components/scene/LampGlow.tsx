'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LAMP_BEAM_GLSL, lampGlow, lampShare } from '@/lib/scene/light'

// 灯りの光が、水に散らされてうっすら見えるもの（docs/rules-draft.md「自分の灯り」）。
// - 形：灯りの向きの真ん中がいちばん明るく、外へ行くほど暗い（灯りの強さの形そのまま）。灯りは見ている向きを照らすので、いつも画面の真ん中
// - 色：水が光を散らす量と吸う量から計算する（lib/scene/light.ts lampGlow）
// - 画面でどれだけ明るく見せるかは、作り手が決めた値。計算どおりに目を慣らすと、画面がまぶしくなるため
const GLOW_LIGHT = 0.02
/** 海底では、照らされた海底が主役なので弱める */
const ON_SEABED = 0.5

export function LampGlow({ depthM, lightLux, chlorophyll, landing = 0, lamp = 1 }: {
  /** いまの水深（m）。潜っていないときは null */
  depthM: number | null
  /** まわりの光の量（lux）。分からないときは null */
  lightLux: number | null
  chlorophyll?: number
  /** 灯りの明るさ 0..1 */
  lamp?: number
  /** 着地の進み具合 0..1 */
  landing?: number
}) {
  const ref = useRef<THREE.Mesh>(null)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uAspect: { value: 1 }, uTanHalf: { value: 1 }, uGlow: { value: new THREE.Color(0, 0, 0) } },
    vertexShader: 'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform float uAspect;
      uniform float uTanHalf;
      uniform vec3 uGlow;
      varying vec2 vNdc;
      ${LAMP_BEAM_GLSL}
      void main() {
        vec3 v = normalize(vec3(vNdc.x * uAspect * uTanHalf, vNdc.y * uTanHalf, -1.0));
        vec3 colour = pow(uGlow * lampBeam(-v.z), vec3(1.0 / 2.2));
        // 暗いところのなだらかな明るさは、画面では縞に見えやすい。目に見えないほどの細かなむらを足して消す
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        gl_FragColor = vec4(max(colour + (grain - 0.5) / 255.0, 0.0), 1.0);
      }
    `,
    transparent: true, depthTest: false, depthWrite: false,
    // 下の景色が明るいほど、少しだけ足す（白く飛ばないように）
    blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
  }), [])
  useEffect(() => {
    // 描く準備は、入口の画面のうちに済ませておく
    const stage = new THREE.Scene()
    const plate = new THREE.PlaneGeometry(2, 2)
    stage.add(new THREE.Mesh(plate, material))
    void gl.compileAsync(stage, camera).catch(() => { /* 間に合わなければ、見えたときに準備する */ })
    return () => { plate.dispose(); material.dispose() }
  }, [gl, camera, material])

  const colour = useMemo(() => lampGlow(chlorophyll).color, [chlorophyll])
  const shown = useRef(0)
  useFrame(({ camera: eye, size }, delta) => {
    const mesh = ref.current
    if (!mesh) return
    const target = depthM == null || lightLux == null ? 0
      : lampShare(lightLux, depthM) * lamp * (1 + (ON_SEABED - 1) * landing * landing)
    // 水深は 1 秒ごとにしか届かないので、少しずつ合わせる
    shown.current += (target - shown.current) * Math.min(1, delta * 1.5)
    if (depthM == null) shown.current = 0
    mesh.visible = shown.current > 0.002
    if (!mesh.visible) return
    const k = GLOW_LIGHT * shown.current
    ;(material.uniforms.uGlow.value as THREE.Color).setRGB(colour[0] * k, colour[1] * k, colour[2] * k)
    material.uniforms.uAspect.value = size.width / Math.max(1, size.height)
    material.uniforms.uTanHalf.value = Math.tan(((eye as THREE.PerspectiveCamera).fov * Math.PI) / 360)
  })

  return (
    <mesh ref={ref} material={material} visible={false} frustumCulled={false} renderOrder={1}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  )
}
