import * as THREE from 'three'
import type { CarVisual } from './CarVisual'

/**
 * Moving reflections for the player's car: a small cube map around it, one face a frame, so a full turn of the world arrives in a
 * tenth of a second for the price of a sixth of a cube map. The shader blends it over the sky environment in clear coat and chrome.
 */
export class LiveReflections {
  private readonly rt: THREE.WebGLCubeRenderTarget
  private readonly rig: THREE.CubeCamera
  private face = 0
  private filled = 0
  constructor(size: number, far: number) {
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
    this.rig = new THREE.CubeCamera(0.4, far, this.rt)
  }
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, vis: CarVisual) {
    const { rig } = this, a = vis.asset
    if (rig.coordinateSystem !== gl.coordinateSystem) { rig.coordinateSystem = gl.coordinateSystem; rig.updateCoordinateSystem() }
    rig.position.set(0, a.max.y * 0.75, 0).applyMatrix4(vis.group.matrixWorld); rig.updateMatrixWorld()
    const old = gl.getRenderTarget(), shadows = gl.shadowMap.autoUpdate, auto = gl.autoClear, shown = vis.group.visible, stats = gl.info.autoReset
    // the shadow maps of the main view are good enough; the car must not see itself
    gl.shadowMap.autoUpdate = false; vis.group.visible = false; gl.autoClear = true; gl.info.autoReset = false
    this.rt.texture.generateMipmaps = true
    gl.setRenderTarget(this.rt, this.face); gl.render(scene, rig.children[this.face] as THREE.PerspectiveCamera)
    gl.setRenderTarget(old); gl.shadowMap.autoUpdate = shadows; vis.group.visible = shown; gl.autoClear = auto; gl.info.autoReset = stats
    this.face = (this.face + 1) % 6; this.filled = Math.min(6, this.filled + 1)
    vis.uniforms.uLiveCube.value = this.rt.texture
    vis.uniforms.uLiveMix.value = this.filled < 6 ? 0 : 0.92
  }
  dispose() { this.rt.dispose() }
}

/** What the three mirrors show: one wide picture taken backwards from the cabin, drawn only while the driver can see them. */
export class RearView {
  private readonly rt = new THREE.WebGLRenderTarget(1024, 288, { type: THREE.HalfFloatType, generateMipmaps: false })
  private readonly cam = new THREE.PerspectiveCamera(24, 1024 / 288, 0.3, 420)
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, vis: CarVisual) {
    const { cam } = this, a = vis.asset, m = vis.uniforms.uMirror.value
    cam.position.set(0, a.max.y * 0.93, a.min.z * 0.25).applyMatrix4(vis.group.matrixWorld)
    cam.quaternion.copy(vis.group.quaternion).multiply(TILT); cam.updateMatrixWorld()
    const old = gl.getRenderTarget(), shadows = gl.shadowMap.autoUpdate, auto = gl.autoClear, shown = vis.group.visible, stats = gl.info.autoReset
    gl.shadowMap.autoUpdate = false; vis.group.visible = false; gl.autoClear = true; gl.info.autoReset = false
    vis.uniforms.uRear.value = null
    gl.setRenderTarget(this.rt); gl.render(scene, cam); gl.setRenderTarget(old)
    gl.shadowMap.autoUpdate = shadows; vis.group.visible = shown; gl.autoClear = auto; gl.info.autoReset = stats
    vis.uniforms.uRear.value = this.rt.texture
    for (let i = 0; i < 3; i++) m[i * 8 + 3] = 1
  }
  off(vis: CarVisual) { const m = vis.uniforms.uMirror.value; if (m[3] || m[11] || m[19]) m[3] = m[11] = m[19] = 0 }
  dispose() { this.rt.dispose() }
}
/** The car looks along +Z and a camera along -Z, so an unturned camera already looks back; tip it a little towards the road. */
const TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.035)
