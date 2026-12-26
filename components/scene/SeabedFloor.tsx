'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LAMP_BEAM_GLSL, LAMP_CANDELA, LAMP_TABLE_SIZE, LAMP_TABLE_STEP_M, lampShare, lampTable, type UnderwaterLight } from '@/lib/scene/light'
import { colourVision, eyeLevel } from '@/lib/scene/sky'
import type { GazeRef } from '@/lib/scene/gaze'
import type { OffscreenList } from '@/lib/scene/offscreen'
import { createRelief, createReliefBake, RELIEF_SLOPE, RELIEF_TILE_M } from '@/lib/scene/seabedRelief'

// 灯りに照らされた海底（docs/rules-draft.md「自分の灯り」）。
// - 場所：自分の下、海底までの残りの距離のところ。着いたあとは、目の下 2 m
// - 傾き：その点の海底の傾き（GEBCO、まわり ±500 m の水深の差。lib/scene/offshoreData.ts）
// - 明るさ：自分の灯り（距離の 2 乗・当たる角度・幅 60°・水の往復で弱まり、遠いほど青い）と、上から届くまわりの光。
//   目は、灯りがいちばん強く当たっている所の明るさに慣れているとして、そこからの比で見せる（空と同じ決まり、lib/scene/sky.ts eyeDisplay）。
//   遠い所は、水そのものの色（水の中の背景）に溶ける
// - 目の前の質感：500 m ごとのデータでは、足もとの泥や砂の形は分からない。深い海は泥の起伏と小さな穴、
//   浅い海は波が作る砂の筋を、作り手が描く（lib/scene/seabedRelief.ts）。同じ場所なら、いつ来ても同じ形
// - 色も分からないので灰色。どれだけ光を返すか（反射率）は、作り手が決めた値
export const SEABED_ALBEDO = 0.15
// 着いた瞬間に舞う泥：広がりきって消えるまでの長さ（秒）と、海底まであと何 m で舞い始めるか。作り手が決めた値
const SILT_SECONDS = 38
const SILT_FROM_M = 0.1
// 泥は重い計算なので、この画素数の小さな画像に描いて、画面へ引き伸ばす（ぼやけたものなので、見た目は変わらない）
const SILT_PIXELS = 200000
const EYE_M = 2
const CAMERA_Z = 4.5 // DeepSeaCanvas のカメラの位置
const SIZE_M = 240
// 海底がこれより遠いときは描かない（灯りの光が往復で届かなくなる距離）
const SHOW_WITHIN_M = 80
// 波が海底の砂に筋を作るのは、このくらいの深さまで（m）
const RIPPLE_FULL_M = 60
const RIPPLE_NONE_M = 160

