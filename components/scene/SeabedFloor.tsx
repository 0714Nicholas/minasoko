'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LAMP_BEAM_DEG, LAMP_CANDELA, LAMP_TABLE_SIZE, LAMP_TABLE_STEP_M, lampTable, type UnderwaterLight } from '@/lib/scene/light'
import { colourVision, eyeLevel } from '@/lib/scene/sky'
import type { GazeRef } from '@/lib/scene/gaze'

// 灯りに照らされた海底（docs/rules-draft.md「自分の灯り」）。
// - 場所：自分の下、海底までの残りの距離のところ。着いたあとは、目の下 2 m
// - 傾き：その点の海底の傾き（GEBCO、まわり ±500 m の水深の差。lib/scene/offshoreData.ts）
// - 明るさ：自分の灯り（距離の 2 乗・当たる角度・幅 60°・水の往復で弱まり、遠いほど青い）と、上から届くまわりの光。
//   目は、灯りがいちばん強く当たっている所の明るさに慣れているとして、そこからの比で見せる（空と同じ決まり、lib/scene/sky.ts eyeDisplay）。
//   遠い所は、水そのものの色（水の中の背景）に溶ける
// - 模様は描かない（500 m ごとのデータでは、目の前の泥や石は分からない）。色も分からないので灰色。
//   どれだけ光を返すか（反射率）は、作り手が決めた値
export const SEABED_ALBEDO = 0.15
const EYE_M = 2
const CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置
const SIZE_M = 240
// 海底がこれより遠いときは描かない（灯りの光が往復で届かなくなる距離）
const SHOW_WITHIN_M = 80

