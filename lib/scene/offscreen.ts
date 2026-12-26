import type { RefObject } from 'react'
import type * as THREE from 'three'

/**
 * 画面ではなく、小さな画像に描くもの（波、海底の質感、舞う泥）。
 * 描く先が違うと、描く部品の準備も別になる。描く先といっしょに渡して、前もって準備しておく（components/scene/Prepare.tsx）
 */
export type Offscreen = {
  stage: THREE.Scene
  camera: THREE.Camera
  target: THREE.WebGLRenderTarget
  /** 入口の景色に使うもの */
  entrance?: boolean
  /** 準備ができたあと、1 こまに 1 回ずつ呼ぶ。描き終えたら true を返す。なければ、試しに 1 回だけ描く */
  draw?: (gl: THREE.WebGLRenderer) => boolean
}
export type OffscreenList = RefObject<Set<Offscreen>>
