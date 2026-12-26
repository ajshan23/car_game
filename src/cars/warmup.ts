import * as THREE from 'three'
import { useGame } from '@/core/store'
import { tier } from '@/core/tier'
import type { CarAsset } from './carAsset'
import { CarVisual } from './CarVisual'
import { createCarMaterials } from './materials'

/**
 * Compiles every shader variant a session will need while the menu is still up: player, rival and traffic paint, and the
 * unskinned variant debris uses. The dummies are drawn far below the map for a second, then kept, because three.js throws a
 * program away with its last material.
 */
export class ShaderWarmup {
  private readonly root = new THREE.Group()
  private readonly cars: CarVisual[]
  private readonly loose: ReturnType<typeof createCarMaterials>
  private frames = 60
  constructor(scene: THREE.Scene, asset: CarAsset) {
    this.cars = [...(tier(useGame.getState().quality).live ? [{ rain: true, live: true }] : []), { rain: true }, {}].map((o) => {
      const v = new CarVisual(asset, 'warm-up', '#444444', o); v.setLod('lod1'); v.opaque.frustumCulled = v.glass.frustumCulled = false
      this.root.add(v.group); return v
    })
    this.loose = createCarMaterials(this.cars[0].uniforms)
    const m = new THREE.Mesh(asset.lod1.opaque, this.loose.opaque); m.castShadow = true; m.frustumCulled = false
    this.root.add(m); this.root.position.y = -900; this.root.name = 'shader-warm-up'; scene.add(this.root)
  }
  tick() { if (this.frames > 0 && --this.frames === 0) this.root.visible = false }
  dispose() { this.root.removeFromParent(); for (const c of this.cars) c.dispose(); this.loose.opaque.dispose(); this.loose.glass.dispose() }
}
