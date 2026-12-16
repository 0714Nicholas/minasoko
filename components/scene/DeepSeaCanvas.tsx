'use client'

import { Suspense } from 'react'
import { Canvas } from '@react-three/fiber'
import { SurfaceView } from './SurfaceView'
import type { SeaColour } from '@/lib/scene/seaColour'
import { MarineSnow } from './MarineSnow'
import { ResonanceHeatmap } from './ResonanceHeatmap'
import { CompanionLights } from './CompanionLights'
import { SurfaceLight } from './SurfaceLight'
import { Seabed } from './Seabed'
import { SoundBubbles } from './SoundVisuals'
import { SonarSeabed } from './SonarSeabed'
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
  tuningValue?: number
  isTuning?: boolean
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
  /** いま潜っている海の名前（ports.ts の name）。その海の海底を敷く */
  seaName?: string | null
  /** 潜っている点（沖の公海）。海底は、この点を真ん中にして敷く */
  seaPoint?: { lat: number; lon: number } | null
  /** その海のふだんの色と植物プランクトンの量（lib/scene/seaColour.ts）。海面の色と、灯りの色に使う */
  seaColour?: SeaColour | null
  /** 正直な光（みんなで潜るとき）。渡すと、光を受けて見えるものは、この明るさでしか見えない */
  light?: UnderwaterLight | null
  /** ソナー（みんなで潜るとき）。渡すと、海底は光ではなく、音が届いた所だけ見える */
  sonar?: (SonarState & { pointIndex: number }) | null
}

export function DeepSeaCanvas(props: DeepSeaCanvasProps) {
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
          <SurfaceLight
            progress={props.progress || 0}
            clouds={props.clouds || 0}
            outro={props.surfaceOutro || 0}
            sunAltitude={props.sunAltitude}
            moonAltitude={props.moonAltitude}
            moonIllumination={props.moonIllumination}
            light={props.light}
          />

          {/* その海のほんとうの海底。みんなで潜るときはソナーで知り、ひとりで潜るときは潜航の後半に霧の奥から浮かぶ */}
          {props.sonar && props.seaName ? (
            <SonarSeabed seaName={props.seaName} pointIndex={props.sonar.pointIndex} sonar={props.sonar} />
          ) : null}
          {props.sonar ? null : <Seabed
            seaName={props.seaName}
            seaPoint={props.seaPoint}
            progress={props.progress || 0}
            outro={props.surfaceOutro || 0}
            sunAltitude={props.sunAltitude}
          />}

          {/* 泡の音には、泡が見える（光を受けて見えるものなので、暗いところでは見えない）。音そのものに色は付けない */}
          <SoundBubbles lightLevel={lightLevel} lightColor={lightColor} />


          <MarineSnow
            variant="near"
            progress={props.progress || 0}
            descent={props.descent || 0}
            windSpeed={props.windSpeed || 0}
            rainAmount={props.rainAmount || 0}
            clouds={props.clouds || 0}
            isSuspended={props.isSuspended}
            resonancePulse={props.resonancePulse} // 🚨 追加：衝撃波を雪に伝える
            lightLevel={lightLevel}
            lightColor={lightColor}
          />
          <MarineSnow
            variant="far"
            progress={props.progress || 0}
            descent={props.descent || 0}
            windSpeed={props.windSpeed || 0}
            rainAmount={props.rainAmount || 0}
            clouds={props.clouds || 0}
            isSuspended={props.isSuspended}
            resonancePulse={props.resonancePulse} // 🚨 追加：衝撃波を雪に伝える
            lightLevel={lightLevel}
            lightColor={lightColor}
          />

          {/* 海面の眺め。水面にいるあいだは水の中のものを覆い、潜ると水を抜けて消える */}
          <SurfaceView {...props} />

          <CompanionLights count={props.companionCount || 0} inWater={!props.atSurface} chlorophyll={props.seaColour?.chlorophyll} />

          <ResonanceHeatmap
            latestPulse={props.heatmapPulse}
            progress={props.progress || 0}
            descent={props.descent || 0}
          />
        </Suspense>
      </Canvas>
    </div>
  )
}
