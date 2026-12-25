/** The show around the circuit: start gantry, big screens, flags. */
import * as THREE from 'three'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { STANDS, STAND_BASE, STAND_ROW_DEPTH, STAND_ROW_RISE, surfaceHeight, terrainHeight } from '../layout'
import { GANTRY, SCREENS } from '../plan/furniture'
import { PIER } from '../plan/buildings'
import { Mesher } from '../kit/mesher'
import { patch } from '../kit/shader'
import { matte, metal, solid } from '../kit/solid'
import { brandAtlas, brandMaterial, brandUv } from './brands'

/** Square lattice truss between two points along local X, centre line at (y, z). */
function trussX(m: Mesher, x0: number, x1: number, y: number, z: number, s: number, r = 0.035) {
  for (const a of [-s, s]) for (const b of [-s, s]) m.bar(x0, y + a, z + b, x1, y + a, z + b, r, 6)
  const n = Math.round((x1 - x0) / (s * 2)); for (let i = 0; i < n; i++) { const a = x0 + ((x1 - x0) * i) / n, b = x0 + ((x1 - x0) * (i + 1)) / n, f = i % 2 ? 1 : -1; for (const e of [-s, s]) { m.bar(a, y - s * f, z + e, b, y + s * f, z + e, r * 0.55, 4); m.bar(a, y + e, z - s * f, b, y + e, z + s * f, r * 0.55, 4) } }
}
function trussY(m: Mesher, x: number, z: number, y0: number, y1: number, s: number, r = 0.035) {
  for (const a of [-s, s]) for (const b of [-s, s]) m.bar(x + a, y0, z + b, x + a, y1, z + b, r, 6)
  const n = Math.round((y1 - y0) / (s * 2)); for (let i = 0; i < n; i++) { const a = y0 + ((y1 - y0) * i) / n, b = y0 + ((y1 - y0) * (i + 1)) / n, f = i % 2 ? 1 : -1; for (const e of [-s, s]) { m.bar(x - s * f, a, z + e, x + s * f, b, z + e, r * 0.55, 4); m.bar(x + e, a, z - s * f, x + e, b, z + s * f, r * 0.55, 4) } }
}
const LIGHTS = 5
function createGantry(group: THREE.Group) {
  const m = new Mesher(), b = new Mesher(), { half, height: H } = GANTRY
  const y0 = 0.15; for (const q of [m, b]) q.frame(GANTRY.x, 0, GANTRY.z, GANTRY.yaw)
  m.tint(0.55, 0.55, 0.57, metal(0.35)); for (const e of [-1, 1]) { trussY(m, e * half, 0, y0, H + 0.35, 0.28, 0.04); m.tint(0.2, 0.2, 0.2, matte(0.8)); m.box(e * half - 0.42, y0, -0.42, e * half + 0.42, y0 + 0.1, 0.42); m.tint(0.55, 0.55, 0.57, metal(0.35)) }
  trussX(m, -half - 0.28, half + 0.28, H, 0, 0.32, 0.04)
  // boards on both faces: event name in the middle, sponsors either side, chequers along the bottom
  const face = (z: number, s: 1 | -1) => {
    const put = (x0: number, x1: number, y0_: number, y1_: number, k: number) => { const [u0, v0, u1, v1] = brandUv(k); b.tint(1, 1, 1, 1); s > 0 ? b.quad(x0, y0_, z, x1, y0_, z, x1, y1_, z, x0, y1_, z, u0, v0, u1, v1) : b.quad(x1, y0_, z, x0, y0_, z, x0, y1_, z, x1, y1_, z, u0, v0, u1, v1) }
    put(-5.2, 5.2, H + 0.4, H + 1.7, 0); put(-half, -5.25, H + 0.4, H + 1.0, 2); put(-half, -5.25, H + 1.05, H + 1.7, 5); put(5.25, half, H + 0.4, H + 1.0, 3); put(5.25, half, H + 1.05, H + 1.7, 11)
    for (let i = 0; i < 46; i++) for (let j = 0; j < 2; j++) { const w = (half * 2) / 46, x = -half + i * w; (i + j) % 2 ? m.tint(0.72, 0.71, 0.68, matte(0.5)) : m.tint(0.01, 0.01, 0.01, matte(0.5)); s > 0 ? m.quad(x, H - 0.76 + j * 0.2, z, x + w, H - 0.76 + j * 0.2, z, x + w, H - 0.56 + j * 0.2, z, x, H - 0.56 + j * 0.2, z) : m.quad(x + w, H - 0.76 + j * 0.2, z, x, H - 0.76 + j * 0.2, z, x, H - 0.56 + j * 0.2, z, x + w, H - 0.56 + j * 0.2, z) }
  }
  face(0.42, 1); face(-0.42, -1)
  // light boards face the grid, which waits behind the line (local -Z)
  m.tint(0.006, 0.006, 0.007, matte(0.6)); const lx = (i: number) => (i - (LIGHTS - 1) / 2) * 1.15
  for (let i = 0; i < LIGHTS; i++) { m.box(lx(i) - 0.36, H - 2.3, -0.62, lx(i) + 0.36, H - 0.8, -0.42, ''); m.tint(0.3, 0.3, 0.31, metal(0.4)); m.bar(lx(i), H - 0.82, -0.5, lx(i), H - 0.3, -0.4, 0.025, 5); m.tint(0.006, 0.006, 0.007, matte(0.6)) }
  const lamps = new Mesher().frame(GANTRY.x, 0, GANTRY.z, GANTRY.yaw)
  for (let i = 0; i < LIGHTS; i++) for (let r = 0; r < 2; r++) { lamps.tint(1, 1, 1, i / 10); const y = H - 1.2 - r * 0.66, seg = 24, c = lamps.vert(lx(i), y, -0.65, 0, 0, -1, 0, 0), k = lamps.verts; for (let j = 0; j <= seg; j++) { const a = (j / seg) * 6.2832; lamps.vert(lx(i) + Math.cos(a) * 0.25, y + Math.sin(a) * 0.25, -0.628, Math.cos(a) * 0.3, Math.sin(a) * 0.3, -0.95, Math.cos(a), Math.sin(a)) } for (let j = 0; j < seg; j++) lamps.face(c, k + j + 1, k + j) }
  const lit = { value: 0 }, green = { value: 0 }
  const lm = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2 }), { key: 'start-lights', uniforms: { uLit: lit, uGreen: green }, vpars: 'varying vec2 vL;', vend: 'vL = uv;', pars: 'uniform float uLit, uGreen; varying vec2 vL;', color: 'float col_ = floor(vColor.a * 10. + .5), on_ = step(col_ + .5, uLit); vec3 hue = mix(vec3(1., .02, .008), vec3(.02, 1., .3), uGreen); on_ = max(on_, uGreen); diffuseColor = vec4(hue * .04 + .004, 1.); float led = smoothstep(.75, .2, length(fract(vL * 7.) - .5) * 1.5);', surface: 'totalEmissiveRadiance = hue * on_ * (.4 + led) * 12.;' })
  for (const [q, mat, cast] of [[m, solid(), true], [b, brandMaterial(), true], [lamps, lm, false]] as const) { const o = new THREE.Mesh(q.build(), mat); o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o) }
  let shown = -1, goAt = -10
  return {
    update() { // countdown 4…1 adds red columns; zero turns them all off and green flashes for two seconds
      const n = runtime.race.countdown
      if (n !== shown) { if (n === 0 && shown > 0) goAt = clock.time; shown = n }
      lit.value = n > 0 ? Math.min(LIGHTS, LIGHTS + 1 - n) : 0; green.value = clock.time - goAt < 2 && clock.time >= goAt ? 1 : 0
    },
    dispose() { lm.dispose() },
  }
}

