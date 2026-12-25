/**
 * Whether the highway is what stands in the scene. It follows `arena.highway` in ../layout, except while a run is started again:
 * then the arena is the city's for a few frames, but the highway stays up and the city hidden. Only ../create.ts changes it.
 */
export const scenery = { highway: false, /** every part of it is up and has been drawn at least once */ complete: false }