// 舞う泥：足もとから外へ広がり、ゆっくり漂って薄れていく濁り。
// 目からの線に沿って濁りの濃さを足し、海底と同じ灯りで照らす
const siltShader = `
  precision highp float;
  uniform float uAspect;
  uniform float uTanHalf;
  uniform float uPitch;
  uniform float uSince;
  uniform float uDrop;
  uniform vec2 uGrad;
  uniform float uLampCandela;
  uniform vec4 uLampTable[${LAMP_TABLE_SIZE}];
  uniform float uAmbientLux;
  uniform vec3 uAmbientColor;
  uniform float uAdapt;
  uniform float uGain;
  uniform float uColour;
  uniform float uFade;
  varying vec2 vNdc;
  ${LAMP_BEAM_GLSL}
  float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1130, 0.1370)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), u.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), u.x), u.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), u.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), u.x), u.y), u.z);
  }

  void main() {
    vec3 v = normalize(vec3(vNdc.x * uAspect * uTanHalf, vNdc.y * uTanHalf, -1.0));
    float c = cos(uPitch), s = sin(uPitch);
    vec3 dir = vec3(v.x, v.y * c + v.z * s, -v.y * s + v.z * c);

    float reach = 1.6 + 7.5 * (1.0 - exp(-uSince / 7.0));       // 外へ広がった所（m）
    float tall = 0.25 + 1.15 * (1.0 - exp(-uSince / 6.0));      // 高さ（m）
    float thick = smoothstep(0.0, 1.2, uSince) * exp(-uSince / 9.5) * (1.0 - smoothstep(${(SILT_SECONDS * 0.7).toFixed(1)}, ${SILT_SECONDS.toFixed(1)}, uSince));

    // 目は、海底の uDrop 上。線が海底に当たる所まで
    float fall = -(dir.y + uGrad.x * dir.x + uGrad.y * dir.z);
    float end = min(fall > 0.001 ? uDrop / fall : 1e3, 12.0);
    float top = tall * 1.7;
    float begin = uDrop > top ? (fall > 0.001 ? (uDrop - top) / fall : 1e3) : 0.4;
    end = min(end, (reach + 1.8) / max(length(dir.xz), 0.05));   // 濁りの広がっている所まで
    if (end <= begin) discard;
    const int STEPS = 24;
    float stride = (end - begin) / float(STEPS);
    float at = begin + stride * hash(vec3(gl_FragCoord.xy, floor(mod(uSince * 60.0, 64.0))));
    float swell = pow(reach / 3.0, 0.55);   // 広がるにつれて、模様も大きくなる
    float cosA = -v.z;
    float beam = lampBeam(cosA);
    float left = 1.0;
    vec3 sum = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      vec3 p = dir * at;
      float h = p.y + uDrop + uGrad.x * p.x + uGrad.y * p.z;
      float r = length(p.xz);
      // 濁りの模様は、外へ広がりながら、上へもくもくと巻き上がる
      vec3 q = vec3(p.x / swell, h * 1.3 / swell - uSince * 0.07, p.z / swell);
      float turn = noise(q * 1.3 + 7.0) - 0.5;
      q += vec3(turn, noise(q * 1.3 + 31.0) - 0.5, -turn) * 0.9;
      float n = noise(q * 2.0) * 0.46 + abs(2.0 * noise(q * 4.4 + 11.0) - 1.0) * 0.32 + noise(q * 11.0 + 23.0) * 0.26;
      float edge = smoothstep(reach + 1.0, reach - 1.8, r + (n - 0.5) * 2.0);
      // 上へ行くほど、濃い所だけが残る（もくもくとした上の縁になる）
      float lift = max(h, 0.0) / tall;
      float density = smoothstep(0.0, 0.20, n - 0.36 - 0.17 * lift) * exp(-lift * lift * 0.5) * edge * thick * 3.6;
      if (density > 0.001) {
        float k = clamp(at / ${LAMP_TABLE_STEP_M}.0, 0.0, ${LAMP_TABLE_SIZE - 1}.0 - 0.001);
        vec4 there = mix(uLampTable[int(k)], uLampTable[int(k) + 1], fract(k));
        float lamp = uLampCandela / max(at * at, 1.0) * there.w * beam;
        float total = lamp + uAmbientLux;
        vec3 tint = (there.rgb * lamp + uAmbientColor * uAmbientLux) / max(total, 1e-30);
        tint = mix(vec3(dot(tint, vec3(0.3, 0.59, 0.11))), tint, uColour);
        float stop = 1.0 - exp(-density * stride);
        // 濁りは、海底より少し弱く光を返す
        sum += left * stop * tint * uGain * pow(${(SEABED_ALBEDO * 0.42).toFixed(3)} * total / 3.14159 / uAdapt, 0.6);
        left *= 1.0 - stop;
      }
      at += stride;
    }
    float a = (1.0 - left) * uFade;
    if (a < 0.003) discard;
    vec3 colour = pow(min(sum / max(1.0 - left, 1e-3), vec3(1.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(colour * a, a);
  }
`

