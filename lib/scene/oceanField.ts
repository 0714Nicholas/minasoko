import * as THREE from 'three'
import { type Sea, WAVE_SETS, WAVES_PER_SET, WAVE_SHAPE_GLSL, writeWaves } from './oceanWaves'
import type { Offscreen } from './offscreen'

// 入口の海の波を、毎フレーム 3 枚の小さな絵に描いておく（R：高さ、G・B：傾き、A：白波の泡）。
// 海面の眺め（components/scene/SurfaceView.tsx）は、この絵を並べて見る。波を画素ごとに計算し直すより、ずっと軽い
const SIZE = 256
/** 白波の泡が、薄れて約 1/3 になるまでの秒数（作り手が決めた） */
const FOAM_SECONDS = 3.5

const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const fragmentShader = `
  precision highp float;
  uniform vec4 uWaves[${WAVES_PER_SET}];
  uniform float uTile;
  uniform sampler2D uBefore;
  uniform float uKeep;    // 前の泡が残る割合
  uniform float uCrest;   // 波がこれより高いと砕ける（m）
  uniform float uSpan;
  uniform float uFoamOn;
  varying vec2 vUv;
  ${WAVE_SHAPE_GLSL}
  void main() {
    float h = 0.0;
    vec2 g = vec2(0.0);
    for (int i = 0; i < ${WAVES_PER_SET}; i++) {
      vec4 w = uWaves[i];
      vec2 s = waveShape(6.2831853 * dot(w.xy, vUv) + w.w);
      h += w.z * s.x;
      g += w.z * s.y * w.xy;
    }
    float foam = 0.0;
    if (uFoamOn > 0.0) foam = max(texture2D(uBefore, vUv).a * uKeep, smoothstep(uCrest, uCrest + uSpan, h) * uFoamOn);
    gl_FragColor = vec4(h, g * 6.2831853 / uTile, foam);
  }
`

export type OceanField = {
  /** 長い波、中くらいの波（泡つき）、短い波 */
  textures: () => [THREE.Texture, THREE.Texture, THREE.Texture]
  draw: (gl: THREE.WebGLRenderer, sea: Sea, time: number, delta: number) => void
  /** 描く前の準備に渡すもの */
  offscreen: Offscreen
  dispose: () => void
}

export function createOceanField(): OceanField {
  const target = () => new THREE.WebGLRenderTarget(SIZE, SIZE, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  })
  const long = target(), short = target()
  let middle = target(), middleBefore = target()
  const waves = new Float32Array(WAVES_PER_SET * 4)
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uWaves: { value: waves }, uTile: { value: 1 }, uBefore: { value: null }, uKeep: { value: 0 },
      uCrest: { value: 1 }, uSpan: { value: 1 }, uFoamOn: { value: 0 },
    },
    vertexShader, fragmentShader, depthTest: false, depthWrite: false,
  })
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  plate.frustumCulled = false
  const stage = new THREE.Scene()
  stage.add(plate)
  const camera = new THREE.Camera()

  return {
    textures: () => [long.texture, middle.texture, short.texture],
    offscreen: { stage, camera, target: long, entrance: true },
    draw(gl, sea, time, delta) {
      const before = gl.getRenderTarget()
      const u = material.uniforms
      for (let set = 0; set < 3; set++) {
        writeWaves(sea, set, time, waves)
        u.uTile.value = WAVE_SETS[set].tile
        u.uFoamOn.value = 0
        if (set === 1) {
          ;[middle, middleBefore] = [middleBefore, middle]
          u.uBefore.value = middleBefore.texture
          u.uKeep.value = Math.exp(-delta / FOAM_SECONDS)
          // 風が強いほど、低い波でも砕ける。約 5 m/s から立ち始める。
          // 海面をおおう割合が、実測の式（Monahan と O'Muircheartaigh, 1980）に近くなるように決めた
          u.uCrest.value = sea.height[1] * Math.max(0.3, 3.5 - 0.142 * sea.wind)
          u.uSpan.value = sea.height[1] * 0.5
          u.uFoamOn.value = Math.max(1e-4, Math.min(1, (sea.wind - 4.5) / 3))
        }
        gl.setRenderTarget(set === 0 ? long : set === 1 ? middle : short)
        gl.render(stage, camera)
      }
      gl.setRenderTarget(before)
    },
    dispose() {
      for (const t of [long, short, middle, middleBefore]) t.dispose()
      plate.geometry.dispose()
      material.dispose()
    },
  }
}
