import { useState } from 'react'
import { wouldRebuild } from '@/core/budget'
import { device } from '@/core/device'
import { useGame, type GameStore } from '@/core/store'
import { setWeather } from '@/sky/weather'
import { Button, Choice, Hints, ON_OFF, Slider } from '../controls'
import { driving, useUi } from '../flow'
import { clockTime } from '../format'
import { useLayer } from '../nav'
import { textureResFor } from '../settings'
import { CONTROL_HELP, TOUCH_HELP } from '@/input/bindings'
import { DIFFICULTY, QUALITY, TRANSMISSION, WEATHER } from '../words'
import type { Transmission } from '@/core/types'

const SECTIONS = ['Driving', 'Race', 'City', 'Picture', 'Sound', 'Controls'] as const
type Section = (typeof SECTIONS)[number]
const PICTURE = { low: 'For phones and small laptops: 1K textures, simpler cars, a smaller crowd.', medium: 'With 2K textures.', high: 'With 4K textures. Needs a strong graphics card.', ultra: 'With 4K textures. Needs a strong graphics card.' } as const
const PICTURE_PHONE = { low: 'The lightest picture: no sun shadows, simpler cars. For older phones.', medium: 'Sun shadows, better cars, a sharper road and picture.', high: 'For the strongest phones only.', ultra: 'More than most phones can take.' } as const
const pct = (v: number) => `${Math.round(v * 100)}%`

/** "1 – 8" is a range, everything else a list of keys that do the same. */
const keyCaps = (keys: string) => keys.split(' ').map((k) => (k === '–' ? <span key={k} className="to">to</span> : <kbd key={k}>{k}</kbd>))

export function Settings() {
  const close = () => useUi.setState({ settings: false })
  const ref = useLayer(close), g = useGame(), pad = useUi((s) => s.pad), [at, setAt] = useState<Section>('Driving'), mid = driving(g.phase)
  const set = (p: Partial<GameStore>) => g.set(p)
  const assist = (k: keyof GameStore['assists']) => (v: boolean) => set({ assists: { ...g.assists, [k]: v } })
  const vol = (k: keyof GameStore['volume'], label: string) => <Slider key={k} label={label} min={0} max={1} step={0.05} value={g.volume[k]} format={pct} onChange={(v) => set({ volume: { ...g.volume, [k]: v } })} />
  const count = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }))
  return (
    <div className="screen settings" ref={ref} role="dialog" aria-label="Settings">
      <div className="settings-side">
        <h2>Settings</h2>
        {SECTIONS.map((s) => (
          <button key={s} type="button" data-nav="" data-first={s === 'Driving' || undefined} aria-pressed={at === s} className="tab" onFocus={() => setAt(s)} onClick={() => setAt(s)}>{s}</button>
        ))}
        <Button className="done" onClick={close}>Done</Button>
      </div>
      <div className="settings-body">
        {at === 'Driving' && <>
          <Choice label="Gearbox" note={TRANSMISSION[g.transmission].what} options={(Object.keys(TRANSMISSION) as Transmission[]).map((value) => ({ value, label: TRANSMISSION[value].name }))} value={g.transmission} onChange={(transmission) => set({ transmission, assists: { ...g.assists, autoClutch: transmission !== 'manual' } })} />
          <Choice label="Automatic clutch" note="Off: hold the clutch yourself for every shift and when you stop." options={ON_OFF} value={g.assists.autoClutch} onChange={assist('autoClutch')} />
          <Choice label="Anti-lock brakes" note="Keeps the wheels turning under hard braking so you can still steer." options={ON_OFF} value={g.assists.abs} onChange={assist('abs')} />
          <Choice label="Traction control" note="Cuts power when the driven wheels spin." options={ON_OFF} value={g.assists.tc} onChange={assist('tc')} />
          <Choice label="Stability control" note="Brakes single wheels to catch a slide." options={ON_OFF} value={g.assists.stability} onChange={assist('stability')} />
          <Choice label="Speed in" options={[{ value: 'kmh' as const, label: 'km/h' }, { value: 'mph' as const, label: 'mph' }]} value={g.units} onChange={(units) => set({ units })} />
        </>}
        {at === 'Race' && <>
          <Choice label="Laps" options={[1, 2, 3, 5, 10].map((value) => ({ value, label: String(value) }))} value={g.laps} onChange={(laps) => set({ laps })} />
          <Choice label="Rivals" options={count(0, 7)} value={g.rivals} onChange={(rivals) => set({ rivals })} />
          <Choice label="Rivals drive" note={DIFFICULTY.find((d) => d.value === g.difficulty)!.what} options={DIFFICULTY} value={g.difficulty} onChange={(difficulty) => set({ difficulty })} />
          {mid && <p className="note">Used from the next race on.</p>}
        </>}
        {at === 'City' && <>
          <Choice label="Weather" options={WEATHER} value={g.weather} onChange={(w) => setWeather(w, 4)} />
          <Slider label="Time of day" note={g.dynamicWeather ? 'Where the clock starts.' : undefined} min={0} max={23.5} step={0.5} value={g.timeOfDay} format={clockTime} onChange={(timeOfDay) => set({ timeOfDay })} />
          <Choice label="Changing weather" note="The clock runs and fronts move through while you drive." options={ON_OFF} value={g.dynamicWeather} onChange={(dynamicWeather) => set({ dynamicWeather })} />
          <Slider label="Traffic" note="In free roam and on the highway." min={0} max={1} step={0.1} value={g.trafficDensity} format={pct} onChange={(trafficDensity) => set({ trafficDensity })} />
        </>}
        {at === 'Picture' && <>
          <Choice label="Quality" note={(device.touch ? PICTURE_PHONE : PICTURE)[g.quality] + (wouldRebuild(g.quality) ? ' The city and cars change when you next open the game.' : '')} options={QUALITY} value={g.quality} onChange={(quality) => set({ quality, textureRes: textureResFor(quality) })} />
          <Choice label="Motion blur" options={ON_OFF} value={g.motionBlur} onChange={(motionBlur) => set({ motionBlur })} />
        </>}
        {at === 'Sound' && <>{vol('master', 'Everything')}{vol('engine', 'Engines')}{vol('effects', 'Tyres and impacts')}{vol('ambience', 'City and crowd')}{vol('music', 'Music')}</>}
        {at === 'Controls' && (device.touch
          ? <table className="keys"><tbody>{TOUCH_HELP.map(([what, how]) => <tr key={what}><td>{what}</td><td>{how}</td></tr>)}</tbody></table>
          : <table className="keys" tabIndex={0} data-nav=""><thead><tr><th>Action</th><th>Keyboard</th><th>Gamepad</th></tr></thead>
            <tbody>{CONTROL_HELP.map(([what, keys, button]) => <tr key={what}><td>{what}</td><td>{keyCaps(keys)}</td><td>{button}</td></tr>)}</tbody></table>)}
      </div>
      <Hints items={pad ? [['D-pad', 'Choose, change'], ['B', 'Done']] : [['↑ ↓', 'Choose'], ['← →', 'Change'], ['Esc', 'Done']]} />
    </div>
  )
}
