import { useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { clock, registerSystem } from '@/core/loop'
import { syncShared } from '@/core/shared'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { tier } from '@/core/tier'
import { wayLamp } from '@/world/highway/light'
import { atmosphereTables, MOON_E, MOON_TINT, SKYVIEW_FRAG, SUN_E } from './atmosphere'
import { moonDirection, starRotation, sunDirection } from './celestial'
import { surfaceUniforms } from './chunks'
import { Clouds } from './clouds'
import { createDome, domeUniforms } from './dome'
import { hdrTarget, Pass } from './fullscreen'
import { Ground } from './ground'
import { Lightning } from './lightning'
import { Precipitation } from './precipitation'
import { duskGain, Lamps, light, publishCloudShadow, SkyEnvironment, SunLights, updateAir } from './lighting'
import { look, settling, setWeather, stepWeather, weatherTarget } from './weather'

let started = false
/** Sky, sun, clouds, weather and street lighting. The only writer of runtime.env. */
export function SkySystem() {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), camera = useThree((s) => s.camera), size = useThree((s) => s.size)
  const quality = useGame((s) => s.quality)

  // `shadows` on the Canvas asks for a filter three no longer has; name the one it falls back to.
  useMemo(() => { gl.shadowMap.type = THREE.PCFShadowMap }, [gl])

  useEffect(() => {
    const tables = atmosphereTables(), { sky, lamps: pool } = tier(quality)
    const clouds = new Clouds({ low: 1024, medium: 3072, high: 4096, ultra: 6144 }[sky])
    const u = domeUniforms(clouds)
    const view = hdrTarget(256, 144, { wrapS: THREE.RepeatWrapping })
    const skyView = new Pass(SKYVIEW_FRAG, {
      uTrans: { value: tables.trans }, uMulti: { value: tables.multi }, uSun: { value: new THREE.Vector3() }, uMoon: { value: new THREE.Vector3() },
      uSunE: { value: new THREE.Vector3() }, uMoonE: { value: new THREE.Vector3() }, uMie: { value: 1 },
    })
    skyView.material.name = 'skyView'
    u.uSkyView.value = view.texture
    u.uNoise.value = clouds.noiseTexture
    const { dome, env, dispose: disposeDome } = createDome(u)
    const sunLights = new SunLights(quality), lamps = new Lamps(pool)
    const ground = new Ground(sky === 'low' ? 512 : 1536), rain = new Precipitation(sky, clouds.noiseTexture), lightning = new Lightning(u.uPixel)
    const sun = u.uSun.value, moon = u.uMoon.value
    const fog = new THREE.FogExp2(0x000000, 0.0001), oldFog = scene.fog, oldEnv = scene.environment
    scene.fog = fog
    scene.add(dome, sunLights.group, lamps.group, rain.leaves)

    let lastHour = -1, lastMie = -1, wasReady = false, environment: SkyEnvironment | null = null

    const update = (dt: number) => {
      stepWeather(dt)
      lightning.update(camera, dt)
      u.uBolt.value.copy(lightning.bolt)
      const hour = runtime.env.time
      sunDirection(hour, sun); moonDirection(hour, moon)
      updateAir(sun, moon, u)

      if (Math.abs(hour - lastHour) > 0.002 || Math.abs(look.mie - lastMie) > 0.004) {
        const jump = lastHour >= 0 && Math.abs(hour - lastHour) > 0.25
        lastHour = hour; lastMie = look.mie
        const s = skyView.u
        s.uSun.value.copy(sun); s.uMoon.value.copy(moon); s.uMie.value = look.mie
        s.uSunE.value.setScalar(SUN_E * duskGain(sun.y))
        s.uMoonE.value.set(MOON_TINT[0], MOON_TINT[1], MOON_TINT[2]).multiplyScalar(MOON_E * light.night)
        skyView.render(gl, view)
        if (jump) clouds.refresh()
      }
      clouds.update(gl, dt, light.keyDir)
      publishCloudShadow(clouds)
      if (clouds.ready) u.uCloudSun.value.w = Math.min(1, u.uCloudSun.value.w + Math.max(dt, 0.02) * 1.5)

      const k = light.sunUp
      u.uSunDisc.value.copy(light.key).multiplyScalar(450 * k)
      u.uMoonDisc.value.setRGB(0.85, 0.9, 1).multiplyScalar(0.02 + 0.5 * light.night)
      u.uStars.value = light.night ** 5
      starRotation(hour, u.uStarRot.value)
      u.uTime.value = clock.time
      fog.color.setRGB(u.uAtmAmb.value.x, u.uAtmAmb.value.y, u.uAtmAmb.value.z)
      fog.density = 0.0006 + look.haze * 0.5 + look.fog * 0.6

      if (!environment) { environment = new SkyEnvironment(gl, env, sky === 'low' ? 60 : 6); scene.environment = environment.texture }
      if (clouds.ready !== wasReady && u.uCloudSun.value.w >= 1) { wasReady = true; environment.flush() }
      environment.update(Math.max(dt, 1 / 120), clouds.shownCover)
      scene.environmentIntensity = look.ambient * (1 + runtime.env.flash * 5)
      gl.setRenderTarget(null)
    }
    const fit = (dt: number) => {
      // Settings can change behind the pause menu; let the sky follow them there too.
      if (clock.paused && !useGame.getState().dynamicWeather && settling()) { update(1 / 60); syncShared() }
      const p = camera as THREE.PerspectiveCamera
      u.uPixel.value = ((p.fov ?? 50) * Math.PI) / 180 / Math.max(1, size.height)
      surfaceUniforms.uShadowFrame.value = (surfaceUniforms.uShadowFrame.value + 1) % 64
      sunLights.update(camera, Math.max(dt, 1 / 120), gl.info.memory.geometries)
      lamps.update(gl, camera, Math.max(dt, 1 / 120))
      ground.update(gl, scene, p.position, Math.max(dt, 1 / 120), runtime.env.rain > 0.01)
      rain.update(p, dt, u.uPixel.value)
    }
    // a change of quality rebuilds the rig, not the weather
    if (!started) { started = true; setWeather(useGame.getState().weather, 0) }
    const off = [
      registerSystem('env', update, 0),
      registerSystem('world', fit, -50),
      useGame.subscribe((s, p) => { if (s.weather !== p.weather && s.weather !== weatherTarget()) setWeather(s.weather, s.dynamicWeather ? 30 : 7) }),
    ]
    return () => {
      for (const f of off) f()
      scene.remove(dome, sunLights.group, lamps.group, rain.leaves)
      scene.fog = oldFog; scene.environment = oldEnv
      environment?.dispose(); clouds.dispose(); view.dispose(); skyView.dispose(); disposeDome(); sunLights.dispose(); lamps.dispose(); ground.dispose(); rain.dispose(); lightning.dispose()
      surfaceUniforms.uCloudShadowP.value.set(0, 0, 0, 0)
      surfaceUniforms.uLampFieldP.value.set(0, 0, 0, 0); wayLamp.value.set(0, 0, 0, 0)
      u.uAtmAmb.value.w = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera, quality])
  return null
}
