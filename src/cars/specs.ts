import type { CarSpec, SuperCarId, TrafficCarId, CarId } from '@/core/types'

/**
 * Fictional cars. Dimensions, masses, power, gearing and `targets` follow the published
 * figures of the real class of car named in each comment, so the simulation has something true to match.
 */
export const SUPERCARS: Record<SuperCarId, CarSpec> = {
  // class: McLaren 750S — 4.0 V8 twin-turbo, 750 PS, 800 Nm, 7-speed DCT, RWD
  meridian: {
    id: 'meridian', maker: 'Meridian', name: 'M8-T', tagline: 'Twin-turbo V8. Light, rear-drive, relentless.',
    mass: 1465, frontWeight: 0.42, cgHeight: 0.44,
    dims: { length: 4.57, width: 1.93, height: 1.196, wheelbase: 2.67, trackF: 1.68, trackR: 1.629, frontOverhang: 1.03, rideHeight: 0.107 },
    wheels: { radiusF: 0.327, radiusR: 0.3455, widthF: 0.245, widthR: 0.305, inertiaF: 1.0, inertiaR: 1.45 },
    engine: {
      layout: 'V8TT', cylinders: 8, idle: 850, redline: 8100, limiter: 8500, inertia: 0.11, braking: 95, turboLag: 0.32,
      torque: [[800, 260], [1500, 380], [2000, 480], [3000, 640], [4000, 740], [5000, 790], [5500, 800], [6500, 785], [7000, 735], [7500, 702], [8100, 640], [8500, 560]],
    },
    gearbox: { ratios: [3.98, 2.61, 1.91, 1.48, 1.16, 0.91, 0.69], reverse: 2.8, final: 3.31, shiftTime: 0.07, clutchMaxNm: 1300 },
    drive: 'rwd', diff: { preload: 60, power: 0.4, coast: 0.25 },
    suspension: { springF: 62000, springR: 78000, bumpF: 4200, bumpR: 5000, reboundF: 6800, reboundR: 7800, arbF: 24000, arbR: 18000, travel: 0.16 },
    brakes: { frontNm: 3600, rearNm: 2000, handbrakeNm: 2600 },
    tyre: { muF: 1.38, muR: 1.42, loadSensitivity: 0.08 },
    aero: { cdA: 0.92, clAF: 0.45, clAR: 0.75 },
    steering: { maxAngle: 0.56, ratio: 14 },
    targets: { zeroTo100: 2.8, topSpeedKmh: 332, brake100to0m: 30 },
    paints: [{ name: 'Ember', color: '#ff5a00' }, { name: 'Glacier', color: '#dfe6ea' }, { name: 'Abyss', color: '#0a1a33' }, { name: 'Volt', color: '#b8f000' }, { name: 'Graphite', color: '#2a2d31' }],
  },
  // class: Lamborghini Revuelto — 6.5 V12 + 3 e-motors, 1015 PS combined, 8-speed DCT, AWD
  fulgor: {
    id: 'fulgor', maker: 'Fulgor', name: 'VX-12', tagline: 'V12 hybrid, all-wheel drive, 9,500 rpm.',
    mass: 1900, frontWeight: 0.44, cgHeight: 0.45,
    dims: { length: 4.947, width: 2.033, height: 1.16, wheelbase: 2.779, trackF: 1.72, trackR: 1.701, frontOverhang: 1.12, rideHeight: 0.115 },
    wheels: { radiusF: 0.347, radiusR: 0.37, widthF: 0.265, widthR: 0.345, inertiaF: 1.2, inertiaR: 1.9 },
    engine: {
      layout: 'V12', cylinders: 12, idle: 950, redline: 9500, limiter: 9700, inertia: 0.16, braking: 130, turboLag: 0,
      torque: [[900, 330], [2000, 450], [3000, 540], [4000, 610], [5000, 670], [6000, 710], [6750, 725], [7500, 710], [8500, 670], [9250, 626], [9500, 600], [9700, 500]],
    },
    hybrid: { frontPeakNm: 700, rearPeakNm: 150, peakKW: 140 },
    gearbox: { ratios: [3.42, 2.4, 1.8, 1.42, 1.16, 0.97, 0.81, 0.66], reverse: 2.9, final: 3.9, shiftTime: 0.08, clutchMaxNm: 1400 },
    drive: 'awd', diff: { preload: 80, power: 0.45, coast: 0.3 },
    suspension: { springF: 78000, springR: 98000, bumpF: 5200, bumpR: 6200, reboundF: 8400, reboundR: 9800, arbF: 30000, arbR: 24000, travel: 0.16 },
    brakes: { frontNm: 4700, rearNm: 2700, handbrakeNm: 3200 },
    tyre: { muF: 1.36, muR: 1.42, loadSensitivity: 0.075 },
    aero: { cdA: 0.98, clAF: 0.6, clAR: 0.95 },
    steering: { maxAngle: 0.55, ratio: 13.5 },
    targets: { zeroTo100: 2.5, topSpeedKmh: 350, brake100to0m: 30.5 },
    paints: [{ name: 'Acido', color: '#7bd000' }, { name: 'Notte', color: '#0b0b0f' }, { name: 'Ametista', color: '#4b1c80' }, { name: 'Sole', color: '#ffc400' }, { name: 'Rosso', color: '#c00512' }],
  },
  // class: Porsche 911 GT3 RS (992) — 4.0 flat-six, 525 PS, 9,000 rpm, 7-speed PDK, RWD, big aero
  stahl: {
    id: 'stahl', maker: 'Stahl', name: 'GT-6R', tagline: 'Flat-six, rear-engined, built around its wing.',
    mass: 1525, frontWeight: 0.39, cgHeight: 0.46,
    dims: { length: 4.572, width: 1.9, height: 1.322, wheelbase: 2.457, trackF: 1.63, trackR: 1.582, frontOverhang: 1.0, rideHeight: 0.105 },
    wheels: { radiusF: 0.35, radiusR: 0.367, widthF: 0.275, widthR: 0.335, inertiaF: 1.15, inertiaR: 1.7 },
    engine: {
      layout: 'F6', cylinders: 6, idle: 900, redline: 8900, limiter: 9000, inertia: 0.095, braking: 80, turboLag: 0,
      torque: [[900, 230], [2000, 310], [3000, 365], [4000, 410], [5000, 440], [6300, 465], [7000, 460], [8000, 446], [8500, 434], [8900, 415], [9000, 380]],
    },
    gearbox: { ratios: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84], reverse: 3.42, final: 4.27, shiftTime: 0.06, clutchMaxNm: 900 },
    drive: 'rwd', diff: { preload: 90, power: 0.5, coast: 0.35 },
    suspension: { springF: 90000, springR: 130000, bumpF: 5000, bumpR: 6800, reboundF: 8200, reboundR: 10500, arbF: 34000, arbR: 26000, travel: 0.14 },
    brakes: { frontNm: 3800, rearNm: 2300, handbrakeNm: 2700 },
    tyre: { muF: 1.5, muR: 1.55, loadSensitivity: 0.075 },
    aero: { cdA: 0.99, clAF: 1.05, clAR: 2.05 },
    steering: { maxAngle: 0.58, ratio: 13 },
    targets: { zeroTo100: 3.2, topSpeedKmh: 296, brake100to0m: 29 },
    paints: [{ name: 'Racing White', color: '#eef0ee' }, { name: 'Signal', color: '#e5001c' }, { name: 'Python', color: '#00873e' }, { name: 'Shark', color: '#1f6fb5' }, { name: 'Slate', color: '#5b6470' }],
  },
}

