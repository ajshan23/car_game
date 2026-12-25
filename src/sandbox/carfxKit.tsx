import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { CARS } from '@/cars/specs'
import { runtime } from '@/core/runtime'
import type { CarId, VehicleKind, VehicleState, WheelState } from '@/core/types'
import { createDamage } from '@/damage/state'

/** A vehicle nobody simulates: benches pose it by hand. */
export function fakeVehicle(id: string, carId: CarId, kind: VehicleKind = 'player', x = 0, z = 0, yaw = 0, paint?: string): VehicleState {
  const spec = CARS[carId]
  const wheel = (i: number): WheelState => ({
    compression: 0.05, hubY: i < 2 ? spec.wheels.radiusF : spec.wheels.radiusR, steer: 0, camber: 0, spin: 0, omega: 0, load: spec.mass * 2.45, slipRatio: 0, slipAngle: 0, slip: 0, onGround: true, surface: 'asphalt',
    cx: x + (i % 2 ? -1 : 1) * spec.dims.trackF * 0.5, cy: 0, cz: z + (i < 2 ? 1 : -1) * spec.dims.wheelbase * 0.5, tyreTemp: 60, brakeTemp: 40,
  })
  return {
    id, carId, kind, spec, paint: paint ?? spec.paints[0].color, position: new THREE.Vector3(x, 0, z), quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    velocity: new THREE.Vector3(), angularVelocity: new THREE.Vector3(), speed: 0, longG: 0, latG: 0, vertG: 1,
    controls: { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, shift: 0, gearRequest: null, horn: false, headlights: false, indicator: 0 },
    transmission: 'auto', assists: { abs: true, tc: true, stability: true, autoClutch: true }, rpm: 900, gear: 1, shifting: 0, clutchLock: 1, engineOn: true, engineLoad: 0, boost: 0, limiter: false,
    absActive: false, tcActive: false, coolantTemp: 90, steerAngle: 0, wheels: [wheel(0), wheel(1), wheel(2), wheel(3)], damage: createDamage(), airborne: false, upsideDown: false, fidelity: kind === 'traffic' ? 'simple' : 'full',
  }
}

/** Outdoor light for benches that run without the sky system: gradient dome, bright horizon, blocks to reflect. */
export function BenchSky({ night = false, overcast = false }: { night?: boolean; overcast?: boolean }) {
  const { gl, scene } = useThree()
  useEffect(() => {
    const s = new THREE.Scene(), k = night ? 0.02 : 1
    const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: { k: { value: k }, sun: { value: new THREE.Vector3(0.45, 0.55, 0.5).normalize() }, o: { value: overcast ? 1 : 0 } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }',
      fragmentShader: `varying vec3 d; uniform float k, o; uniform vec3 sun; void main(){ vec3 n = normalize( d ); float h = n.y;
        vec3 c = mix( vec3( .85, .92, 1. ), vec3( .12, .27, .62 ), smoothstep( 0., .6, h ) ); c = mix( c, vec3( .75, .78, .82 ), o ); c = h < 0. ? vec3( .1, .098, .095 ) : c;
        c += ( 1. - o ) * vec3( 1., .9, .75 ) * ( 40. * smoothstep( .9992, .9997, dot( n, sun ) ) + .8 * pow( max( dot( n, sun ), 0. ), 24. ) ); gl_FragColor = vec4( c * k, 1. ); }`,
    }))
    s.add(dome)
    for (let i = 0; i < 22; i++) { const a = (i / 22) * 6.283, h = 12 + ((i * 37) % 50), b = new THREE.Mesh(new THREE.BoxGeometry(16, h, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar((0.12 + ((i * 13) % 7) * 0.05) * k) })); b.position.set(Math.sin(a) * 75, h / 2, Math.cos(a) * 75); s.add(b) }
    const pm = new THREE.PMREMGenerator(gl), rt = pm.fromScene(s, 0, 0.1, 1000)
    scene.environment = rt.texture; scene.background = new THREE.Color(night ? '#05070c' : '#9db2c6'); scene.add(night ? new THREE.Group() : dome)
    runtime.env.night = night ? 1 : 0
    return () => { scene.environment = null; rt.dispose(); pm.dispose(); scene.remove(dome) }
  }, [gl, scene, night, overcast])
  return (
    <>
      <directionalLight position={[45, 55, 50]} intensity={night ? 0.05 : overcast ? 0.6 : 4} color="#fff2dc" castShadow shadow-mapSize={[4096, 4096]} shadow-bias={-0.0002} shadow-normalBias={0.02} shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-far={200} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow><planeGeometry args={[400, 400]} /><meshStandardMaterial color="#4a4a4b" roughness={0.9} /></mesh>
    </>
  )
}
