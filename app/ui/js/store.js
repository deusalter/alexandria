/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api } from './archive.js';

let memory = { ...window.ALEXANDRIA_STATE };
const waiting = new Map(); // key -> timer: changes the server has not been told yet

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  set(key, value) {
    memory[key] = value;
    clearTimeout(waiting.get(key));
    waiting.set(key, setTimeout(() => send(key), key.startsWith('scroll.') ? 300 : 80));
  },
  /** Starts with nothing remembered. What is kept on disk stays until something new is set. */
  forget() { memory = {}; },
};

function send(key, opts) {
  clearTimeout(waiting.get(key)); waiting.delete(key);
  api('PUT', '/api/state', { key, value: memory[key] }, opts).catch(() => {});
}

// The window closes: whatever is still waiting goes now, and outlives the page.
addEventListener('pagehide', () => { for (const key of [...waiting.keys()]) send(key, { keepalive: true }); });
