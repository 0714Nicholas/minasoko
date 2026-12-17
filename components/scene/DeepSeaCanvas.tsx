'use client'

import { Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { GazeRef } from '@/lib/scene/gaze'
import { SurfaceView } from './SurfaceView'
import type { SeaColour } from '@/lib/scene/seaColour'
import { MarineSnow } from './MarineSnow'
import { ResonanceHeatmap } from './ResonanceHeatmap'
import { CompanionLights } from './CompanionLights'
import { SeabedFloor } from './SeabedFloor'
import { OFFSHORE } from '@/lib/scene/offshoreData'
import { SurfaceLight } from './SurfaceLight'
import { EntryBubbles, SoundBubbles } from './SoundVisuals'
import type { UnderwaterLight } from '@/lib/scene/light'
import type { SonarState } from '@/lib/scene/sonar'

export interface DeepSeaCanvasProps {
  progress?: number
  windSpeed?: number
  clouds?: number
  rainAmount?: number
  temp?: number
  diveTimeMs?: number
  releaseCount?: number
  sessionPhase?: string
  descent?: number
  isSuspended?: boolean
  identity?: any
  resonancePulse?: number
  resonanceEnergy?: number
  heatmapPulse?: any
  /** 一緒に潜っている（または水面で待っている）自分以外の人数 */
  companionCount?: number
  /** 浮上直前の 0..1（最後の 1 分で 0 → 1） */
  surfaceOutro?: number
  snowAmount?: number
  /** 霧の濃さ 0..1 */
  fog?: number
  /** その海の太陽の高度（度） */
  sunAltitude?: number
  /** その海の太陽の方角（度、北が 0、東が 90） */
  sunAzimuth?: number
  /** 天気を取得できたか。できるまで海面は霧のなか */
  seaReady?: boolean
  /** 水面にいる（入口の画面・水面で待つ・ひとりで浮上したあと）。海面の眺めを見せる */
  atSurface?: boolean
  /** 潜り始めるたびに増える数（水面を抜けて水の中へ入る演出） */
  divePulse?: number
  /** 浮上するたびに増える数 */
  surfacePulse?: number
  /** 風が吹いてくる向き（度、北が 0） */
  windDeg?: number
  /** 月の高度（度）・光っている割合・光っている側（1：右、-1：左） */
  moonAltitude?: number
  /** 月の方角（度、北が 0）。海面の眺めは、月の方を向く */
  moonAzimuth?: number
  moonIllumination?: number
  moonSide?: number
  /** 空の上で、月の北が向く先（黄道の北極の高度と方位、度） */
  moonPoleAltitude?: number
  moonPoleAzimuth?: number
  /** いま潜っている海の名前（ports.ts の name）。その海の海底をソナーで知る */
  seaName?: string | null
  /** その海のふだんの色と植物プランクトンの量（lib/scene/seaColour.ts）。海面の色と、灯りの色に使う */
  seaColour?: SeaColour | null
  /** 正直な光。渡すと、光を受けて見えるものは、この明るさでしか見えない */
  light?: UnderwaterLight | null
  /** ソナー（音を出す時刻と、海底の深さ）。海底は、画面の左下の帯（EchoStrip）で音で知る */
  sonar?: (SonarState & { pointIndex: number }) | null
  /** いまの水深（m）。潜っていないときは null */
  depthM?: number | null
  /** いまの沈む速さ（m/秒） */
  sinkSpeed?: number
  /** 着地の進み具合 0..1（最後の 1 分で 0 → 1、海底では 1）。見ている向きを決める */
  landing?: number
  /** 見ている向き（DeepSeaCanvas が作り、海面の眺めが毎フレーム書き込む） */
  gaze?: GazeRef
  /** 水面のすぐ下の、正直な光の明るさ 0..1（水の中の背景の明るさを、ここからの比で決める） */
  surfaceLightLevel?: number
}

const FLAT: [number, number] = [0, 0]
const slopeCache = new Map<string, [number, number]>()
/** その点の海底の傾き [東へ, 北へ]（lib/scene/offshoreData.ts）。分からなければ平ら */
function seabedSlope(seaName: string | null | undefined, pointIndex: number | undefined): [number, number] {
  if (!seaName || pointIndex == null) return FLAT
  const key = `${seaName}|${pointIndex}`
  let s = slopeCache.get(key)
  if (!s) {
    const list = OFFSHORE[seaName]?.slopes
    s = list && list.length > pointIndex * 2 + 1 ? [list[pointIndex * 2], list[pointIndex * 2 + 1]] : FLAT
    slopeCache.set(key, s)
  }
  return s
}

// 水の中の背景：下を向いて見える水の色（その海から上がってくる光）。
// 水面のすぐ下では、海面の眺めが計算した「海そのものの色」と同じ。深くなるほど、正直な光の決まりどおりに
// 暗くなり（明るさの比を、画面の光の量に直す）、残った光の色（深いほど青）に染まる。光の届かない深さでは黒
function WaterBackground({ gaze, light, surfaceLevel }: { gaze: GazeRef, light: UnderwaterLight | null | undefined, surfaceLevel: number }) {
  const scene = useThree((s) => s.scene)
  const background = useMemo(() => new THREE.Color(0, 0, 0), [])
  const target = useRef(new THREE.Color())
  useEffect(() => {
    scene.background = background
    return () => { scene.background = null }
  }, [scene, background])
  useFrame((_, delta) => {
    const [r, g, b] = gaze.current.seaBody
    const top = Math.max(r, g, b, 1e-6)
    let c: [number, number, number] = [0, 0, 0]
    if (light && surfaceLevel > 0) {
      // 画面の色は sRGB。明るさは線形の光の量で比べる
      const lin = (v: number) => Math.pow(v, 2.2)
      const ratio = Math.min(1, Math.pow(Math.max(0, light.level) / surfaceLevel, 2.8))
      const tint = [(r / top) * light.color[0], (g / top) * light.color[1], (b / top) * light.color[2]]
      const tTop = Math.max(...tint, 1e-6)
      c = tint.map((v) => Math.pow(lin((v / tTop) * top) * ratio, 1 / 2.2)) as [number, number, number]
    }
    target.current.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)
    background.lerp(target.current, Math.min(1, delta * 2))
  })
  return null
}

