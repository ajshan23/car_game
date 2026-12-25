/**
 * Render a page on the real GPU and screenshot it.
 *   node tools/shot.mjs --url "/sandbox.html?s=world" --out shots/world.png [--wait 1500] [--w 1600 --h 900] [--dpr 1]
 *        [--eval "js run before the shot; may return a promise, result is printed"] [--steps steps.json] [--timeout 60000]
 * Refuses to start (exit 3) while another run has the browser or the machine is already busy.
 * Starts a private vite server on a free port (HMR off), so it never collides with other agents or the user's server.
 * Waits for window.__ready === true, then --wait ms. Prints page errors, fps and draw stats if window.__stats exists.
 * --steps: [{ "eval": "...", "wait": 500, "keys": ["KeyW"], "hold": 2000, "out": "shots/a.png" }, ...] run in order.
 */
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import os from 'node:os'
const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]
const W = +(a.w ?? 1600), H = +(a.h ?? 900), T = +(a.timeout ?? 60000)
/* One browser on this machine at a time, at low priority, and none at all while the machine is busy: the owner works on it too. */
const LOCK = join(os.tmpdir(), 'apex-shot.lock'), MAX_LOAD = os.cpus().length * 1.2, MAX_RUN = 4 * 60_000
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const refuse = (why) => { console.log(`[refused] ${why}`); process.exit(3) }
if (os.loadavg()[0] > MAX_LOAD) refuse(`load ${os.loadavg()[0].toFixed(0)} is above ${MAX_LOAD.toFixed(0)}; try again when the machine is quieter`)
const take = () => { try { writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true } catch { return false } }
if (!take()) {
  const pid = Number(readFileSync(LOCK, 'utf8'))
  if (alive(pid)) refuse(`another run (pid ${pid}) has the browser`)
  unlinkSync(LOCK)
  if (!take()) refuse('another run just started')
}
process.on('exit', () => { try { unlinkSync(LOCK) } catch { /* already gone */ } })
os.setPriority(10)

let server, base = a.base
if (!base && !/^file:|^https?:/.test(a.url)) {
  process.env.NO_HMR = '1'
  const { createServer } = await import('vite')
  server = await createServer({ logLevel: 'error', server: { port: 20000 + Math.floor(Math.random() * 20000), strictPort: false, hmr: false, watch: null, host: '127.0.0.1' } })
  await server.listen(); base = `http://127.0.0.1:${server.config.server.port}`
  const ad = server.httpServer.address(); if (ad && ad.port) base = `http://127.0.0.1:${ad.port}`
}
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
let code = 0
// never leave a browser behind when the run is cancelled or hangs
const quit = async (why) => { console.log(`[stopped] ${why}`); await b.close().catch(() => {}); process.exit(130) }
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => void quit(sig))
setTimeout(() => void quit('ran longer than 4 minutes'), MAX_RUN).unref()
try {
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +(a.dpr ?? 1) })
  const seen = new Set()
  const log = (k, m) => { const s = `[${k}] ${String(m).slice(0, 600)}`; if (!seen.has(s) && seen.size < 40) { seen.add(s); console.log(s) } }
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || m.text().startsWith('#')) log(m.type(), m.text()) })
  p.on('pageerror', (e) => { code = 1; log('pageerror', e.stack ?? e) })
  p.on('requestfailed', (r) => log('requestfailed', r.url()))
  p.on('response', (r) => { if (r.status() >= 400) log('http' + r.status(), r.url()) })
  await p.goto((base ?? '') + a.url)
  if (server || a.base) await p.waitForFunction(() => window.__ready === true, null, { timeout: T }).catch(() => { code = 1; console.log('[timeout] window.__ready never became true') })
  await p.waitForTimeout(+(a.wait ?? 800))
  if (a.eval) console.log('eval →', JSON.stringify(await p.evaluate(a.eval)))
  const save = async (o) => { mkdirSync(dirname(o), { recursive: true }); await p.screenshot({ path: o }); console.log('saved', o) }
  if (a.steps) for (const s of JSON.parse(readFileSync(a.steps, 'utf8'))) {
    if (s.eval) console.log('eval →', JSON.stringify(await p.evaluate(s.eval)))
    for (const k of s.keys ?? []) await p.keyboard.down(k)
    if (s.hold) await p.waitForTimeout(s.hold)
    for (const k of s.keys ?? []) await p.keyboard.up(k)
    if (s.wait) await p.waitForTimeout(s.wait)
    if (s.out) await save(s.out)
  }
  const st = await p.evaluate(() => window.__stats ?? null); if (st) console.log('stats', JSON.stringify(st))
  if (a.out) await save(a.out)
} finally { await b.close(); await server?.close() }
process.exit(code)
