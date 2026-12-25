import type { Ease, Vec3 } from './spline'

/** 'world' = map coordinates. 'hero' | 'pass' | 'player' = that car's local frame: +X its left, +Y up, +Z forward. */
export type Space = 'world' | 'hero' | 'pass' | 'player'
export interface Key { t: number; p: Vec3; look: Vec3; fov?: number; bank?: number }
export type Cue = 'headlights' | 'ignite' | 'rev' | 'title' | 'lapper:park' | 'lapper:straight'
export interface Shot {
  id: string
  dur: number
  /** frame the camera position is given in, and the frame of the point it looks at */
  space: Space
  lookSpace?: Space
  ease?: Ease
  keys: Key[]
  cues?: { t: number; cue: Cue }[]
  /** what is sharp: the point looked at (default for shots of a car), the car itself, or whatever fills the middle */
  focus?: 'look' | 'car' | 'middle'
  /** continuous hand-held or slipstream shake, 0..1 */
  shake?: number
}
export interface Sequence {
  id: string
  shots: Shot[]
  loop?: boolean
  /** seconds spent easing from the last frame into whatever camera takes over */
  settle?: number
}

/** Where the display car stands: the sea-side lane of the start straight, facing the first corner, skyline across the road, with no street furniture within a turntable's radius. */
export const HERO_POSE = { x: 22, z: 394.2, yaw: Math.PI / 2 }

export const INTRO: Sequence = {
  id: 'intro', settle: 2.4,
  shots: [
    {
      id: 'harbour', dur: 6, space: 'world', ease: 'out',
      keys: [
        { t: 0, p: [330, 13, 760], look: [90, 34, 300], fov: 40, bank: 0.05 },
        { t: 3.2, p: [226, 20, 610], look: [76, 34, 270], fov: 45, bank: 0.03 },
        { t: 6, p: [150, 29, 496], look: [64, 30, 250], fov: 50, bank: 0 },
      ],
      cues: [{ t: 0, cue: 'lapper:park' }],
    },
    {
      id: 'parkway', dur: 4.4, space: 'pass', ease: 'linear', shake: 0.12,
      keys: [
        { t: 0, p: [7.5, 5.2, -19], look: [0, 0.6, 10], fov: 40 },
        { t: 2.4, p: [4.2, 2.1, -9.5], look: [0, 0.7, 6], fov: 44 },
        { t: 4.4, p: [3.1, 0.8, -3.4], look: [0.4, 0.65, 3.5], fov: 48 },
      ],
    },
    {
      id: 'tyre', dur: 2.5, space: 'hero', ease: 'inOut',
      keys: [
        { t: 0, p: [1.72, 0.24, 2.42], look: [0.86, 0.36, 1.36], fov: 30 },
        { t: 2.5, p: [1.9, 0.44, 0.72], look: [0.86, 0.36, 1.26], fov: 30 },
      ],
    },
    {
      id: 'lamps', dur: 2.5, space: 'hero', ease: 'inOut',
      keys: [
        { t: 0, p: [1.45, 0.72, 3.75], look: [0.62, 0.5, 2.2], fov: 26 },
        { t: 2.5, p: [0.25, 0.5, 4.3], look: [0.3, 0.5, 2.2], fov: 30 },
      ],
      cues: [{ t: 0.9, cue: 'headlights' }],
    },
    {
      id: 'start', dur: 2.3, space: 'hero', ease: 'out',
      keys: [
        { t: 0, p: [-1.35, 0.62, -3.5], look: [0.1, 0.5, -2.1], fov: 32 },
        { t: 2.3, p: [-1.9, 0.5, -4.4], look: [0, 0.55, -2], fov: 34 },
      ],
      cues: [{ t: 0.35, cue: 'ignite' }, { t: 1.3, cue: 'rev' }, { t: 1.9, cue: 'lapper:straight' }],
    },
    {
      id: 'pass', dur: 2.5, space: 'world', lookSpace: 'pass', ease: 'linear', shake: 0.35,
      keys: [
        { t: 0, p: [-26, 0.42, 391.8], look: [0, 0.65, 0], fov: 17 },
        { t: 1.35, p: [-26, 0.44, 391.8], look: [0, 0.65, 0], fov: 38 },
        { t: 2.5, p: [-26, 0.5, 391.8], look: [0, 0.65, 0], fov: 24 },
      ],
    },
    {
      id: 'title', dur: 4.6, space: 'hero', ease: 'out', focus: 'car',
      keys: [
        { t: 0, p: [-2.6, 0.62, 11.5], look: [-2.86, 2.9, -0.3], fov: 34 },
        { t: 4.6, p: [-3.9, 1.15, 7.4], look: [-1.21, 0.86, -0.52], fov: 38 },
      ],
      cues: [{ t: 0.25, cue: 'title' }],
    },
  ],
}