const traffic = (id: TrafficCarId, name: string, mass: number, dims: CarSpec['dims'], r: number, w: number, cdA: number, paints: string[]): CarSpec => ({
  id, maker: 'Civic Motors', name, tagline: '', mass, frontWeight: 0.55, cgHeight: dims.height * 0.38, dims,
  wheels: { radiusF: r, radiusR: r, widthF: w, widthR: w, inertiaF: 1, inertiaR: 1 },
  engine: { layout: 'I4', cylinders: 4, idle: 800, redline: 6200, limiter: 6500, inertia: 0.15, braking: 50, turboLag: 0.5, torque: [[800, 120], [2000, 230], [4000, 240], [6000, 190], [6500, 120]] },
  gearbox: { ratios: [3.6, 2.1, 1.45, 1.1, 0.87, 0.72], reverse: 3.4, final: 3.9, shiftTime: 0.3, clutchMaxNm: 400 },
  drive: 'rwd', diff: { preload: 0, power: 0, coast: 0 },
  suspension: { springF: mass * 19, springR: mass * 19, bumpF: mass * 1.5, bumpR: mass * 1.5, reboundF: mass * 2.4, reboundR: mass * 2.4, arbF: mass * 8, arbR: mass * 6, travel: 0.2 },
  brakes: { frontNm: mass * 1.6, rearNm: mass * 0.9, handbrakeNm: mass },
  tyre: { muF: 0.95, muR: 0.95, loadSensitivity: 0.08 }, aero: { cdA, clAF: 0, clAR: 0 }, steering: { maxAngle: 0.62, ratio: 16 },
  targets: { zeroTo100: 9.5, topSpeedKmh: 190, brake100to0m: 38 }, paints: paints.map((color) => ({ name: color, color })),
})
const CIVIL = ['#d9dcdd', '#1b1d20', '#7b8086', '#8d1b1b', '#1f3a5f', '#3d4a3a', '#b7a98a']

export const TRAFFIC_CARS: Record<TrafficCarId, CarSpec> = {
  sedan: traffic('sedan', 'Sedan', 1500, { length: 4.7, width: 1.82, height: 1.45, wheelbase: 2.8, trackF: 1.56, trackR: 1.56, frontOverhang: 0.9, rideHeight: 0.15 }, 0.33, 0.215, 0.66, CIVIL),
  suv: traffic('suv', 'SUV', 2050, { length: 4.8, width: 1.95, height: 1.75, wheelbase: 2.85, trackF: 1.65, trackR: 1.65, frontOverhang: 0.92, rideHeight: 0.21 }, 0.37, 0.255, 0.9, CIVIL),
  taxi: traffic('taxi', 'Taxi', 1600, { length: 4.7, width: 1.82, height: 1.45, wheelbase: 2.8, trackF: 1.56, trackR: 1.56, frontOverhang: 0.9, rideHeight: 0.15 }, 0.33, 0.215, 0.7, ['#f2b705']),
  van: traffic('van', 'Van', 2500, { length: 5.5, width: 2.02, height: 2.45, wheelbase: 3.4, trackF: 1.7, trackR: 1.7, frontOverhang: 0.95, rideHeight: 0.2 }, 0.35, 0.225, 1.6, ['#eceeee', '#30343a', '#1f3a5f']),
  bus: traffic('bus', 'City Bus', 12500, { length: 11.8, width: 2.55, height: 3.05, wheelbase: 5.9, trackF: 2.1, trackR: 1.9, frontOverhang: 2.7, rideHeight: 0.3 }, 0.48, 0.28, 4.6, ['#0f6a6a', '#b3261e']),
}
export const CARS: Record<CarId, CarSpec> = { ...SUPERCARS, ...TRAFFIC_CARS }
export const SUPERCAR_IDS = Object.keys(SUPERCARS) as SuperCarId[]
export const TRAFFIC_IDS = Object.keys(TRAFFIC_CARS) as TrafficCarId[]
