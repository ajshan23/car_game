import * as THREE from 'three'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { canWalkAcross, signalColor } from '@/core/signals'
import { useGame } from '@/core/store'
import type { PropKind, PropState } from '@/core/types'
import { cityMask, projectToCircuit, surfaceHeight } from '../layout'
import { brandMaterial, brandUv } from '../structures/brands'
import { PROPS, SIGNAL_POSTS } from '../plan/furniture'
import { LodField, type LodLevel } from '../kit/lod'
import type { Mesher } from '../kit/mesher'
import { patch } from '../kit/shader'
import { nightGlow, solid } from '../kit/solid'
import * as M from './models'
import { SIGN_CELLS, signAtlas } from './signs'

const part = (m: Mesher, material: THREE.Material, cast = true) => ({ geometry: m.build(), material, cast })
const q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), m4 = new THREE.Matrix4(), child = new THREE.Matrix4(), world = new THREE.Matrix4()

/** Lens of both head types. aState: 0 red, 1 amber, 2 green, 3 amber flash, 4 walk, 5 stop. */
function signalMaterial(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18 }), {
    key: 'signal', vpars: 'attribute float aState; varying float vState; varying vec2 vL;', vend: 'vState = aState; vL = uv;', pars: 'varying float vState; varying vec2 vL;',
    color: /* glsl */ `
float id = floor(vColor.a * 10. + .5), st = floor(vState + .5), on = 0.; vec3 hue = vec3(1., .03, .01);
if (id == 2.) hue = vec3(1., .42, .02); else if (id == 3.) hue = vec3(.02, 1., .45);
if (id < 4.) on = st == 3. ? (id == 2. ? step(.5, fract(uTime * 1.1)) : 0.) : (st == id - 1. ? 1. : 0.);
else {
  vec2 v = vL; float fig = 0.;
  if (id == 5.) { hue = vec3(1., .05, .02); on = st == 5. ? 1. : 0.;
    fig = max(step(length(v - vec2(0., .66)), .19), max(step(abs(v.x), .2) * step(abs(v.y - .15), .3), step(abs(abs(v.x) - .11), .08) * step(abs(v.y + .45), .34))); }
  else { hue = vec3(.05, 1., .5); on = st == 4. ? 1. : 0.; float leg = abs(abs(v.x + .02) - (.1 - v.y) * .42);
    fig = max(step(length(v - vec2(.06, .66)), .18), max(step(abs(v.x - .04), .17) * step(abs(v.y - .2), .27), max(step(leg, .1) * step(abs(v.y + .42), .36), step(abs(v.y - .2 - abs(v.x) * .3), .07) * step(abs(v.x), .42)))); }
  on *= fig; hue *= mix(1., fig, .85);
}
diffuseColor = vec4(hue * .05 + .004, 1.);
// LED clusters up close
float led = smoothstep(.75, .25, length(fract(vL * 6.) - .5) * 1.5); float nearF = 1. - smoothstep(.02, .12, fwidth(vL.x));
`,
    surface: 'totalEmissiveRadiance = hue * on * mix(1., .45 + 1.1 * led, nearF) * mix(7., 11., uNight);',
  })
}
function signMaterial(atlas: THREE.Texture): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.5, roughness: 0.45 }), {
    key: 'sign', vpars: 'attribute float aState; varying float vBack;',
    uv: `vBack = normal.z < 0. ? 1. : 0.; vec2 lu = vBack > .5 ? vec2(2. - uv.x, uv.y) : uv; SET_UV((vec2(mod(aState, 4.), floor(aState / 4.)) + mix(vec2(.012), vec2(.988), vec2(lu.x, 1. - lu.y))) / 4.)`,
    pars: 'varying float vBack;', color: 'if (vBack > .5) diffuseColor.rgb = vec3(.23);', surface: 'roughnessFactor = mix(roughnessFactor, .2, uWetness * .6);',
  })
}

