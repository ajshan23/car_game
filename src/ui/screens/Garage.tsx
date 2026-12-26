import { useEffect, useState, type PointerEvent } from 'react'
import { peekCar } from '@/cars/carAsset'
import { SUPERCARS, SUPERCAR_IDS } from '@/cars/specs'
import { orbitBy, orbitZoom } from '@/camera/orbit'
import { touch } from '@/core/device'
import { registerSystem } from '@/core/loop'
import { useGame } from '@/core/store'
import type { CarSpec, SuperCarId, Transmission } from '@/core/types'
import { Button, Choice, Hints, click } from '../controls'
import { leaveGarage, startSession, useUi } from '../flow'
import { ENGINE_NAME, engineFigures } from '../format'
import { useLayer } from '../nav'
import { turntable } from '../touch/turntable'
import { TRANSMISSION } from '../words'

const GEARBOXES = (Object.keys(TRANSMISSION) as Transmission[]).map((value) => ({ value, label: TRANSMISSION[value].name }))

export function Garage() {
  const ref = useLayer(leaveGarage), g = useGame(), pad = useUi((s) => s.pad), spec = SUPERCARS[g.carId]
  const pick = (id: SuperCarId) => { if (id !== g.carId) g.set({ carId: id, paint: SUPERCARS[id].paints[0].color }) }
  // a phone fetches the other cars while the menu is up, and may not be done yet
  const [here, setHere] = useState(true)
  useEffect(() => registerSystem('ui', () => setHere(peekCar(useGame.getState().carId) !== null)), [])
  const drag = (e: PointerEvent) => { if (e.buttons & 1) orbitBy(e.movementX * 0.006, e.movementY * 0.004) }
  useEffect(() => registerSystem('input', () => {
    const p = navigator.getGamepads?.().find((q) => q?.connected)
    if (!p) return
    const x = p.axes[2] ?? 0, y = p.axes[3] ?? 0
    if (Math.hypot(x, y) > 0.18) orbitBy(x * 0.035, y * 0.02)
  }), [])
  return (
    <div className="screen garage" ref={ref}>
      <div className="turntable" {...(touch ? turntable : { onPointerMove: drag, onPointerDown: (e: PointerEvent) => e.currentTarget.setPointerCapture(e.pointerId) })} onWheel={(e) => orbitZoom(e.deltaY * 0.0008)} aria-hidden />
      <section className="garage-cars" aria-label="Car">
        <h2>Garage</h2>
        {SUPERCAR_IDS.map((id) => {
          const c = SUPERCARS[id], on = id === g.carId
          return (
            <button key={id} type="button" data-nav="" data-first={on || undefined} aria-pressed={on} className="car-pick" onFocus={() => pick(id)} onClick={() => { click(); pick(id) }}>
              <small>{c.maker}</small><b>{c.name}</b>
            </button>
          )
        })}
        <p className="car-line" role="status">{here ? spec.tagline : 'Loading this car'}</p>
      </section>
      <Sheet spec={spec} />
      <section className="garage-foot">
        <div className="paints" role="group" aria-label="Paint">
          {spec.paints.map((p) => (
            <button key={p.color} type="button" data-nav="" aria-pressed={p.color === g.paint} aria-label={p.name} className="paint" style={{ '--paint': p.color } as React.CSSProperties} onClick={() => { click(); g.set({ paint: p.color }) }} />
          ))}
          <span className="paint-name">{spec.paints.find((p) => p.color === g.paint)?.name ?? 'Custom'}</span>
        </div>
        <div className="gearbox">
          <Choice label="Gearbox" options={GEARBOXES} value={g.transmission} onChange={(transmission) => g.set({ transmission, assists: { ...g.assists, autoClutch: transmission !== 'manual' } })} />
          <p>{TRANSMISSION[g.transmission].what}</p>
        </div>
        <div className="garage-go">
          <Button onClick={leaveGarage}>Back</Button>
          <Button className="main" onClick={() => startSession('race')}>Race</Button>
        </div>
      </section>
      <Hints items={pad ? [['Right stick', 'Turn'], ['A', 'Select'], ['B', 'Back']] : [['Drag', 'Turn'], ['Enter', 'Select'], ['Esc', 'Back']]} />
    </div>
  )
}

function Sheet({ spec }: { spec: CarSpec }) {
  const units = useGame((s) => s.units), f = engineFigures(spec), top = units === 'kmh' ? `${spec.targets.topSpeedKmh} km/h` : `${Math.round(spec.targets.topSpeedKmh / 1.609)} mph`
  const rows: [string, string][] = [
    ['Power', `${Math.round(f.total)} PS`],
    ['Torque', `${Math.round(f.torque.nm)} Nm at ${f.torque.rpm.toLocaleString('en')}`],
    ['Weight', `${spec.mass.toLocaleString('en')} kg, ${Math.round(spec.frontWeight * 100)}% front`],
    ['0 to 100 km/h', `${spec.targets.zeroTo100.toFixed(1)} s`],
    ['Top speed', top],
    ['100 to 0 km/h', `${spec.targets.brake100to0m} m`],
    ['Gears', `${spec.gearbox.ratios.length} speed, ${spec.drive === 'awd' ? 'all-wheel drive' : 'rear drive'}`],
  ]
  return (
    <section className="sheet" aria-label="Specification">
      <h3>{ENGINE_NAME[spec.engine.layout]}</h3>
      <PowerCurve spec={spec} />
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </section>
  )
}

/** Power and torque against engine speed, all three cars on the same scales. The red zone is the kerb from the rev counter. */
function PowerCurve({ spec }: { spec: CarSpec }) {
  const W = 320, H = 132, L = 2, R = W - 2, B = H - 18, f = engineFigures(spec), max = 10000
  const x = (rpm: number) => L + (rpm / max) * (R - L), y = (v: number) => B - (v / 880) * (B - 6)
  const path = (k: 'ps' | 'nm') => f.curve.map((p, i) => `${i ? 'L' : 'M'}${x(p.rpm).toFixed(1)} ${y(p[k]).toFixed(1)}`).join('')
  const red = spec.engine.redline, blocks: number[] = []
  for (let r = red; r < max; r += 200) blocks.push(r)
  const tag = (rpm: number) => f.curve.reduce((a, b) => (Math.abs(b.rpm - rpm) < Math.abs(a.rpm - rpm) ? b : a))
  const end = tag(red * 0.97), low = tag(3200)
  return (
    <svg className="curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Peak power ${Math.round(f.power.ps)} PS at ${f.power.rpm} rpm, peak torque ${Math.round(f.torque.nm)} Nm at ${f.torque.rpm} rpm`}>
      <line x1={L} x2={R} y1={B} y2={B} className="axis" />
      {[2, 4, 6, 8, 10].map((k) => <text key={k} x={Math.min(x(k * 1000), R - 6)} y={H - 4} textAnchor="middle">{k}</text>)}
      <text x={L} y={H - 4}>rpm ×1000</text>
      {blocks.map((r, i) => <rect key={r} x={x(r)} y={B - 3} width={Math.max(0, x(Math.min(max, r + 200)) - x(r) - 0.4)} height={5} className={i % 2 ? 'chalk' : 'kerb'} />)}
      <path d={path('nm')} className="nm" /><path d={path('ps')} className="ps" />
      <text x={x(end.rpm)} y={y(end.ps) - 6} textAnchor="end" className="ps-tag">PS</text>
      <text x={x(low.rpm)} y={y(low.nm) - 6} textAnchor="end" className="nm-tag">Nm</text>
    </svg>
  )
}
