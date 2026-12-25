import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/** Large files are fetched when a player needs them; everything else is stored when the service worker is installed. */
const LATER = /^(models|textures)\//, NEVER = /^(sw\.js|.*\.map|.*\.woff|assets\/(basis_transcoder|archivo-vietnamese).*)$/

/** Writes dist/sw.js from tools/sw.js with the list of files of this build and what each of them contains. */
export function pwa(): Plugin {
  let out = 'dist'
  return {
    name: 'apex-pwa', apply: 'build',
    configResolved(c) { out = c.build.outDir },
    closeBundle() {
      const all: string[] = [], walk = (d: string) => { for (const n of readdirSync(join(out, d))) { const f = d ? `${d}/${n}` : n; if (statSync(join(out, f)).isDirectory()) walk(f); else if (!NEVER.test(f)) all.push(f) } }
      walk('')
      const hash = (f: string) => createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 10)
      const shell = all.filter((f) => !LATER.test(f)).sort(), files = Object.fromEntries(all.filter((f) => LATER.test(f)).sort().map((f) => [f, hash(f)]))
      const build = createHash('sha256').update(shell.map((f) => f + hash(f)).join()).digest('hex').slice(0, 10)
      writeFileSync(join(out, 'sw.js'), readFileSync('tools/sw.js', 'utf8').replace('__BUILD__', build).replace('[/* SHELL */]', JSON.stringify(shell)).replace('{/* FILES */}', JSON.stringify(files)))
      const size = shell.reduce((s, f) => s + statSync(join(out, f)).size, 0)
      this.info?.(`service worker: ${shell.length} files (${(size / 1e6).toFixed(1)} MB) stored at once, ${Object.keys(files).length} on demand`)
    },
  }
}

/** Rapier ships its WASM as four megabytes of text inside the script. A real file is smaller, compiles while it downloads and is held in memory once. */
export function rapierWasm(): Plugin {
  const HEAD = 'module_or_path:oC.toByteArray("'
  let ref = ''
  return {
    name: 'apex-rapier-wasm', apply: 'build', enforce: 'pre',
    transform(code, id) {
      if (!/rapier3d-compat.*rapier\.mjs/.test(id)) return
      const at = code.indexOf(HEAD), start = at + HEAD.length, end = code.indexOf('").buffer', start)
      if (at < 0 || end < 0) { this.warn('the WASM is not where it used to be; it stays inside the script'); return }
      ref = this.emitFile({ type: 'asset', name: 'rapier.wasm', source: Buffer.from(code.slice(start, end), 'base64') })
      return { code: `${code.slice(0, at)}module_or_path:fetch(new URL('__RAPIER_WASM__',document.baseURI))${code.slice(end + '").buffer'.length)}`, map: null }
    },
    // the file name carries a hash that is only known at the end; it sits next to index.html, not next to the script
    generateBundle(_, bundle) {
      if (ref) for (const f of Object.values(bundle)) if (f.type === 'chunk') f.code = f.code.replace('__RAPIER_WASM__', this.getFileName(ref))
    },
  }
}
