'use client'

import { Suspense, type RefObject } from 'react'
import { Canvas } from '@react-three/fiber'
import { SeaWindow } from './SeaWindow'
import { MarineSnow } from './MarineSnow'
import { ResonanceHeatmap } from './ResonanceHeatmap'
import { CompanionLights } from './CompanionLights'
import { SurfaceLight } from './SurfaceLight'
import { Seabed } from './Seabed'
import { ChordTint, SoundBubbles, WhaleGlow } from './SoundVisuals'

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
  /** 天気を取得できたか。できるまで窓には何も映さない */
  seaReady?: boolean
  /** 窓の上に文字を重ねるときは暗くする */
  windowDim?: boolean
  /** 入口の画面で、窓を置く場所 */
  windowSlotRef?: RefObject<HTMLDivElement | null>
  /** 潜り始めるたびに増える数（窓を抜けて水の中へ入る演出） */
  divePulse?: number
  /** 浮上するたびに増える数 */
  surfacePulse?: number
  /** 風が吹いてくる向き（度、北が 0） */
  windDeg?: number
  /** 月の高度（度）・光っている割合・光っている側（1：右、-1：左） */
  moonAltitude?: number
  moonIllumination?: number
  moonSide?: number
  /** いま潜っている海の名前（ports.ts の name）。その海の海底を敷く */
  seaName?: string | null
  /** 潜っている点（沖の公海）。海底は、この点を真ん中にして敷く */
  seaPoint?: { lat: number; lon: number } | null
}

export function DeepSeaCanvas(props: DeepSeaCanvasProps) {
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
          />

          {/* その海のほんとうの海底。潜航の後半に霧の奥から浮かぶ */}
          <Seabed
            seaName={props.seaName}
            seaPoint={props.seaPoint}
            progress={props.progress || 0}
            outro={props.surfaceOutro || 0}
            sunAltitude={props.sunAltitude}
          />

          {/* 聞こえる音を、目にも見せる */}
          <ChordTint progress={props.progress || 0} />
          <WhaleGlow />
          <SoundBubbles />

          <SeaWindow {...props} />

          <MarineSnow
            variant="near"
            progress={props.progress || 0}
            descent={props.descent || 0}
            windSpeed={props.windSpeed || 0}
            rainAmount={props.rainAmount || 0}
            clouds={props.clouds || 0}
            isSuspended={props.isSuspended}
            resonancePulse={props.resonancePulse} // 🚨 追加：衝撃波を雪に伝える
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
          />

          <CompanionLights count={props.companionCount || 0} />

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
