import { MOTION, type CarVisual } from '@/cars/CarVisual'
import { P, PANELS } from '@/cars/parts'
import type { VehicleState } from '@/core/types'
import { HOOD_CATCH, PANEL_LOOSE, PANEL_OFF, type CrashState } from './model'

/** Spring state of every panel's hinge: [offset xyz, angle xyz] and velocity of the free angle. */
export interface PanelRig { angle: Float32Array; rate: Float32Array; side: number }
export const createRig = (): PanelRig => ({ angle: new Float32Array(PANELS.length), rate: new Float32Array(PANELS.length), side: 1 })

const h = (i: number, k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }

/** Pose loosened panels: bent out of line at rest, and swinging on what is left of the hinge in the airflow. */
export function swingPanels(v: VehicleState, vis: CarVisual, c: CrashState, r: PanelRig, dt: number, time: number) {
  const m = vis.motion, s = Math.abs(v.speed), wind = Math.min(1.6, (s * s) / 900), flutter = Math.min(1, s / 25)
  for (let i = 0; i < PANELS.length; i++) {
    const n = PANELS[i], part = P[n], o = part * MOTION, st = c.stress[i]
    if (c.panel[i] === PANEL_OFF || st < 0.08 || !vis.asset.parts[part].present) continue
    const loose = c.panel[i] === PANEL_LOOSE, gap = Math.min(1, st), L = n.endsWith('_L') || (!n.endsWith('_R') && r.side > 0) ? 1 : -1
    // hinge spring: airflow and body motion push, gravity and friction bring it back
    let target = 0, stiff = 60, damp = 5
    const org = vis.asset.parts[part].origin, box = vis.asset.parts[part], hingeBehind = org.z < (box.min.z + box.max.z) / 2
    if (loose) {
      if (n === 'Hood' && st < HOOD_CATCH) { target = 0.035 + wind * 0.012; stiff = 120; damp = 14 }
      else if (n === 'Hood') { target = 0.06 + wind * (hingeBehind ? 0.85 : 0.16); stiff = 26; damp = 3.2 }
      else if (n.startsWith('Door')) { target = Math.max(0.05, 0.22 - wind * 0.15 + v.latG * L * 0.35 - v.longG * 0.3); stiff = 14; damp = 2.4 }
      else { target = 0.05 + 0.06 * gap + wind * 0.05; stiff = 90; damp = 6 }
      const shake = n === 'Hood' && st < HOOD_CATCH ? 0.15 : 1
      target += (Math.sin(time * 23 + i * 2.1) * 0.05 + Math.sin(time * 41 + i) * 0.025) * flutter * shake
    }
    r.rate[i] += (stiff * (target - r.angle[i]) - damp * r.rate[i]) * dt
    r.angle[i] = Math.max(-0.02, Math.min(1.25, r.angle[i] + r.rate[i] * dt))
    const a = r.angle[i], k = 0.012 * gap
    m[o] = h(i, 1) * k; m[o + 1] = h(i, 2) * k * 0.7; m[o + 2] = h(i, 3) * k
    m[o + 3] = h(i, 4) * k; m[o + 4] = h(i, 5) * k; m[o + 5] = h(i, 6) * k
    if (!loose) continue
    if (n === 'Hood') m[o + 3] += hingeBehind ? -a : a
    else if (n.startsWith('Door')) m[o + 4] += -L * a
    else if (n.startsWith('Mirror')) m[o + 4] += L * a * 4
    else if (n === 'Wing') { m[o + 5] += L * a * 1.4; m[o + 3] += -a * 0.8 }
    else if (n.startsWith('Skirt')) { m[o + 5] += L * a * 1.5; m[o + 1] -= 0.02 * gap }
    // covers hang from one corner and drag
    else { m[o + 5] += r.side * a * 0.9; m[o + 1] -= 0.02 + 0.05 * gap; m[o + 3] += (n === 'Bumper_F' || n === 'Splitter' ? 1 : -1) * a * 0.7 }
  }
}
