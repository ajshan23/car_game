/** Momentary view state shared around the camera. Input writes `lookBack`; the rig writes `focus` for the post pipeline. */
export const view = {
  lookBack: false,
  /** distance in metres the current shot is about; 0 = no subject, focus on whatever is in the middle */
  focus: 0,
}

/** The system setting asks for less movement: no fly-ins, no drifting backdrop, hardly any shake. */
const calm = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)')
export const reducedMotion = () => calm?.matches ?? false
