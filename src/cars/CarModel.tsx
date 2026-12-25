import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { CarId } from '@/core/types'
import { registerSystem } from '@/core/loop'
import { CARS } from './specs'
import { loadCar, type CarAsset } from './carAsset'
import { CarVisual } from './CarVisual'

export interface CarModelProps {
  carId: CarId
  paint?: string
  position?: [number, number, number]
  rotation?: [number, number, number]
  /** head and tail lamps */
  lights?: boolean
  braking?: boolean
  /** front wheel angle, radians, + = left */
  steer?: number
  /** wheel speed in rad/s, for moving shots in cinematics */
  wheelSpeed?: number
  visible?: boolean
  /** called once with the group, for cinematics that move the car themselves */
  onReady?: (group: THREE.Group, asset: CarAsset) => void
}

/** A stand-alone show car: garage, menu, intro. Vehicles taking part in the simulation are drawn by <Vehicles/>. */
export function CarModel({ carId, paint, position = [0, 0, 0], rotation = [0, 0, 0], lights = false, braking = false, steer = 0, wheelSpeed = 0, visible = true, onReady }: CarModelProps) {
  const [visual, setVisual] = useState<CarVisual | null>(null)
  const live = useRef({ lights, braking, steer, wheelSpeed, onReady })
  live.current = { lights, braking, steer, wheelSpeed, onReady }
  useEffect(() => {
    let gone = false, made: CarVisual | null = null
    void loadCar(carId).then((asset) => {
      if (gone) return
      made = new CarVisual(asset, `show-${carId}`, paint ?? CARS[carId].paints[0].color)
      setVisual(made); live.current.onReady?.(made.group, asset)
    })
    return () => { gone = true; made?.dispose(); setVisual(null) }
  }, [carId])
  useEffect(() => { if (visual && paint) visual.setPaint(paint) }, [visual, paint])
  useEffect(() => {
    if (!visual) return
    const spin = [0, 0, 0, 0], omega = [0, 0, 0, 0], angles = [0, 0, 0, 0], p = visual.pose
    p.spin = spin; p.omega = omega; p.steer = angles
    let last = performance.now()
    return registerSystem('world', () => {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000), l = live.current; last = now
      for (let i = 0; i < 4; i++) { omega[i] = l.wheelSpeed; spin[i] = (spin[i] + l.wheelSpeed * dt) % (Math.PI * 2) }
      angles[0] = angles[1] = l.steer; p.steerWheel = l.steer * CARS[carId].steering.ratio
      const k = 1 - Math.exp(-14 * dt), head = l.lights ? 14 : 0.9
      p.head += (head - p.head) * k; p.tail += ((l.lights ? 1.7 : 0) - p.tail) * k; p.brake += ((l.braking ? 5 : 0) - p.brake) * k
      visual.update()
    }, 5)
  }, [visual, carId])
  return visual ? <primitive object={visual.group} position={position} rotation={rotation} visible={visible} dispose={null} /> : null
}