/** Broadcast graphics on the big screens: order of the race when there is one, the event's title otherwise. */
function createScreens(group: THREE.Group) {
  const W = 640, H = 360, c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!, t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  const F = '"Archivo Variable", "Helvetica Neue", Arial, sans-serif', clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s)
  const draw = (page: number) => {
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0b1624'); bg.addColorStop(1, '#1c2c45'); g.fillStyle = bg; g.fillRect(0, 0, W, H)
    g.fillStyle = '#ff4d12'; g.fillRect(0, 0, W, 8); g.textBaseline = 'middle'; const list = runtime.race.entries
    if (list.length > 1 && page % 4 !== 3) {
      g.textAlign = 'left'; g.fillStyle = '#f2efe8'; g.font = `800 34px ${F}`; g.fillText(`LAP ${Math.max(1, Math.min(runtime.race.laps, (list.find((e) => e.position === 1)?.lap ?? 0) + 1))} / ${runtime.race.laps}`, 28, 42)
      for (const e of list) { const y = 88 + (e.position - 1) * 46; if (y > H - 20) continue; g.fillStyle = e.id === runtime.playerId ? '#ff4d12' : e.position % 2 ? '#16273d' : '#12202f'; g.fillRect(24, y - 19, W - 48, 40); g.fillStyle = '#f2efe8'; g.font = `800 26px ${F}`; g.textAlign = 'right'; g.fillText(`${e.position}`, 66, y + 2); g.textAlign = 'left'; g.font = `600 26px ${F}`; g.fillText(clip(e.name.toUpperCase(), 18), 86, y + 2); g.textAlign = 'right'; g.fillText(e.position === 1 ? 'LEADER' : `+${Math.max(0, e.gap).toFixed(1)}`, W - 40, y + 2) }
    } else { g.textAlign = 'center'; g.fillStyle = '#f2efe8'; g.font = `800 78px ${F}`; g.fillText('APEX CITY', W / 2, 140); g.fillStyle = '#ff4d12'; g.font = `700 44px ${F}`; g.fillText('GRAND PRIX', W / 2, 208); g.fillStyle = '#9fb2c8'; g.font = `600 24px ${F}`; g.fillText('HARBOUR STREET CIRCUIT   3.587 KM', W / 2, 270); for (let i = 0; i < 32; i++) { g.fillStyle = i % 2 ? '#f2efe8' : '#0b1624'; g.fillRect(i * 20, H - 28, 20, 14); g.fillStyle = i % 2 ? '#0b1624' : '#f2efe8'; g.fillRect(i * 20, H - 14, 20, 14) } }
    t.needsUpdate = true
  }
  draw(0)
  const frame = new Mesher(), face = new Mesher()
  for (const s of SCREENS) {
    const w = s.w / 2, h = s.h / 2; frame.frame(s.x, s.y, s.z, s.yaw); frame.tint(0.02, 0.02, 0.022, metal(0.5)); frame.box(-w - 0.25, -h - 0.25, -0.35, w + 0.25, h + 0.25, -0.02, '')
    face.frame(s.x, s.y, s.z, s.yaw); face.tint(1); face.quad(-w, -h, 0, w, -h, 0, w, h, 0, -w, h, 0)
    if (s.mount === 'mast') { frame.tint(0.5, 0.5, 0.52, metal(0.4)); for (const e of [-1, 1]) { trussY(frame, e * s.w * 0.36, -0.7, 0.15 - s.y, h + 0.8, 0.28, 0.045); frame.tint(0.45, 0.44, 0.42, matte(0.9)); frame.box(e * s.w * 0.36 - 0.8, 0.1 - s.y, -1.5, e * s.w * 0.36 + 0.8, 0.65 - s.y, 0.1); frame.tint(0.5, 0.5, 0.52, metal(0.4)) } trussX(frame, -w, w, h + 0.5, -0.7, 0.24) }
  }
  const mat = patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.35 }), { key: 'screen', vpars: 'varying vec2 vS;', vend: 'vS = uv;', pars: 'varying vec2 vS;', color: 'vec3 pic = diffuseColor.rgb; diffuseColor.rgb = vec3(.01); vec2 lp = vS * vec2(384., 216.); vec2 lc = abs(fract(lp) - .5); float led_ = mix(1., 1.35 * smoothstep(.5, .3, max(lc.x, lc.y)), smoothstep(.6, .25, fwidth(lp.x)));', surface: 'totalEmissiveRadiance = pic * led_ * mix(3.2, 1.7, smoothstep(.2, .6, uNight));' })
  const a = new THREE.Mesh(frame.build(), solid()), b = new THREE.Mesh(face.build(), mat); a.castShadow = true; for (const o of [a, b]) { o.matrixAutoUpdate = false; group.add(o) }
  let last = -1
  return { update() { const p = Math.floor(clock.real / 1.5); if (p !== last) { last = p; draw(p) } }, dispose() { mat.dispose(); t.dispose() } }
}

