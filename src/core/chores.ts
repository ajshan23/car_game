import { tracked } from './assets'
import { budget } from './budget'
import { registerSystem } from './loop'

/**
 * Pictures that are drawn once at the start: trees and spectators for the distance. Drawn in one go they keep the graphics chip
 * busy for so long that a phone takes it away from the page. So they wait here and a few are done each frame, behind the loading
 * screen, which counts them like any file still on its way.
 */
const queue: { step: () => void; done?: () => void }[] = []

export function chores(steps: (() => void)[]): Promise<void> {
  return tracked(new Promise<void>((done) => steps.forEach((step, i) => queue.push({ step, done: i === steps.length - 1 ? done : undefined }))))
}
registerSystem('world', () => { for (let n = budget().chores; n > 0 && queue.length; n--) { const c = queue.shift()!; c.step(); c.done?.() } }, -200)
