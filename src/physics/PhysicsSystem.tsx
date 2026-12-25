import { useEffect } from 'react'
import { clock, registerSystem } from '@/core/loop'
import { physics } from './index'

/** Steps the simulation at the fixed rate and publishes interpolated poses once a frame. */
export function PhysicsSystem() {
  useEffect(() => {
    const off = [registerSystem('fixed', (dt) => physics.step(dt)), registerSystem('post', () => physics.interpolate(clock.alpha), -100)]
    return () => off.forEach((f) => f())
  }, [])
  return null
}