/** Behind the menu: one slow arc in front of the car. The car sits right of centre, clear of the menu column. */
export const BACKDROP: Sequence = {
  id: 'backdrop', loop: true, settle: 1.2,
  shots: [{
    id: 'arc', dur: 48, space: 'hero', ease: 'linear', focus: 'car',
    keys: [
      { t: 0, p: [-3.9, 1.15, 7.4], look: [-1.21, 0.86, -0.52], fov: 38 },
      { t: 12, p: [-5.4, 1.0, 5.9], look: [-0.99, 0.86, -0.77], fov: 38 },
      { t: 24, p: [-6.4, 1.35, 4.2], look: [-0.74, 0.86, -0.95], fov: 38 },
      { t: 36, p: [-5.4, 1.55, 5.9], look: [-0.99, 0.86, -0.77], fov: 38 },
      { t: 48, p: [-3.9, 1.15, 7.4], look: [-1.21, 0.86, -0.52], fov: 38 },
    ],
  }],
}

/** For people who asked their system for less motion: the title over a still picture, and a still backdrop. */
export const INTRO_STILL: Sequence = { id: 'intro', shots: [{ ...BACKDROP.shots[0], id: 'title', dur: 3, keys: [BACKDROP.shots[0].keys[0]], cues: [{ t: 0.1, cue: 'title' }] }] }
export const BACKDROP_STILL: Sequence = { id: 'backdrop', loop: true, shots: [{ ...BACKDROP.shots[0], keys: [BACKDROP.shots[0].keys[0]] }] }

/** Over the grid, down the row of cars, then round to the driver's own. The rig blends into the chase camera at the end. */
export const GRID: Sequence = {
  id: 'grid', settle: 0.5,
  shots: [
    {
      id: 'crowd', dur: 1.7, space: 'world', ease: 'out',
      keys: [
        { t: 0, p: [96, 17, 378], look: [10, 3, 396], fov: 44, bank: -0.03 },
        { t: 1.7, p: [70, 8.5, 382], look: [6, 2, 393], fov: 46, bank: 0 },
      ],
    },
    {
      id: 'row', dur: 1.4, space: 'world', ease: 'linear',
      keys: [
        { t: 0, p: [46, 0.75, 396.6], look: [22, 0.7, 389.5], fov: 40 },
        { t: 1.4, p: [20, 0.85, 397], look: [-3, 0.7, 389.5], fov: 42 },
      ],
    },
    {
      // the last key is where the chase camera sits at a standstill, so the hand-over is not a second move
      id: 'own', dur: 2.1, space: 'player', ease: 'out',
      keys: [
        { t: 0, p: [3.2, 0.7, 4.8], look: [0, 0.7, 0.7], fov: 40 },
        { t: 0.85, p: [5.7, 1.05, 0.2], look: [0, 0.8, 0.2], fov: 44 },
        { t: 1.5, p: [4.1, 1.5, -4.3], look: [0, 0.9, 1], fov: 48 },
        { t: 2.1, p: [0, 1.85, -6.15], look: [0, 1.02, 2.4], fov: 52 },
      ],
    },
  ],
}

/** Low beside the track just past the line. The trackside cameras take over after it. */
export const FINISH: Sequence = {
  id: 'finish',
  shots: [{
    id: 'line', dur: 3.4, space: 'world', lookSpace: 'player', ease: 'linear', shake: 0.2,
    keys: [
      { t: 0, p: [66, 0.7, 397], look: [0, 0.7, 0], fov: 30 },
      { t: 1, p: [66, 0.75, 397], look: [0, 0.7, 0], fov: 40 },
      { t: 3.4, p: [66, 1.1, 396.6], look: [0, 0.8, 0], fov: 16 },
    ],
  }],
}
