/**
 * Everything solid that stands on the map, as pure data (no three.js), generated deterministically from layout.ts.
 * Physics builds colliders from it, visuals draw it, NPCs walk around it. Owner: world.
 *
 * OBSTACLES already contains buildings, tree trunks, stands, sea wall and map fence; only PROPS are separate (they can be knocked over).
 * Pedestrians have the strip 1.8 m to 4.5 m from the kerb to themselves; furniture stays within 1.8 m of it.
 */
export { BUILDINGS, CLOCK_TOWER, FLOOR_H, GROUND_FLOOR, PARAPET, PIER, YARDS, type Building, type BuildingStyle, type Yard } from './plan/buildings'
export { CROSSWALKS, PATHS, crosswalkDist, pathDist, type Crosswalk, type Path } from './plan/streets'
export { TREES, type Tree, type TreeKind } from './plan/trees'
export { BUS_STOPS, FOUNTAINS, GANTRY, HEDGES, OBSTACLES, PROPS, SCREENS, SEA_PARAPET, SIGNAL_POSTS } from './plan/furniture'