/** Flags and feather banners. Cloth is displaced in the vertex shader from wind speed and direction. */
function createFlags(group: THREE.Group) {
  const poles = new Mesher(), cloth = new Mesher(), at: { x: number; y: number; z: number; h: number; w: number; d: number; k: number }[] = []
  for (const s of STANDS) { const g = terrainHeight(s.x, s.z), c = Math.cos(s.yaw), n = Math.sin(s.yaw), roofed = s.rows >= 12, count = roofed ? 5 : 4, top = g + STAND_BASE + (s.rows - 1) * STAND_ROW_RISE; for (let i = 0; i < count; i++) { const lx = -s.length / 2 + 1 + ((s.length - 2) * i) / (count - 1), lz = -s.rows * STAND_ROW_DEPTH - (roofed ? 0.9 : 0.4); at.push({ x: s.x + lx * c + lz * n, y: roofed ? top + 5.2 : top + 0.6, z: s.z - lx * n + lz * c, h: 3.6, w: 2.1, d: 1.25, k: i + s.id }) } }
  for (let x = -424; x < 490; x += 48) if (Math.abs(x - PIER.x) > 14) at.push({ x: x + 8, y: 0.15, z: 441.4, h: 8, w: 2.6, d: 1.6, k: Math.round(x) })
  for (const [x, z] of [[-3, 446.5 - 1.8], [58, 402.4], [22, 402.4]] as const) at.push({ x, y: surfaceHeight(x, z), z, h: 7, w: 2.4, d: 1.5, k: Math.round(x) })
  for (const f of at) {
    poles.frame(f.x, f.y, f.z); poles.tint(0.62, 0.62, 0.62, metal(0.35)); poles.cyl(0, 0, 0, f.h, 0.045, 0.028, 8); poles.tint(0.7, 0.55, 0.2, metal(0.25)); poles.cyl(0, 0, f.h, f.h + 0.09, 0.05, 0.02, 8)
    // the square emblem at the left of each brand panel; colour alpha = position along the cloth
    const [u0, v0, , v1] = brandUv(f.k * 3 + 1), u1 = u0 + 0.078, N = 12, M = 4, base = cloth.verts; cloth.frame(f.x, f.y + f.h - 0.08, f.z)
    for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) { const t = i / N; cloth.tint(1, 1, 1, t); cloth.vert(t * f.w, -(j / M) * f.d, 0, 0, 0, 1, u0 + (u1 - u0) * t, v1 + (v0 - v1) * (j / M)) }
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const a = base + j * (N + 1) + i; cloth.face(a, a + N + 1, a + N + 2); cloth.face(a, a + N + 2, a + 1) }
  }
  const g = cloth.build(), anchor = new Float32Array(g.attributes.position.count * 3); { let v = 0; for (const f of at) for (let i = 0; i < 65; i++, v++) { anchor[v * 3] = f.x; anchor[v * 3 + 1] = f.y + f.h - 0.08; anchor[v * 3 + 2] = f.z } } g.setAttribute('aAnchor', new THREE.BufferAttribute(anchor, 3))
  const mat = patch(new THREE.MeshStandardMaterial({ map: brandAtlas(), vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }), {
    key: 'flag', vpars: 'attribute vec3 aAnchor; varying float vFold;',
    begin: /* glsl */ `
{ vec3 l = transformed - aAnchor; float sp = length(uWind), t = color.a, ph = aAnchor.x * .7 + aAnchor.z; vec2 d = sp > .05 ? uWind / sp : vec2(1., 0.);
  float lift = smoothstep(0., 5., sp), wv = uTime * (2. + sp * .8) + ph, a = (.05 + .035 * min(sp, 9.)) * t;
  float s = sin(l.x * 3.2 - wv) * a + sin(l.x * 6.1 - wv * 1.7 + l.y * 1.4) * a * .4;
  float drop = (1. - lift) * 1.2; float reach = l.x * mix(.35, .985, lift);
  transformed = aAnchor + vec3(d.x * reach - d.y * s, l.y - l.x * drop + sin(l.x * 2.4 - wv * .8) * a * .3, d.y * reach + d.x * s);
  vFold = cos(l.x * 3.2 - wv) * 3.2 * a; }`,
    vnormal: '{ vec2 d_ = length(uWind) > .05 ? normalize(uWind) : vec2(1., 0.); objectNormal = vec3(-d_.y, 0., d_.x); }',
    pars: 'varying float vFold;', color: 'diffuseColor.a = 1.;',
    surface: '{ vec3 al = normalize(dFdx(vViewPosition)); normal = normalize(normal + al * vFold * .8); } diffuseColor.rgb *= mix(1., .7, uWetness);',
    output: '#if NUM_DIR_LIGHTS > 0\n outgoingLight += diffuseColor.rgb * directionalLights[0].color * saturate(-dot(normal, directionalLights[0].direction)) * .12;\n#endif',
  })
  const a = new THREE.Mesh(poles.build(), solid()), b = new THREE.Mesh(g, mat); a.castShadow = true; b.frustumCulled = false; for (const o of [a, b]) { o.matrixAutoUpdate = false; group.add(o) }
  return { dispose() { mat.dispose() } }
}
export function createRaceday() {
  const group = new THREE.Group(); group.name = 'raceday'
  const gantry = createGantry(group), screens = createScreens(group), flags = createFlags(group)
  return { group, update() { gantry.update(); screens.update() }, dispose() { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); gantry.dispose(); screens.dispose(); flags.dispose() } }
}
