import type { CameraMode, Difficulty, Quality, Transmission, WeatherPreset } from '@/core/types'

export const WEATHER_NAME: Record<WeatherPreset, string> = { clear: 'Clear', golden: 'Golden hour', overcast: 'Overcast', rain: 'Rain', storm: 'Storm', fog: 'Fog', night: 'Night' }
export const WEATHER = (Object.keys(WEATHER_NAME) as WeatherPreset[]).map((value) => ({ value, label: WEATHER_NAME[value] }))
export const QUALITY: { value: Quality; label: string }[] = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'ultra', label: 'Ultra' }]
export const DIFFICULTY: { value: Difficulty; label: string; what: string }[] = [
  { value: 'easy', label: 'Gently', what: 'They leave room and brake early.' },
  { value: 'normal', label: 'Properly', what: 'Quick, and they make mistakes under pressure.' },
  { value: 'hard', label: 'Flat out', what: 'They use everything their cars have.' },
]
export const TRANSMISSION: Record<Transmission, { name: string; what: string }> = {
  auto: { name: 'Automatic', what: 'The car picks the gear. You steer, brake and accelerate.' },
  sequential: { name: 'Sequential', what: 'You shift up and down one gear at a time. The clutch works itself.' },
  manual: { name: 'Manual', what: 'You press the clutch, choose the gear, let the clutch out. Rush it and it grinds or stalls.' },
}
export const CAMERA_NAME: Record<CameraMode, string> = { chase: 'Chase', chaseFar: 'Far chase', hood: 'Bonnet', cockpit: 'Cockpit', cinematic: 'Trackside', orbit: 'Orbit', free: 'Free' }
