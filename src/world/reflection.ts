/**
 * Mirror image of the street for puddles, wet asphalt, lake and harbour. The scene is drawn once more from below the
 * nearest reflecting plane at reduced size, with mip levels standing in for roughness. Skipped when nothing would show it.
 */
import * as THREE from 'three'
import { damp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { LAKE, SEA_LEVEL, SEA_Z, terrainHeight } from './layout'
import { reflectionUniforms as U } from './kit/shader'

const WIDTH = { low: 0, medium: 480, high: 800, ultra: 1120 }

export function createReflection(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hidden: THREE.Object3D[]) {
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter })
  const cam = new THREE.PerspectiveCamera(), size = new THREE.Vector2(), pos = new THREE.Vector3(), fwd = new THREE.Vector3(), up = new THREE.Vector3(), look = new THREE.Vector3(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4(), clear = new THREE.Color()
  const seen: boolean[] = []
  let level = 0

  /** Which plane is worth mirroring from here, and how strongly. */
  const choose = (dt: number): number => {
    const c = camera.position, e = runtime.env
    const lake = Math.hypot((c.x - LAKE.x) / (LAKE.rx + 130), (c.z - LAKE.z) / (LAKE.rz + 130)), sea = smoothstep(SEA_Z - 90, SEA_Z - 40, c.z) * smoothstep(-0.55, -0.1, fwd.z)
    const wet = smoothstep(0.08, 0.35, Math.max(e.wetness * 0.8, e.puddles))
    let want: number, y: number
    if (lake < 1 && (wet < 0.05 || Math.hypot((c.x - LAKE.x) / (LAKE.rx + 25), (c.z - LAKE.z) / (LAKE.rz + 25)) < 1)) { y = LAKE.level; want = smoothstep(1, 0.75, lake) } else if (wet < 0.05) { y = SEA_LEVEL; want = sea } else { y = terrainHeight(c.x + fwd.x * 8, c.z + fwd.z * 8); want = wet }
    if (Math.abs(y - level) > 0.6 && U.uReflOn.value > 0.02) want = 0; else level = Math.abs(y - level) > 0.6 ? y : damp(level, y, 6, Math.max(dt, 0.001))
    return c.y > level + 0.1 && c.y < level + 90 ? want : 0
  }
  return {
    update(dt: number) {
      camera.getWorldDirection(fwd)
      const w = WIDTH[useGame.getState().quality]
      gl.getDrawingBufferSize(size); U.uViewport.value.copy(size)
      const want = w ? choose(dt) : 0
      U.uReflOn.value = Math.abs(want - U.uReflOn.value) < 0.01 ? want : damp(U.uReflOn.value, want, 5, Math.max(dt, 0.004))
      if (U.uReflOn.value < 0.01) { U.uReflOn.value = 0; return }
      const h = Math.max(1, Math.round((w * size.y) / size.x)); if (target.width !== w || target.height !== h) target.setSize(w, h)

      // camera mirrored in the plane, looking at the mirrored target with its up vector flipped (image comes out left-right reversed)
      pos.copy(camera.position); pos.y = 2 * level - pos.y; look.copy(fwd); look.y = -look.y; up.set(0, 1, 0).applyQuaternion(camera.quaternion); up.y = -up.y
      cam.position.copy(pos); cam.up.copy(up); cam.lookAt(look.add(pos)); cam.near = camera.near; cam.far = camera.far; cam.updateMatrixWorld(); cam.projectionMatrix.copy(camera.projectionMatrix)
      // oblique near plane: nothing below the surface may leak in
      plane.normal.set(0, 1, 0); plane.constant = -(level + 0.02); plane.applyMatrix4(cam.matrixWorldInverse); clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
      const p = cam.projectionMatrix, e = p.elements; q.x = (Math.sign(clip.x) + e[8]) / e[0]; q.y = (Math.sign(clip.y) + e[9]) / e[5]; q.z = -1; q.w = (1 + e[10]) / e[14]
      clip.multiplyScalar(2 / clip.dot(q)); e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w; cam.projectionMatrixInverse.copy(p).invert()

      for (let i = 0; i < hidden.length; i++) { seen[i] = hidden[i].visible; hidden[i].visible = false }
      const on = U.uReflOn.value, auto = gl.shadowMap.autoUpdate, need = gl.shadowMap.needsUpdate, old = gl.getRenderTarget(), ac = gl.autoClear, alpha = gl.getClearAlpha(); gl.getClearColor(clear)
      U.uReflOn.value = 0; U.uRefl.value = null; gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = false
      gl.setRenderTarget(target); gl.autoClear = true; gl.render(scene, cam); gl.setRenderTarget(old)
      gl.autoClear = ac; gl.setClearColor(clear, alpha); gl.shadowMap.autoUpdate = auto; gl.shadowMap.needsUpdate = need
      U.uReflOn.value = on; U.uRefl.value = target.texture; U.uReflPlane.value = level
      for (let i = 0; i < hidden.length; i++) hidden[i].visible = seen[i]
    },
    dispose() { target.dispose(); U.uRefl.value = null; U.uReflOn.value = 0 },
  }
}
