/**
 * Canonical part and material-class tables shared by the renderer, the damage model and the shaders.
 * Every car uses the same indices, so one skeleton layout, one shader and one damage table serve all of them.
 */
export const PARTS = [
  'Body', 'Hood', 'Bumper_F', 'Bumper_R', 'Door_L', 'Door_R', 'Mirror_L', 'Mirror_R', 'Wing', 'Splitter', 'Diffuser', 'Skirt_L', 'Skirt_R',
  'SteeringWheel', 'Glass_Windshield', 'Glass_Rear', 'Glass_Side_L', 'Glass_Side_R',
  'Light_Head_L', 'Light_Head_R', 'Light_Tail_L', 'Light_Tail_R', 'Light_Brake_L', 'Light_Brake_R', 'Light_Reverse_L', 'Light_Reverse_R',
  'Light_Indicator_FL', 'Light_Indicator_FR', 'Light_Indicator_RL', 'Light_Indicator_RR',
  'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR', 'Caliper_FL', 'Caliper_FR', 'Caliper_RL', 'Caliper_RR',
  // structure behind the skin, generated at load time and shown once its cover is gone
  'Inner_F', 'Inner_R', 'Inner_H',
] as const
export type PartName = (typeof PARTS)[number]
export const PART_COUNT = PARTS.length
export const P = Object.fromEntries(PARTS.map((n, i) => [n, i])) as Record<PartName, number>

/** Panels that can loosen and fall off. */
export const PANELS = ['Hood', 'Bumper_F', 'Bumper_R', 'Door_L', 'Door_R', 'Mirror_L', 'Mirror_R', 'Wing', 'Splitter', 'Diffuser', 'Skirt_L', 'Skirt_R'] as const
export type PanelName = (typeof PANELS)[number]
export const GLASS = ['Glass_Windshield', 'Glass_Rear', 'Glass_Side_L', 'Glass_Side_R'] as const
export type GlassName = (typeof GLASS)[number]
export const LAMPS = [
  'Light_Head_L', 'Light_Head_R', 'Light_Tail_L', 'Light_Tail_R', 'Light_Brake_L', 'Light_Brake_R', 'Light_Reverse_L', 'Light_Reverse_R',
  'Light_Indicator_FL', 'Light_Indicator_FR', 'Light_Indicator_RL', 'Light_Indicator_RR',
] as const
export type LampName = (typeof LAMPS)[number]
export const WHEEL_TAGS = ['FL', 'FR', 'RL', 'RR'] as const

/** Material classes: index into the shader's material table. */
export const CLASSES = [
  'Paint', 'Carbon', 'Glass', 'Rubber', 'Rim', 'Chrome', 'Interior', 'Alcantara', 'Disc', 'Caliper', 'Underbody', 'Grille', 'Plate',
  'LightHead', 'LightTail', 'LightBrake', 'LightReverse', 'LightIndicator', 'LightLens', 'RimBlur', 'Screen',
] as const
export type ClassName = (typeof CLASSES)[number]
export const C = Object.fromEntries(CLASSES.map((n, i) => [n, i])) as Record<ClassName, number>
/** rows CLASSES.length.. hold materials whose name we do not know, with the values stored in the GLB */
export const CLASS_ROWS = 32
