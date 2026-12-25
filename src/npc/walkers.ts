/** What the traffic brain needs to know about people on foot. Written by the pedestrian simulation, read by drivers. */
export interface Walkers { count: number; x: Float32Array; z: Float32Array; vx: Float32Array; vz: Float32Array; onRoad: Uint8Array }
export const createWalkers = (n: number): Walkers => ({ count: 0, x: new Float32Array(n), z: new Float32Array(n), vx: new Float32Array(n), vz: new Float32Array(n), onRoad: new Uint8Array(n) })
