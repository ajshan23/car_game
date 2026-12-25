import { Crowd } from './crowd/Crowd'
import { Pedestrians } from './peds/Pedestrians'
import { TrafficSystem } from './traffic/TrafficSystem'

/** People and civilian traffic: spectators in the stands, pedestrians on the pavements, cars on the streets. */
export function Npcs() {
  return (<><Crowd /><Pedestrians /><TrafficSystem /></>)
}
