import * as THREE from 'three'
import { loadTextureSet, type TextureSet, type TextureSetName } from '@/core/assets'
import { useGame } from '@/core/store'

type Res = '4k' | '2k'
/** Attach a texture set to a material once it has streamed in; until then the flat manifest colour shows. */
export function useSet(mat: THREE.MeshStandardMaterial, name: TextureSetName, o: { metres?: THREE.IUniform<number>; normal?: number; res?: Res; flat?: string } = {}, then?: (s: TextureSet) => void) {
  if (o.flat) mat.color.set(o.flat)
  loadTextureSet(name, o.res ?? useGame.getState().textureRes).then((s) => {
    if (s.map) { mat.map = s.map; mat.color.set('#ffffff') } else mat.color.set(s.color)
    if (s.normalMap) { mat.normalMap = s.normalMap; mat.normalScale.setScalar(o.normal ?? 1) }
    if (s.ormMap) { mat.roughnessMap = s.ormMap; mat.roughness = 1; mat.metalness = 1 } else mat.roughness = s.roughness
    if (s.emissiveMap) mat.emissiveMap = s.emissiveMap
    if (o.metres) o.metres.value = s.metres
    then?.(s)
    mat.needsUpdate = true
  })
}
