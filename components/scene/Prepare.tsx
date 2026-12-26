'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Offscreen, OffscreenList } from '@/lib/scene/offscreen'

// 描くための部品（シェーダー）は、初めて使うときに準備の時間がかかり、そのあいだ画面が止まる。
// 水に入る瞬間や、海底が見えた瞬間に止まらないよう、入口の月（components/Opening.tsx）が出ているあいだに全部を準備しておく。
// 準備は裏で進むので、できるのを待つあいだも月は動き続ける

/** 入口の部品の準備がこれより長くかかるときは、待たずに描き始める（秒） */
const LONGEST_WAIT = 4

export function Prepare({ offscreen, onReady }: {
  offscreen: OffscreenList
  /** 水の中の部品まで、全部の準備ができた */
  onReady?: () => void
}) {
  const scene = useThree((s) => s.scene)
  const work = useRef<{ entrance: THREE.Material[], rest: THREE.Material[], draws: (() => boolean)[], since: number } | null>(null)
  const listed = useRef(false)
  const done = useRef(false)

  // 準備ができるまでは、何も描かない（描こうとすると、できるまで画面が止まる）。最初の 1 こまより前に隠す
  useLayoutEffect(() => { scene.visible = false }, [scene])
  // 画面の外に描くものは、ほかの部品の useEffect で一覧に入る。いちばん後ろに置いたこの部品の useEffect は、その後に動く
  useEffect(() => { listed.current = true }, [])

  useFrame(({ gl, camera, clock }) => {
    if (done.current || !listed.current) return
    const now = clock.elapsedTime
    if (!work.current) {
      const shown: THREE.Mesh[] = [], hidden: THREE.Mesh[] = []
      const sort = (o: THREE.Object3D, off: boolean) => {
        if ((o as THREE.Mesh).material) (off || !o.visible ? hidden : shown).push(o as THREE.Mesh)
        o.children.forEach((c) => sort(c, off || !o.visible))
      }
      scene.children.forEach((c) => sort(c, false))
      const jobs = [...offscreen.current]
      const start = (meshes: THREE.Mesh[], stages: Offscreen[]) => {
        const materials = meshes.flatMap((m) => [...gl.compile(m, camera, scene)])
        for (const job of stages) {
          gl.setRenderTarget(job.target)
          materials.push(...gl.compile(job.stage, job.camera))
        }
        gl.setRenderTarget(null)
        return materials
      }
      const entrance = start(shown, jobs.filter((j) => j.entrance))
      const rest = start(hidden, jobs.filter((j) => !j.entrance))

      // 準備ができても、実際に描くまで終わらない用意が残る機種がある（iPhone など）。画面の隅の 1 点にだけ描いて、それも済ませる
      const stage = new THREE.Scene()
      stage.fog = scene.fog   // 本当の景色と条件をそろえないと、別の部品として準備し直しになる
      const dot = (mesh: THREE.Mesh) => () => {
        const copy = mesh.clone(false)
        copy.visible = true
        copy.frustumCulled = false
        stage.add(copy)
        const clear = gl.autoClear, whole = gl.getScissor(new THREE.Vector4())
        gl.autoClear = false
        gl.setScissor(0, 0, 1, 1)
        gl.setScissorTest(true)
        gl.render(stage, camera)
        gl.setScissorTest(false)
        gl.setScissor(whole)
        gl.autoClear = clear
        stage.remove(copy)
        return true
      }
      const once = (job: Offscreen) => () => {
        gl.setRenderTarget(job.target)
        gl.render(job.stage, job.camera)
        gl.setRenderTarget(null)
        return true
      }
      const draws = [...hidden.map(dot), ...jobs.filter((j) => !j.entrance).map((j) => j.draw ? () => j.draw!(gl) : once(j))]
      work.current = { entrance, rest, draws, since: now }
      return
    }

    const { entrance, rest, draws, since } = work.current
    const ready = (m: THREE.Material) => (gl.properties.get(m) as { currentProgram?: { isReady: () => boolean } }).currentProgram?.isReady() ?? true
    if (!scene.visible) {
      if (entrance.every(ready) || now - since > LONGEST_WAIT) scene.visible = true
      return
    }
    if (!rest.every(ready)) return
    // 1 こまに 1 つずつ描く
    if (draws.length > 0 && draws[0]()) draws.shift()
    if (draws.length > 0) return
    done.current = true
    work.current = null
    onReady?.()
  })
  return null
}
