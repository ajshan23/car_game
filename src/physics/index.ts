import type { PhysicsApi } from './api'
import { Simulation } from './simulation'
/**
 * The game's one simulation.
 *
 * Conventions the API types cannot say:
 * - Reverse in 'auto' and 'sequential': `gearRequest: -1` below 9 km/h, `gearRequest: 1` to drive on again. `throttle` always drives.
 * - `controls.shift` and `controls.gearRequest` stay pending until a fixed step consumes them; passing 0 or null never cancels one.
 * - Emitting 'ignition' switches a vehicle's engine on (starter, ~0.5 s) or off.
 * - `WheelState.camber` is negative when the top of the wheel leans towards the car, on both sides.
 */
export const physics: PhysicsApi = new Simulation()