const CAMERA_Z = 4.5

// 水の中のものは、みな同じ向きで見る（lib/scene/gaze.ts）。目の位置を軸に、世界のほうを回す
function Gaze({ gaze, children }: { gaze: GazeRef, children: ReactNode }) {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => { if (ref.current) ref.current.rotation.x = gaze.current.pitch })
  return (
    <group ref={ref} position={[0, 0, CAMERA_Z]}>
      <group position={[0, 0, -CAMERA_Z]}>{children}</group>
    </group>
  )
}

export function DeepSeaCanvas(props: DeepSeaCanvasProps) {
  const gaze = useRef<GazeRef['current']>({ pitch: 0, seaBody: [0, 0, 0] })
  const lightLevel = props.light ? props.light.level : 1
  const lightColor = props.light ? props.light.color : null
  return (
    <div style={{ position: 'absolute', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 0 }}>
      <Canvas
        camera={{ position: [0, 0, 4.5], fov: 45 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, stencil: false, depth: true }}
      >
        <fog attach="fog" args={['#02050a', 4, 12]} />

        <Suspense fallback={null}>
          {/* 下を向いて見える水の色。水面にいるあいだは、海面の眺めに隠れる */}
          <WaterBackground gaze={gaze} light={props.light} surfaceLevel={props.surfaceLightLevel ?? 0} />
          <Gaze gaze={gaze}>
          <SurfaceLight
            progress={props.progress || 0}
            clouds={props.clouds || 0}
            outro={props.surfaceOutro || 0}
            sunAltitude={props.sunAltitude}
            moonAltitude={props.moonAltitude}
            moonIllumination={props.moonIllumination}
            light={props.light}
          />

          {/* 泡の音には、泡が見える（光を受けて見えるものなので、暗いところでは見えない）。音そのものに色は付けない */}
          <SoundBubbles lightLevel={lightLevel} lightColor={lightColor} />
          {/* 水に入った瞬間の泡 */}
          <EntryBubbles lightLevel={lightLevel} lightColor={lightColor} sinkSpeed={props.sinkSpeed ?? 0} />


          <MarineSnow
            variant="near"
            progress={props.progress || 0}
            windSpeed={props.windSpeed || 0}
            resonancePulse={props.resonancePulse}
            lightLevel={lightLevel}
            lightColor={lightColor}
            lightLux={props.light?.lux ?? null}
            chlorophyll={props.seaColour?.chlorophyll}
            depthM={props.depthM ?? null}
            sinkSpeed={props.sinkSpeed ?? 0}
            windDeg={props.windDeg ?? 0}
            viewAzimuth={props.moonAzimuth ?? 90}
          />
          <MarineSnow
            variant="far"
            progress={props.progress || 0}
            windSpeed={props.windSpeed || 0}
            resonancePulse={props.resonancePulse}
            lightLevel={lightLevel}
            lightColor={lightColor}
            lightLux={props.light?.lux ?? null}
            chlorophyll={props.seaColour?.chlorophyll}
            depthM={props.depthM ?? null}
            sinkSpeed={props.sinkSpeed ?? 0}
            windDeg={props.windDeg ?? 0}
            viewAzimuth={props.moonAzimuth ?? 90}
          />

          {/* 灯りに照らされた海底（傾きは、その点の GEBCO の傾き） */}
          <SeabedFloor
            gaze={gaze}
            depthM={props.depthM ?? null}
            seabedM={props.sonar?.seabedM ?? null}
            sinkSpeed={props.sinkSpeed ?? 0}
            slope={seabedSlope(props.seaName, props.sonar?.pointIndex)}
            viewAzimuth={props.moonAzimuth ?? 90}
            light={props.light}
            chlorophyll={props.seaColour?.chlorophyll}
          />
          <CompanionLights
            count={props.companionCount || 0}
            inWater={!props.atSurface}
            chlorophyll={props.seaColour?.chlorophyll}
            depthM={props.depthM ?? null}
            seabedM={props.sonar?.seabedM ?? null}
          />

          <ResonanceHeatmap
            latestPulse={props.heatmapPulse}
            progress={props.progress || 0}
            descent={props.descent || 0}
          />
          </Gaze>

          {/* 海面の眺め。水面にいるあいだは水の中のものを覆い、潜ると水を抜けて消える。見ている向きも、ここで決める */}
          <SurfaceView {...props} gaze={gaze} />
        </Suspense>
      </Canvas>
    </div>
  )
}
