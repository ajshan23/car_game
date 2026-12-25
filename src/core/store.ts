import { create } from 'zustand'
import type { Assists, CameraMode, Difficulty, GameMode, Phase, Quality, SuperCarId, Transmission, WeatherPreset } from './types'

export interface GameStore {
  phase: Phase
  mode: GameMode
  paused: boolean
  carId: SuperCarId
  paint: string
  transmission: Transmission
  assists: Assists
  cameraMode: CameraMode
  quality: Quality
  /** follows the quality: 4K on 'ultra' and 'high', 2K on 'medium', 1K on 'low' */
  textureRes: '4k' | '2k' | '1k'
  weather: WeatherPreset
  timeOfDay: number
  dynamicWeather: boolean
  laps: number
  rivals: number
  difficulty: Difficulty
  trafficDensity: number
  volume: { master: number; engine: number; effects: number; ambience: number; music: number }
  units: 'kmh' | 'mph'
  motionBlur: boolean
  /** 0..1 asset loading */
  progress: number
  set: (p: Partial<GameStore>) => void
}

export const useGame = create<GameStore>((set) => ({
  phase: 'boot', mode: 'race', paused: false, carId: 'meridian', paint: '#ff5a00',
  transmission: 'sequential', assists: { abs: true, tc: true, stability: true, autoClutch: true },
  cameraMode: 'chase', quality: 'high', textureRes: '4k', weather: 'clear', timeOfDay: 16.5, dynamicWeather: false,
  laps: 3, rivals: 5, difficulty: 'normal', trafficDensity: 0.6,
  volume: { master: 0.8, engine: 0.9, effects: 0.9, ambience: 0.7, music: 0.5 },
  units: 'kmh', motionBlur: true, progress: 0,
  set: (p) => set(p),
}))
