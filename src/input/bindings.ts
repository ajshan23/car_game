/** Every action the player has, with its keys. `code` values, so the layout of the keyboard does not matter. */
export type Action =
  | 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'clutch' | 'horn' | 'lookBack'
  | 'shiftUp' | 'shiftDown' | 'neutral' | 'reverse' | 'gear1' | 'gear2' | 'gear3' | 'gear4' | 'gear5' | 'gear6' | 'gear7' | 'gear8'
  | 'lights' | 'camera' | 'reset' | 'pause' | 'ignition' | 'abs' | 'tc' | 'esc'

export const KEYBOARD: Record<Action, readonly string[]> = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], clutch: ['KeyX'], horn: ['KeyH'], lookBack: ['KeyV', 'KeyB'],
  shiftUp: ['KeyE', 'ShiftLeft', 'ShiftRight'], shiftDown: ['KeyQ', 'ControlLeft', 'ControlRight'],
  neutral: ['Digit0', 'KeyN'], reverse: ['Minus'],
  gear1: ['Digit1'], gear2: ['Digit2'], gear3: ['Digit3'], gear4: ['Digit4'], gear5: ['Digit5'], gear6: ['Digit6'], gear7: ['Digit7'], gear8: ['Digit8'],
  lights: ['KeyL'], camera: ['KeyC'], reset: ['KeyR', 'Backspace'], pause: ['KeyP', 'Escape'], ignition: ['KeyI'], abs: ['F1'], tc: ['F2'], esc: ['F3'],
}
export const ACTION_OF = new Map<string, Action>(Object.entries(KEYBOARD).flatMap(([a, codes]) => codes.map((c) => [c, a as Action] as const)))

/** Standard-mapping gamepad buttons. The menu button (9) belongs to the UI, which pauses with it. */
export const PAD = { handbrake: 0, clutch: 2, camera: 3, shiftDown: 4, shiftUp: 5, brake: 6, throttle: 7, reset: 8, horn: 10, lookBack: 11, lights: 12 } as const

/** For the controls screen: what it does, keys, gamepad. */
export const CONTROL_HELP: readonly (readonly [what: string, keys: string, pad: string])[] = [
  ['Accelerate', 'W ↑', 'Right trigger'], ['Brake, reverse', 'S ↓', 'Left trigger'], ['Steer', 'A D ← →', 'Left stick'], ['Handbrake', 'Space', 'A'],
  ['Shift up', 'E Shift', 'Right bumper'], ['Shift down', 'Q Ctrl', 'Left bumper'], ['Clutch', 'X', 'X'], ['Pick a gear', '1 – 8', ''], ['Neutral', 'N 0', ''],
  ['Camera', 'C', 'Y'], ['Look back', 'V', 'Right stick press'], ['Lights', 'L', 'D-pad up'], ['Horn', 'H', 'Left stick press'], ['Engine on, off', 'I', ''],
  ['Back on the road', 'R', 'View'], ['ABS, traction, stability', 'F1 F2 F3', ''], ['Pause', 'Esc P', 'Menu'],
]
/** The same for thumbs on a touch screen. */
export const TOUCH_HELP: readonly (readonly [what: string, how: string])[] = [
  ['Steer', 'Left thumb anywhere on the left half, then slide sideways'], ['Accelerate', 'Right pedal. Slide down to ease off'], ['Brake', 'Left pedal. Slide up for all of it, down for less'],
  ['Reverse', 'Hold the brake once the car stands still'], ['Handbrake', 'Above the pedals'], ['Change gear', 'Arrows above the pedals, unless the gearbox is automatic'],
  ['Clutch', 'Left of the brake, with a manual gearbox'], ['Pause, camera, back on the road', 'Top right corner'],
]
