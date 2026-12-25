import * as THREE from 'three'

/** One draw call whose instances are just ids; all other per-person data lives in a texture. */
export class InstanceList {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>
  private readonly ids: THREE.InstancedBufferAttribute
  private n = 0
  constructor(base: THREE.BufferGeometry, material: THREE.Material, readonly capacity: number, name: string, transparent = false) {
    const g = new THREE.InstancedBufferGeometry()
    g.index = base.index
    for (const k in base.attributes) g.setAttribute(k, base.attributes[k])
    this.ids = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity)), 1)
    this.ids.setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('aId', this.ids)
    g.instanceCount = 0
    this.mesh = new THREE.Mesh(g, material)
    this.mesh.name = name
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.mesh.visible = false
    if (transparent) this.mesh.renderOrder = 2
  }
  get count() { return this.n }
  begin() { this.n = 0 }
  push(id: number) { if (this.n < this.capacity) (this.ids.array as Float32Array)[this.n++] = id }
  end() {
    this.mesh.geometry.instanceCount = this.n
    this.mesh.visible = this.n > 0
    if (!this.n) return
    this.ids.clearUpdateRanges(); this.ids.addUpdateRange(0, this.n); this.ids.needsUpdate = true
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose() }
}