/** Junctions flash amber while the circuit is closed to traffic. */
export const raceOn = () => { const g = useGame.getState(); return g.mode === 'race' && (g.phase === 'grid' || g.phase === 'racing' || g.phase === 'finished') }

interface Group { field: LodField; ids: number[] }
export function createProps() {
  const group = new THREE.Group(); group.name = 'props'
  const uni = solid(), glow = nightGlow(), signal = signalMaterial(), atlas = signAtlas(), plate = signMaterial(atlas)
  const lamp0 = M.lamp(0), lamp1 = M.lamp(1), h0 = M.signalHead(0), h1 = M.signalHead(1), w0 = M.walkHead()
  const L: Partial<Record<PropKind, LodLevel[]>> = {
    lamp: [{ to: 70, parts: [part(lamp0.body, uni), part(lamp0.glow, glow, false)] }, { to: 900, parts: [part(lamp1.body, uni), part(lamp1.glow, glow, false)] }],
    trafficlight: [{ to: 500, parts: [part(M.signalPole(), uni)] }],
    bench: [{ to: 160, parts: [part(M.bench(), uni)] }], bin: [{ to: 130, parts: [part(M.bin(), uni)] }], hydrant: [{ to: 120, parts: [part(M.hydrant(), uni)] }],
    bollard: [{ to: 40, parts: [part(M.bollard(0), uni)] }, { to: 180, parts: [part(M.bollard(1), uni, false)] }],
    mailbox: [{ to: 160, parts: [part(M.mailbox(), uni)] }], cafe_table: [{ to: 130, parts: [part(M.cafeTable(), uni)] }], cone: [{ to: 140, parts: [part(M.cone(), uni)] }], barrel: [{ to: 160, parts: [part(M.barrel(), uni)] }],
    tyrestack: [{ to: 28, parts: [part(M.tyreStack(0), uni)] }, { to: 90, parts: [part(M.tyreStack(1), uni)] }, { to: 420, parts: [part(M.tyreStack(2), uni, false)] }],
    sign: [{ to: 260, parts: [part(M.signPost(), uni), part(M.signPlate(), plate)] }],
  }
  const TALL: Partial<Record<PropKind, number>> = { lamp: 7.6, trafficlight: 9, sign: 2.7 }
  const groups = new Map<PropKind, Group>()
  const place = (state: PropState) => { p.set(state.x, state.y, state.z); q.set(state.qx, state.qy, state.qz, state.qw); return m4.compose(p, q, one) }
  for (const k of Object.keys(L) as PropKind[]) {
    const ids = PROPS.filter((o) => o.kind === k).map((o) => o.id)
    if (!ids.length) continue
    const r = TALL[k] ?? 1.4, field = new LodField(ids.length, L[k]!, () => r, { state: k === 'sign' })
    ids.forEach((id, i) => { const o = PROPS[id]; q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, o.yaw); p.set(o.x, surfaceHeight(o.x, o.z), o.z); field.set(i, m4.compose(p, q, one)); if (field.state) field.state[i] = id % SIGN_CELLS })
    groups.set(k, { field, ids }); group.add(field.group)
  }
  // signal hardware hangs off its pole's pose: mast, two overhead heads, one head at eye level, one pedestrian head
  const n = SIGNAL_POSTS.length
  const masts = new LodField(n, [{ to: 500, parts: [part(M.signalMast(), uni)] }], () => 10)
  const heads = new LodField(n * 3, [{ to: 60, parts: [part(h0.body, uni), part(h0.lens, signal, false)] }, { to: 600, parts: [part(h1.body, uni, false), part(h1.lens, signal, false)] }], () => 1, { state: true })
  const walks = new LodField(n, [{ to: 120, parts: [part(w0.body, uni), part(w0.lens, signal, false)] }], () => 1, { state: true })
  group.add(masts.group, heads.group, walks.group)
  const hang = (i: number, base: THREE.Matrix4) => {
    const post = SIGNAL_POSTS[i]
    masts.set(i, world.multiplyMatrices(base, child.makeScale(post.reach, 1, 1)))
    // over the inner lane at the tip, over the outer lane 3.5 m back, and on the pole
    const put = (k: number, x: number, y: number, z: number) => heads.set(i * 3 + k, world.multiplyMatrices(base, child.makeTranslation(x, y, z)))
    put(0, -post.reach + 0.05, M.MAST_Y + 0.05, 0.16); put(1, -post.reach + 3.55, M.MAST_Y + 0.03, 0.18); put(2, -0.02, 3.1, 0.24)
    walks.set(i, world.multiplyMatrices(base, child.makeRotationY(-Math.PI / 2).setPosition(-0.2, 2.45, 0)))
  }
  SIGNAL_POSTS.forEach((post, i) => { q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, post.yaw); p.set(post.x, surfaceHeight(post.x, post.z), post.z); hang(i, m4.compose(p, q, one)) })
  // race banners on every lamp the circuit passes in town, four designs in turn
  const dressed = PROPS.filter((o) => o.kind === 'lamp' && cityMask(o.x, o.z) > 0.9 && projectToCircuit(o.x, o.z).dist < 14).map((o) => o.id), DESIGNS = [0, 1, 6, 8]
  const banners = DESIGNS.map((d, k) => { const ids = dressed.filter((_, i) => i % DESIGNS.length === k), m = M.banner(brandUv(d)), field = new LodField(ids.length, [{ to: 260, parts: [part(m.body, uni), part(m.cloth, brandMaterial())] }], () => 7); ids.forEach((id, i) => { const o = PROPS[id]; q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, o.yaw); p.set(o.x, surfaceHeight(o.x, o.z), o.z); field.set(i, m4.compose(p, q, one)) }); group.add(field.group); return { field, ids } })
  const signalOf = new Map(SIGNAL_POSTS.map((o, i) => [o.prop, i]))
  const code = { red: 0, amber: 1, green: 2, flash: 3 } as const

  /** ids currently away from their original pose, so a reset can put them back */
  const displaced = new Set<number>()
  const follow = (state: PropState) => {
    const g = groups.get(state.kind); if (!g) return
    const base = place(state), i = lookup[state.id]
    g.field.set(i, base)
    if (state.kind === 'trafficlight') hang(signalOf.get(state.id)!, base)
    if (state.kind === 'lamp') for (const b of banners) { const k = b.ids.indexOf(state.id); if (k >= 0) b.field.set(k, base) }
  }
  const lookup = new Int32Array(PROPS.length); for (const g of groups.values()) g.ids.forEach((id, i) => { lookup[id] = i })
  const fields = [...[...groups.values()].map((g) => g.field), ...banners.map((b) => b.field), masts, heads, walks]
  const small = (['bench', 'bin', 'hydrant', 'bollard', 'mailbox', 'cafe_table', 'cone', 'barrel', 'tyrestack'] as PropKind[]).flatMap((k) => (groups.has(k) ? [groups.get(k)!.field.group] : []))
  return {
    group,
    /** knee-high furniture, left out of reflections */
    small,
    update(cam: THREE.Vector3) {
      const list = runtime.props
      for (let i = 0; i < list.length; i++) {
        const o = list[i]
        if (o.moved) { follow(o); displaced.add(o.id) } else if (displaced.size && displaced.has(o.id)) { follow(o); displaced.delete(o.id) }
      }
      const race = raceOn(), t = clock.time
      for (let i = 0; i < n; i++) {
        const o = SIGNAL_POSTS[i], c = code[signalColor(o.node, o.axis, t, race)], st = list[o.prop]?.moved ? 9 : c
        heads.state![i * 3] = heads.state![i * 3 + 1] = heads.state![i * 3 + 2] = st
        walks.state![i] = st === 9 ? 9 : race ? 9 : canWalkAcross(o.node, o.axis, t) ? 4 : 5
      }
      for (const f of fields) f.update(cam)
    },
    dispose() { for (const f of fields) f.dispose(); signal.dispose(); plate.dispose(); atlas.dispose() },
  }
}
