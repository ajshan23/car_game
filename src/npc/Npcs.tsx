import { Crowd } from './crowd/Crowd'
import { HighwayTraffic } from './highway/HighwayTraffic'
import { Pedestrians } from './peds/Pedestrians'
import { TrafficSystem } from './traffic/TrafficSystem'

/** People and civilian traffic: spectators in the stands, pedestrians on the pavements, cars on the streets and on the highway. */
export function Npcs() {
  return (<><Crowd /><Pedestrians /><TrafficSystem /><HighwayTraffic /></>)
}
