'use client'

import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { GazeRef } from '@/lib/scene/gaze'
import { DIVE_MOMENT_SECONDS, ENTRY_AT, SurfaceView } from './SurfaceView'
import { WaterPassage } from './WaterPassage'
import type { SeaColour } from '@/lib/scene/seaColour'
import { MarineSnow } from './MarineSnow'
import { SeabedFloor } from './SeabedFloor'
import { LampGlow } from './LampGlow'
import { SeaLights } from './SeaLights'
import { lampOn } from '@/lib/scene/seaLights'
import { SurfaceLight } from './SurfaceLight'
import { SoundBubbles } from './SoundVisuals'
import { Prepare } from './Prepare'
import type { Offscreen } from '@/lib/scene/offscreen'
import type { UnderwaterLight } from '@/lib/scene/light'
import type { LunarEclipse, SolarEclipse } from '@/lib/weather/eclipse'

export interface DeepSeaCanvasProps {
  progress?: number
  windSpeed?: number
  clouds?: number
  rainAmount?: number
  temp?: number
  descent?: number
  isSuspended?: boolean
  resonancePulse?: number
  resonanceEnergy?: number
  /** 浮上直前の 0..1（最後の 1 分で 0 → 1） */
  surfaceOutro?: number
  snowAmount?: number
  /** 霧の濃さ 0..1 */
  fog?: number
  /** その海の太陽の高度（度） */
  sunAltitude?: number
  /** その海の太陽の方角（度、北が 0、東が 90） */
  sunAzimuth?: number
  /** いま居る海の点と時刻。どの星が見えるかを決める。天気が届くまでは null（海は霧のなか） */
  skyPlace?: { lat: number, lon: number } | null
  skyMs?: number
  /** いまの日食（lib/weather/eclipse.ts）。起きていなければ null */
  eclipse?: SolarEclipse | null
  /** いまの月食（lib/weather/eclipse.ts）。起きていなければ null */
  lunar?: LunarEclipse | null
  /** 天気を取得できたか。できるまで海面は霧のなか */
  seaReady?: boolean
  /** 入口の月（components/Opening.tsx）に隠れているあいだと、画面を長く消していて海が替わるあいだ。景色は、ゆっくりではなく一度に変える */
  covered?: boolean
  /** 入口の景色に欠かせない天気が届いた（または、届かないと分かった） */
  complete?: boolean
  /** そろった入口の景色を描き終えた */
  onDrawn?: () => void
  /** 水の中と海底を描く準備ができた */
  onPrepared?: () => void
  /** 水面にいる（入口の画面・水面で待つ・ひとりで浮上したあと）。海面の眺めを見せる */
  atSurface?: boolean
  /** 潜り始めるたびに増える数（水面を抜けて水の中へ入る演出） */
  divePulse?: number
  /** 浮上するたびに増える数と、水面を抜けるまでの長さ（秒） */
  surfacePulse?: number
  riseSeconds?: number
  /** 浮上しているときの、雪と海底の見かけの速さ（m/秒）。浮上していないときは 0 */
  riseSpeed?: number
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
  /** その点の海底の深さと、海底の傾きのデータの番号。潜っていないときは null */
  seabed?: { depthM: number, pointIndex: number } | null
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
const SLOPES_AFTER_MS = 4000
/**
 * その点の海底の傾き [東へ, 北へ]（lib/scene/seabedSlopes.ts）。分からなければ平ら。
 * 全部の海のぶんで大きいのに、着地するまで使わない（いちばん浅い海でも 47 秒かかる）。
 * 入口の邪魔にならないように、入口が見えて落ち着いてから読み込む
 */
function useSeabedSlope(seaName: string | null | undefined, pointIndex: number | undefined, covered: boolean): [number, number] {
  const [slopes, setSlopes] = useState<Record<string, number[]> | null>(null)
  useEffect(() => {
    if (covered || slopes) return
    let gone = false
    const id = window.setTimeout(() => {
      import('@/lib/scene/seabedSlopes')
        .then((m) => { if (!gone) setSlopes(m.SEABED_SLOPES) })
        .catch(() => { /* 読めなければ、平らなまま */ })
    }, SLOPES_AFTER_MS)
    return () => { gone = true; window.clearTimeout(id) }
  }, [covered, slopes])
  const list = slopes && seaName ? slopes[seaName] : undefined
  return useMemo(() => (
    list && pointIndex != null && list.length > pointIndex * 2 + 1 ? [list[pointIndex * 2], list[pointIndex * 2 + 1]] : FLAT
  ), [list, pointIndex])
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
  const offscreen = useRef(new Set<Offscreen>())
  const slope = useSeabedSlope(props.seaName, props.seabed?.pointIndex, props.covered ?? false)
  const lightLevel = props.light ? props.light.level : 1
  const lightColor = props.light ? props.light.color : null
  // 沈む途中で灯りを消す。浮上ではつけたまま
  const lamp = (props.riseSpeed ?? 0) > 0 ? 1 : lampOn(props.depthM ?? null, props.seabed?.depthM ?? null)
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
          {/* 水に入るときの泡と光、浮上しながら見上げる水面 */}
          <WaterPassage
            gaze={gaze}
            divePulse={props.divePulse}
            entrySeconds={DIVE_MOMENT_SECONDS * ENTRY_AT}
            diving={!props.atSurface && (props.sinkSpeed ?? 0) > 0}
            surfacePulse={props.surfacePulse}
            riseSeconds={props.riseSeconds}
            rising={!props.atSurface && (props.riseSpeed ?? 0) > 0}
            depthM={props.depthM ?? null}
            light={props.light}
            surfaceLevel={props.surfaceLightLevel ?? 0}
            windSpeed={props.windSpeed}
            clouds={props.clouds}
          />
          <Gaze gaze={gaze}>
          <SurfaceLight
            progress={props.progress || 0}
            clouds={props.clouds || 0}
            outro={props.surfaceOutro || 0}
            sunAltitude={props.sunAltitude}
            moonAltitude={props.moonAltitude}
            moonIllumination={props.moonIllumination}
            light={props.light}
            rising={(props.riseSpeed ?? 0) > 0}
          />

          {/* 泡の音には、泡が見える（光を受けて見えるものなので、暗いところでは見えない）。音そのものに色は付けない */}
          <SoundBubbles lightLevel={lightLevel} lightColor={lightColor} />

          <MarineSnow
            windSpeed={props.windSpeed || 0}
            resonancePulse={props.resonancePulse}
            lightLevel={lightLevel}
            lightColor={lightColor}
            lightLux={props.light?.lux ?? null}
            chlorophyll={props.seaColour?.chlorophyll}
            depthM={props.depthM ?? null}
            lamp={lamp}
            sinkSpeed={props.sinkSpeed ?? 0}
            riseSpeed={props.riseSpeed ?? 0}
            landing={props.landing ?? 0}
            divePulse={props.divePulse}
            entrySeconds={DIVE_MOMENT_SECONDS * ENTRY_AT}
            windDeg={props.windDeg ?? 0}
            viewAzimuth={props.moonAzimuth ?? 90}
          />

          {/* 灯りに照らされた海底（傾きは、その点の GEBCO の傾き） */}
          <SeabedFloor
            gaze={gaze}
            offscreen={offscreen}
            depthM={props.depthM ?? null}
            seabedM={props.seabed?.depthM ?? null}
            sinkSpeed={props.sinkSpeed ?? 0}
            riseSpeed={props.riseSpeed ?? 0}
            slope={slope}
            place={`${props.seaName ?? ''}|${props.seabed?.pointIndex ?? 0}`}
            viewAzimuth={props.moonAzimuth ?? 90}
            light={props.light}
            chlorophyll={props.seaColour?.chlorophyll}
          />
          </Gaze>

          {/* 灯りの光が水ににじむところ。灯りは見ている向きを照らすので、画面の真ん中に置く */}
          <LampGlow
            depthM={props.depthM ?? null}
            lightLux={props.light?.lux ?? null}
            chlorophyll={props.seaColour?.chlorophyll}
            landing={props.landing ?? 0}
            lamp={lamp}
          />
          {/* 灯りが消えているあいだ、自分に当たった生き物が光る */}
          <SeaLights
            gaze={gaze}
            depthM={props.depthM ?? null}
            sinkSpeed={props.sinkSpeed ?? 0}
            lamp={lamp}
            chlorophyll={props.seaColour?.chlorophyll}
          />

          {/* 海面の眺め。水面にいるあいだは水の中のものを覆い、潜ると水を抜けて消える。見ている向きも、ここで決める */}
          <SurfaceView {...props} gaze={gaze} offscreen={offscreen} />
          <Prepare offscreen={offscreen} onReady={props.onPrepared} />
        </Suspense>
      </Canvas>
    </div>
  )
}
