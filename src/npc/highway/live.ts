import type { GameStore } from '@/core/store'

/** Out on the ring road, a kilometre from the city: nobody there to be seen, so its people are not even kept. */
export const onTheHighway = (g: Pick<GameStore, 'mode' | 'phase'>) => g.mode === 'highway' && (g.phase === 'roaming' || g.phase === 'finished')