export function SeabedFloor({ gaze, offscreen, depthM, seabedM, sinkSpeed = 0, riseSpeed = 0, slope, viewAzimuth, light, chlorophyll, place = '' }: {
  gaze: GazeRef
  /** 画面の外に描くものの準備を頼む所（Prepare.tsx） */
  offscreen: OffscreenList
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
  /** その場所の名前。質感のどの部分を敷くかを、場所ごとに決める */
  place?: string
}) {
  const meshRef = useRef<THREE.Mesh>(null)
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const relief = useMemo(() => createRelief(gl), [gl])
  const bake = useMemo(() => createReliefBake(relief), [relief])
  const baked = useRef(false)
  useEffect(() => {
    // 画面の描画がやり直しになったとき（スマホで長く離れたときなど）は、描き直す
    const again = () => { baked.current = false; bake.restart() }
    gl.domElement.addEventListener('webglcontextrestored', again)
    return () => { gl.domElement.removeEventListener('webglcontextrestored', again); relief.dispose(); bake.dispose() }
  }, [gl, relief, bake])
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
      uRelief: { value: null as THREE.Texture | null },
      uPlace: { value: new THREE.Vector3() },
      uRipple: { value: 0 },
    },
    vertexShader: `
      uniform float uDrop;
      uniform vec2 uGrad;
      varying vec3 vView;
      varying vec3 vNormal;
      varying vec3 vUp;
      varying vec2 vAt;
      varying vec3 vRight;
      varying vec3 vAhead;
      void main() {
        // 平らな板（自分を真ん中に、水平に敷く）を、海底の傾きどおりに傾ける（自分の真下が uDrop だけ下）
        vec3 p = vec3(position.x, 0.0, ${CAMERA_Z.toFixed(1)} + position.y);
        p.y = -uDrop - uGrad.x * p.x - uGrad.y * (p.z - ${CAMERA_Z.toFixed(1)});
        vAt = vec2(p.x, p.z - 4.5);
        vRight = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
        vAhead = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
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
      varying vec2 vAt;
      varying vec3 vRight;
      varying vec3 vAhead;
      uniform sampler2D uRelief;
      uniform vec3 uPlace;     // どの部分を敷くか（位置と向き）
      uniform float uRipple;   // 砂の筋の強さ 0..1
      ${LAMP_BEAM_GLSL}

      vec4 relief(vec2 m, float turn, float scale) {
        float c = cos(turn), s = sin(turn);
        mat2 r = mat2(c, s, -s, c);
        vec4 t = texture2D(uRelief, r * m * scale / ${RELIEF_TILE_M.toFixed(1)});
        return vec4(((t.rg - 0.5) * ${(RELIEF_SLOPE * 2).toFixed(2)}) * r, t.b - 0.5, t.a);
      }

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
        // 質感：大きな起伏と、向きと大きさを変えた細かい起伏を重ねる（同じ形のくり返しに見えないように）
        vec2 m = vAt + uPlace.xy;
        vec4 big = relief(m, uPlace.z, 1.0);
        vec4 small = relief(m + 3.7, uPlace.z + 2.1, 3.3);
        vec2 slope = big.xy * (1.0 - uRipple * 0.55) + small.xy * 0.45;
        // 浅い海の砂の筋（波の動きでできる、間隔 30 cm ほどの筋。谷には暗い粒がたまる）
        vec2 across = vec2(cos(uPlace.z), sin(uPlace.z));
        float phase = dot(m, across) * 21.0 + big.z * 5.0 + dot(big.xy, vec2(3.0, 2.0)) + small.z * 1.2;
        float seen = 1.0 - smoothstep(0.9, 2.8, fwidth(phase));
        slope += across * (cos(phase) + 0.35 * cos(phase * 2.0 + 0.8)) * 0.24 * uRipple * seen;
        float pit = mix(1.0, big.w, 1.0 - uRipple * 0.7) * mix(1.0, small.w, 0.5);
        float tone = (1.0 + big.z * 0.35 + small.z * 0.40) * mix(0.35, 1.0, pit) * (1.0 + 0.34 * (sin(phase) + 0.18 * sin(phase * 2.0 + 0.8)) * uRipple * seen);
        vec3 n = normalize(normalize(vNormal) - vRight * slope.x - vAhead * slope.y);
        // 自分の灯り：目の所から、見ている向き（画面の奥）を照らす
        float cosA = -vView.z / max(d, 1e-4);
        float beam = lampBeam(cosA);
        // 光の当たらない斜面にも、水で散った光が少し回り込む
        float facing = dot(n, toEye);
        float incidence = 0.5 * (facing + sqrt(facing * facing + 0.012));
        vec4 there = lookup(d);          // 灯りの光が、ここまで行って戻るまで（往復）
        vec4 back = lookup(d * 0.5);     // まわりの光が、ここから目まで（片道）
        float lampLux = uLampCandela * incidence / max(d * d, 0.25) * there.w * beam;
        // まわりの光は上から。水で散ってやわらかいが、片側から少し多く来るので、起伏に淡い明暗がつく
        vec3 from = normalize(vUp + vRight * 0.75 - vAhead * 0.45);
        float ambientLux = uAmbientLux * max(dot(n, from) / dot(normalize(vNormal), from), 0.0) * back.w;
        float total = lampLux + ambientLux;
        // 跳ね返る光（cd/m²）を、慣れた目からの比で見せる
        float lum = ${SEABED_ALBEDO} * tone * total / 3.14159;
        vec3 tint = (there.rgb * lampLux + uAmbientColor * ambientLux) / max(total, 1e-30);
        tint = mix(vec3(dot(tint, vec3(0.3, 0.59, 0.11))), tint, uColour);
        vec3 lit = tint * uGain * pow(max(lum, 0.0) / uAdapt, 0.6);
        // 遠い所は、水そのものの色に溶ける（uWater は、水の中の背景と同じ線形の色）
        float gone = smoothstep(18.0, 75.0, d);   // 灯りの表より遠い所は、水の色だけにする（海底の端が線に見えないように）
        vec3 linear = mix(uWater, mix(lit + uWater * (1.0 - back.w), uWater, gone), uFade);
        gl_FragColor = vec4(pow(min(linear, vec3(1.0)), vec3(1.0 / 2.2)), 1.0);
      }
    `,
    side: THREE.DoubleSide,
  }), [])
  useEffect(() => () => material.dispose(), [material])

  // 舞う泥。灯りや目の慣れの値は、海底と同じものを使う
  const siltRef = useRef<THREE.Mesh>(null)
  const silt = useMemo(() => {
    const u = material.uniforms
    return new THREE.ShaderMaterial({
      uniforms: {
        uAspect: { value: 1 }, uTanHalf: { value: Math.tan((22.5 * Math.PI) / 180) }, uPitch: { value: 0 }, uSince: { value: 0 },
        uDrop: u.uDrop, uGrad: u.uGrad, uLampCandela: u.uLampCandela, uLampTable: u.uLampTable, uAmbientLux: u.uAmbientLux,
        uAmbientColor: u.uAmbientColor, uAdapt: u.uAdapt, uGain: u.uGain, uColour: u.uColour, uFade: u.uFade,
      },
      vertexShader: 'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: siltShader, blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    })
  }, [material])
  const siltStage = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(16, 16, { depthBuffer: false })
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), silt)
    plate.frustumCulled = false
    const stage = new THREE.Scene()
    stage.add(plate)
    // 小さな画像を、画面いっぱいに重ねる
    const cover = new THREE.ShaderMaterial({
      uniforms: { uImage: { value: target.texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D uImage; varying vec2 vUv; void main() { gl_FragColor = texture2D(uImage, vUv); }',
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })
    return { target, plate, stage, cover, camera: new THREE.Camera(), clear: new THREE.Color() }
  }, [silt])
  useEffect(() => () => {
    silt.dispose(); siltStage.target.dispose(); siltStage.cover.dispose(); siltStage.plate.geometry.dispose()
  }, [silt, siltStage])
  const lastDrop = useRef<number | null>(null)
  const landedAt = useRef<number | null>(null)

  // 質感と泥は、画面の外の画像に描くので、その準備も頼んでおく（海底が見えた瞬間や、着いた瞬間に画面が止まらないように）
  useEffect(() => {
    const list = offscreen.current
    const jobs = [
      { ...bake, draw: (r: THREE.WebGLRenderer) => { if (!baked.current && bake.draw(r)) baked.current = true; return baked.current } },
      { stage: siltStage.stage, camera: siltStage.camera, target: siltStage.target },
    ]
    jobs.forEach((j) => list.add(j))
    return () => jobs.forEach((j) => list.delete(j))
  }, [offscreen, bake, siltStage])

  useEffect(() => {
    ;(material.uniforms.uLampTable.value as THREE.Vector4[]).forEach((v, i) => v.set(table[i * 4], table[i * 4 + 1], table[i * 4 + 2], table[i * 4 + 3]))
  }, [material, table])

  // 板の傾き：画面の右（x）と奥（-z）へ 1 m 進むと、何 m 深くなるか
  const grad = useMemo(() => {
    const a = (viewAzimuth * Math.PI) / 180
    const [east, north] = slope
    return new THREE.Vector2(east * Math.cos(a) - north * Math.sin(a), -(east * Math.sin(a) + north * Math.cos(a)))
  }, [slope, viewAzimuth])

  // 場所の名前から、敷く部分を決める（同じ場所なら同じ形）
  const patch = useMemo(() => {
    let h = 2166136261
    for (const ch of place) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
    return new THREE.Vector3((h % 997) / 997 * RELIEF_TILE_M, ((h >>> 10) % 991) / 991 * RELIEF_TILE_M, ((h >>> 20) % 360) / 360 * Math.PI * 2)
  }, [place])

  useFrame((state, delta) => {
    const mesh = meshRef.current
    if (!mesh) return
    if (depthM == null || seabedM == null) { shownDepth.current = null; fade.current = 1; mesh.visible = false; lastDrop.current = null; landedAt.current = null; if (siltRef.current) siltRef.current.visible = false; return }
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
    // 着く瞬間を見ていたときだけ、泥が舞う（画面を離れていて、戻ったらもう着いていたときは舞わない）
    const t = state.clock.elapsedTime
    if (riseSpeed === 0 && lastDrop.current != null && delta < 0.5 && lastDrop.current > EYE_M + SILT_FROM_M && drop <= EYE_M + SILT_FROM_M && lastDrop.current < EYE_M + 2) landedAt.current = t
    lastDrop.current = drop
    const since = landedAt.current == null ? Infinity : t - landedAt.current
    if (siltRef.current) siltRef.current.visible = mesh.visible && since < SILT_SECONDS
    if (since < SILT_SECONDS) {
      silt.uniforms.uSince.value = since
      silt.uniforms.uPitch.value = gaze.current.pitch
      silt.uniforms.uAspect.value = state.size.width / Math.max(1, state.size.height)
    }
    if (!mesh.visible) return

    const u = material.uniforms
    // 準備が間に合わなかったときは、ここで描く
    while (!baked.current) baked.current = bake.draw(gl)
    u.uRelief.value = relief.texture
    u.uRipple.value = 1 - THREE.MathUtils.smoothstep(seabedM, RIPPLE_FULL_M, RIPPLE_NONE_M)
    ;(u.uPlace.value as THREE.Vector3).copy(patch)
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
    const kept = table[Math.floor(k) * 4 + 3]
    const centreLux = (LAMP_CANDELA * Math.sin(Math.max(0.01, pitch)) / (reach * reach)) * kept
    const adapt = Math.max((SEABED_ALBEDO * Math.max(centreLux, ambientLux)) / Math.PI, 1e-9)
    u.uAdapt.value = adapt
    // 灯りだけで見る海底は、まわりの暗さが残るように、少し抑えて見せる（作り手が決めた値）
    u.uGain.value = Math.pow(eyeLevel(adapt), 2.8) * 0.75 * (1 - 0.3 * lampShare(ambientLux, seabedM))
    u.uColour.value = colourVision(adapt)
    if (scene.background instanceof THREE.Color) (u.uWater.value as THREE.Color).copy(scene.background)

    if (since < SILT_SECONDS) {
      const aspect = state.size.width / Math.max(1, state.size.height)
      const w = Math.max(16, Math.round(Math.sqrt(SILT_PIXELS * aspect)))
      const h = Math.max(16, Math.round(SILT_PIXELS / w))
      const { target, stage, camera: flat, clear } = siltStage
      if (target.width !== w || target.height !== h) target.setSize(w, h)
      const before = gl.getRenderTarget()
      const alpha = gl.getClearAlpha()
      gl.getClearColor(clear)
      gl.setRenderTarget(target)
      gl.setClearColor(0x000000, 0)
      gl.clear()
      gl.render(stage, flat)
      gl.setRenderTarget(before)
      gl.setClearColor(clear, alpha)
    }
  })

  return (
    <>
      <mesh ref={meshRef} material={material} visible={false} frustumCulled={false} renderOrder={-1}>
        <planeGeometry args={[SIZE_M, SIZE_M, 1, 1]} />
      </mesh>
      <mesh ref={siltRef} material={siltStage.cover} visible={false} frustumCulled={false} renderOrder={4}>
        <planeGeometry args={[2, 2]} />
      </mesh>
    </>
  )
}
