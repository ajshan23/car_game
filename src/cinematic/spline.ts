export type Vec3 = readonly [number, number, number]
export type Ease = 'linear' | 'in' | 'out' | 'inOut'
export const ease = (k: Ease, t: number) => (k === 'in' ? t * t * (2 - t) : k === 'out' ? 1 - (1 - t) * (1 - t) * (1 + t) : k === 'inOut' ? t * t * t * (t * (t * 6 - 15) + 10) : t)

/**
 * Cubic Hermite through unevenly timed keys, with Catmull-Rom tangents from the neighbouring keys.
 * Velocity is continuous at every key, so a move with several keys has no hitches.
 */
export function sample(times: readonly number[], get: (i: number) => number, t: number): number {
  const n = times.length
  if (n === 1 || t <= times[0]) return get(0)
  if (t >= times[n - 1]) return get(n - 1)
  let i = 0
  while (t > times[i + 1]) i++
  const t0 = times[i], h = times[i + 1] - t0, a = get(i), b = get(i + 1), u = (t - t0) / h
  const m0 = i > 0 ? (b - get(i - 1)) / (times[i + 1] - times[i - 1]) : (b - a) / h
  const m1 = i + 2 < n ? (get(i + 2) - a) / (times[i + 2] - t0) : (b - a) / h
  const u2 = u * u, u3 = u2 * u
  return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * b + (u3 - u2) * h * m1
}
