import { expect, it } from 'vitest'
import { cancelCrash, crashMoment, updateCrash } from '../src/cinematic/crash'
import { clock } from '../src/core/loop'

it('slow motion after a crash always ends, also when the game was paused in the middle of it', () => {
  clock.real = 100; clock.scale = 1
  crashMoment(15, 1); clock.real += 0.3; updateCrash()
  expect(clock.scale).toBeLessThan(0.5)
  // paused: wall time goes on and nobody calls updateCrash
  clock.real += 30; updateCrash()
  expect(clock.scale).toBe(1)
  crashMoment(15, 1); clock.real += 0.3; updateCrash(); clock.real += 30; cancelCrash()
  expect(clock.scale).toBe(1)
  // and it leaves other people's slow motion alone
  clock.scale = 0.5; clock.real += 1; updateCrash()
  expect(clock.scale).toBe(0.5); clock.scale = 1
})
