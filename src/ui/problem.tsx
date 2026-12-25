import './problem.css'
import { Component, useSyncExternalStore, type ReactNode } from 'react'
import { giveUp } from '@/core/device'
import { useGame } from '@/core/store'

export type Trouble = 'webgl' | 'context' | 'small' | 'physics' | 'crash'
const TEXT: Record<Trouble, [title: string, what: string]> = {
  webgl: ['This browser cannot draw the game', 'It needs WebGL 2. Update the browser, or turn on hardware acceleration in its settings.'],
  context: ['The graphics ran out of room', 'Close other tabs and apps, then start again. The picture will be simpler this time.'],
  small: ['This device is too small for the game', 'Even the simplest picture did not fit. Closing every other app may help; otherwise try a newer phone or a computer.'],
  physics: ['The game could not start', 'Part of it did not load. Check the connection and try again.'],
  crash: ['Something broke', 'Start again. If it keeps happening, use the simplest picture.'],
}
let now: Trouble | null = null
const heard = new Set<() => void>()
/** Say plainly that the game cannot go on; the first reason counts. Free of three.js and React state, so it works from anywhere. */
export function problem(t: Trouble, e?: unknown) { if (e) console.error(`[${t}]`, e); if (now) return; now = t; heard.forEach((f) => f()) }

export function Problem() {
  const t = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f) }, () => now, () => null)
  if (!t) return null
  const [title, what] = TEXT[t]
  return (
    <div className="problem" role="alertdialog" aria-labelledby="problem-title" aria-describedby="problem-what">
      <h1 id="problem-title">{title}</h1><p id="problem-what">{what}</p>
      <div>
        <button type="button" autoFocus onClick={() => location.reload()}>Start again</button>
        {(t === 'context' || t === 'crash') && <button type="button" onClick={() => { giveUp('low'); location.reload() }}>Use the simplest picture</button>}
      </div>
      {useGame.getState().quality !== 'low' && t === 'crash' && <small>Picture quality now: {useGame.getState().quality}</small>}
    </div>
  )
}

export class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(e: unknown) { problem('crash', e) }
  render() { return this.state.broken ? null : this.props.children }
}
export function canDraw(): boolean {
  try { const gl = document.createElement('canvas').getContext('webgl2'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return !!gl } catch { return false }
}
