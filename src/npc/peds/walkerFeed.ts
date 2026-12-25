import { createWalkers } from '../walkers'
export const MAX_PEDS = 128
/** The live pedestrian positions, shared with the traffic brain. */
export const pedWalkers = createWalkers(MAX_PEDS)
