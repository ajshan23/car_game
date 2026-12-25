import { useEffect, useState } from 'react'
import { CARS } from '@/cars/specs'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { HighwayState, RaceEntry } from '@/core/types'
import { Button } from '../controls'
import { endSession, restart } from '../flow'
import { distanceIn, distanceUnit, lapTime, runningTime, signed, speedIn, speedUnit, thousands } from '../format'
import { useLayer } from '../nav'

const PLACE = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth']

/** ms the finish shot has to itself; the end of a run is a wreck coming to rest, which takes less watching */
const FINISH_SHOT = 3600, LAST_CRASH = 2000

/** Appears after the finish shot has had its moment. Rivals still on track fill in as they arrive. */
export function Results({ delay }: { delay?: number }) {
  const highway = useGame((s) => s.mode === 'highway'), wait = delay ?? (highway ? LAST_CRASH : FINISH_SHOT)
  const [open, setOpen] = useState(wait === 0)
  // as it stood when the run ended, whatever the wreck still does behind this screen
  const [run] = useState(() => ({ ...runtime.highway }))
  useEffect(() => { if (wait === 0) return; const t = setTimeout(() => setOpen(true), wait); return () => clearTimeout(t) }, [wait])
  return !open ? null : highway ? <Run run={run} /> : <Table />
}
function Run({ run }: { run: HighwayState }) {
  const ref = useLayer(), units = useGame((s) => s.units)
  const facts: [string, string][] = [
    ['Distance', `${distanceIn(run.distance, units).toFixed(1)} ${distanceUnit(units)}`], ['Time', runningTime(run.time)], ['Top speed', `${Math.round(speedIn(run.topSpeed, units))} ${speedUnit(units)}`],
    ['Cars passed', thousands(run.passes)], ['Close passes', thousands(run.close)],
  ]
  return (
    <div className="screen results" ref={ref} role="dialog" aria-label="Results">
      <header><h2>The run is over</h2></header>
      <p className="run-score"><b>{thousands(run.score)}</b>{run.record ? <span data-record="">New best score</span> : run.best > 0 && <span>Best score {thousands(run.best)}</span>}</p>
      <dl className="run-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>
      <footer><Button first className="main" onClick={restart}>Drive again</Button><Button onClick={endSession}>Main menu</Button></footer>
    </div>
  )
}
function Table() {
  const ref = useLayer(), [, tick] = useState(0), laps = useGame((s) => s.laps)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t) }, [])
  const rows = runtime.race.entries, me = rows.find((e) => e.id === runtime.playerId), lead = rows[0]
  const best = Math.min(...rows.map((e) => e.bestLap || Infinity))
  const gap = (e: RaceEntry) => (!e.finished ? 'On track' : e === lead ? '' : signed(e.totalTime - lead.totalTime, 3))
  return (
    <div className="screen results" ref={ref} role="dialog" aria-label="Results">
      <header><h2>{me ? PLACE[me.position] ?? `${me.position}th` : 'Results'}</h2>{me && <p>{laps} {laps === 1 ? 'lap' : 'laps'} in <span className="mono">{lapTime(me.totalTime)}</span></p>}</header>
      <div className="results-table"><table>
        <thead><tr><th /><th>Driver</th><th>Car</th><th className="n">Best lap</th><th className="n">Time</th><th className="n">Gap</th></tr></thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} data-me={e.id === runtime.playerId || undefined}>
              <td className="pos">{e.position}</td><td className="who">{e.name}</td><td>{CARS[e.carId].maker} {CARS[e.carId].name}</td>
              <td className="n mono" data-best={e.bestLap === best || undefined}>{lapTime(e.bestLap)}</td><td className="n mono">{e.finished ? lapTime(e.totalTime) : ''}{e.penalty > 0 && <small> +{e.penalty} s</small>}</td><td className={e.finished ? 'n mono' : 'n'}>{gap(e)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <footer><Button first className="main" onClick={restart}>Race again</Button><Button onClick={endSession}>Main menu</Button></footer>
    </div>
  )
}
