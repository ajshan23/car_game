import { create } from 'zustand'

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const standalone = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** How the game can be put on the home screen from here: by the browser's own dialog, by hand on Apple devices, or not at all. */
export const useInstall = create<{ how: 'prompt' | 'share' | null }>(() => ({ how: apple && !standalone() ? 'share' : null }))
let waiting: InstallPrompt | null = null
export async function install() {
  if (!waiting) return
  const w = waiting
  waiting = null
  await w.prompt()
  if ((await w.userChoice).outcome === 'accepted') void navigator.storage?.persist?.()
  useInstall.setState({ how: null })
}

/** Registers the service worker of a production build and hands it what this visit has already loaded, so the next start needs no network. */
export function startPwa() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); waiting = e as InstallPrompt; useInstall.setState({ how: 'prompt' }) })
  addEventListener('appinstalled', () => { waiting = null; useInstall.setState({ how: null }) })
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(() => navigator.serviceWorker.ready).then((r) => {
      const keep = () => r.active?.postMessage({ keep: performance.getEntriesByType('resource').map((e) => e.name) })
      // once when the city should be in, and again later for whatever came after
      setTimeout(keep, 20_000); setTimeout(keep, 90_000)
    }).catch((e) => console.warn('[pwa] works online only:', e))
  })
}

/** Phones: hide the browser's bars and stay sideways while driving. Needs a recent tap; browsers that cannot simply refuse. */
export function immerse() {
  const d = document.documentElement
  if (standalone() || document.fullscreenElement || !d.requestFullscreen) return
  d.requestFullscreen({ navigationUI: 'hide' }).then(() => (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape')).catch(() => undefined)
}
