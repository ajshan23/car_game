/**
 * Isolated test benches: /sandbox.html?s=<name> mounts the default export of src/sandbox/<name>.tsx.
 * Each bench owns its page. Set window.__ready = true once it is worth a screenshot.
 */
import { createRoot } from 'react-dom/client'
import '../debug'
const benches = import.meta.glob<{ default: React.ComponentType }>('./*.tsx')
const name = new URLSearchParams(location.search).get('s') ?? 'smoke'
const load = benches[`./${name}.tsx`]
if (!load) document.body.textContent = `No bench "${name}". Available: ${Object.keys(benches).join(', ')}`
else load().then(({ default: Bench }) => createRoot(document.getElementById('root')!).render(<Bench />))