export function SeabedFloor({ gaze, depthM, seabedM, sinkSpeed = 0, riseSpeed = 0, slope, viewAzimuth, light, chlorophyll }: {
  gaze: GazeRef
  depthM: number | null
  seabedM: number | null
  sinkSpeed?: number
  /** 浮上しているときの見かけの速さ（m/秒）。海底は、この速さで遠ざかる */
  riseSpeed?: number
  /** その点の海底の傾き [東へ, 北へ]（その向きへ 1 m 進むと何 m 深くなるか） */
  slope: [number, number]
  /** 見ている向き（度、北が 0）。画面の奥がこの向き、右が +90° */
  viewAzimuth: number
  light: UnderwaterLight | null | undefined
  chlorophyll?: number
}) {
  const meshRef = useRef<THREE.Mesh>(null)
  const scene = useThree((s) => s.scene)
  const shownDepth = useRef<number | null>(null)
  const floorLux = useRef(0)
  // 浮上では、離れながら数秒で水の色に溶ける（1：見えている、0：消えた）
  const fade = useRef(1)
  const table = useMemo(() => lampTable(chlorophyll), [chlorophyll])

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      uDrop: { value: 0 },
      uGrad: { value: new THREE.Vector2() },
      uLampCandela: { value: LAMP_CANDELA },
      uLampTable: { value: Array.from({ length: LAMP_TABLE_SIZE }, () => new THREE.Vector4(1, 1, 1, 1)) },
      uAmbientLux: { value: 0 },
      uAmbientColor: { value: new THREE.Color(1, 1, 1) },
      uAdapt: { value: 1 },
      uGain: { value: 0 },
      uColour: { value: 1 },
      uWater: { value: new THREE.Color(0, 0, 0) },
      uFade: { value: 1 },
    },
    vertexShader: `
      uniform float uDrop;
      uniform vec2 uGrad;
      varying vec3 vView;
      varying vec3 vNormal;
      varying vec3 vUp;
      void main() {
        // 平らな板（自分を真ん中に、水平に敷く）を、海底の傾きどおりに傾ける（自分の真下が uDrop だけ下）
        vec3 p = vec3(position.x, 0.0, ${CAMERA_Z.toFixed(1)} + position.y);
        p.y = -uDrop - uGrad.x * p.x - uGrad.y * (p.z - ${CAMERA_Z.toFixed(1)});
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vView = mv.xyz;
        vNormal = normalize(normalMatrix * normalize(vec3(uGrad.x, 1.0, uGrad.y)));
        vUp = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uLampCandela;
      uniform vec4 uLampTable[${LAMP_TABLE_SIZE}];
      uniform float uAmbientLux;
      uniform vec3 uAmbientColor;
      uniform float uAdapt;
      uniform float uGain;
      uniform float uColour;
      uniform vec3 uWater;
      uniform float uFade;
      varying vec3 vView;
      varying vec3 vNormal;
      varying vec3 vUp;

      vec4 lookup(float d) {
        float f = clamp(d / ${LAMP_TABLE_STEP_M}.0, 0.0, ${LAMP_TABLE_SIZE - 1}.0 - 0.001);
        int i0 = int(floor(f));
        vec4 a = uLampTable[0];
        vec4 b = uLampTable[1];
        for (int k = 0; k < ${LAMP_TABLE_SIZE - 1}; k++) { if (k == i0) { a = uLampTable[k]; b = uLampTable[k + 1]; } }
        return mix(a, b, fract(f));
      }

      void main() {
        float d = length(vView);
        vec3 toEye = -vView / max(d, 1e-4);
        vec3 n = normalize(vNormal);
        // 自分の灯り：目の所から、見ている向き（画面の奥）を照らす
        float cosA = -vView.z / max(d, 1e-4);
        float beam = smoothstep(${Math.cos(((LAMP_BEAM_DEG / 2 + 5) * Math.PI) / 180).toFixed(4)}, ${Math.cos(((LAMP_BEAM_DEG / 2 - 5) * Math.PI) / 180).toFixed(4)}, cosA);
        float incidence = max(dot(n, toEye), 0.0);
        vec4 there = lookup(d);          // 灯りの光が、ここまで行って戻るまで（往復）
        vec4 back = lookup(d * 0.5);     // まわりの光が、ここから目まで（片道）
        float lampLux = uLampCandela * incidence / max(d * d, 0.25) * there.w * beam;
        float ambientLux = uAmbientLux * max(dot(n, normalize(vUp)), 0.0) * back.w;
        float total = lampLux + ambientLux;
        // 跳ね返る光（cd/m²）を、慣れた目からの比で見せる
        float lum = ${SEABED_ALBEDO} * total / 3.14159;
        vec3 tint = (there.rgb * lampLux + uAmbientColor * ambientLux) / max(total, 1e-30);
        tint = mix(vec3(dot(tint, vec3(0.3, 0.59, 0.11))), tint, uColour);
        vec3 lit = tint * uGain * pow(max(lum, 0.0) / uAdapt, 0.6);
        // 遠い所は、水そのものの色に溶ける（uWater は、水の中の背景と同じ線形の色）
        vec3 linear = mix(uWater, lit + uWater * (1.0 - back.w), uFade);
        gl_FragColor = vec4(pow(min(linear, vec3(1.0)), vec3(1.0 / 2.2)), 1.0);
      }
    `,
    side: THREE.DoubleSide,
  }), [])
  useEffect(() => () => material.dispose(), [material])

  useEffect(() => {
    ;(material.uniforms.uLampTable.value as THREE.Vector4[]).forEach((v, i) => v.set(table[i * 4], table[i * 4 + 1], table[i * 4 + 2], table[i * 4 + 3]))
  }, [material, table])

  // 板の傾き：画面の右（x）と奥（-z）へ 1 m 進むと、何 m 深くなるか
  const grad = useMemo(() => {
    const a = (viewAzimuth * Math.PI) / 180
    const [east, north] = slope
    return new THREE.Vector2(east * Math.cos(a) - north * Math.sin(a), -(east * Math.sin(a) + north * Math.cos(a)))
  }, [slope, viewAzimuth])

  useFrame((_, delta) => {
    const mesh = meshRef.current
    if (!mesh) return
    if (depthM == null || seabedM == null) { shownDepth.current = null; fade.current = 1; mesh.visible = false; return }
    // 水深は 1 秒ごとにしか届かないので、そのあいだは沈む速さで進め、少しずつ合わせる（雪と同じ）
    if (shownDepth.current == null) shownDepth.current = depthM
    if (riseSpeed > 0) {
      shownDepth.current -= riseSpeed * Math.min(delta, 0.5)
      fade.current = Math.max(0, fade.current - delta / 3.5)
    } else {
      shownDepth.current += sinkSpeed * Math.min(delta, 0.5)
      shownDepth.current += (depthM - shownDepth.current) * Math.min(1, delta * 0.5)
    }
    const drop = Math.max(EYE_M, seabedM - shownDepth.current)
    mesh.visible = drop < SHOW_WITHIN_M && fade.current > 0
    if (!mesh.visible) return

    const u = material.uniforms
    u.uDrop.value = drop
    u.uFade.value = fade.current
    ;(u.uGrad.value as THREE.Vector2).copy(grad)
    // 浮上では、まわりの光は水面のものに近づくが、離れていく海底に届く光は変わらない
    if (riseSpeed === 0) floorLux.current = light?.lux ?? 0
    const ambientLux = floorLux.current
    u.uAmbientLux.value = ambientLux
    if (light) (u.uAmbientColor.value as THREE.Color).setRGB(...light.color)
    // 目が慣れる明るさ：灯りの真ん中が海底に当たる所と、まわりの光に照らされた海底の、明るいほう
    const pitch = gaze.current.pitch
    const reach = Math.min(60, drop / Math.max(0.05, Math.sin(Math.max(0.01, pitch))))
    const k = Math.min(LAMP_TABLE_SIZE - 1, reach / LAMP_TABLE_STEP_M)
    const t = table[Math.floor(k) * 4 + 3]
    const centreLux = (LAMP_CANDELA * Math.sin(Math.max(0.01, pitch)) / (reach * reach)) * t
    const adapt = Math.max((SEABED_ALBEDO * Math.max(centreLux, ambientLux)) / Math.PI, 1e-9)
    u.uAdapt.value = adapt
    u.uGain.value = Math.pow(eyeLevel(adapt), 2.8) * 0.75
    u.uColour.value = colourVision(adapt)
    if (scene.background instanceof THREE.Color) (u.uWater.value as THREE.Color).copy(scene.background)
  })

  return (
    <mesh ref={meshRef} material={material} visible={false} frustumCulled={false} renderOrder={-1}>
      <planeGeometry args={[SIZE_M, SIZE_M, 1, 1]} />
    </mesh>
  )
}
