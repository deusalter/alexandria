/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api } from './archive.js';

let memory = { ...window.ALEXANDRIA_STATE };
const timers = Object.create(null);
const unsent = new Set();        // keys whose value the server has not been told yet
let sending = Promise.resolve(); // one after the other, so that an older value never arrives last

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  set(key, value, { immediate = false } = {}) {
    memory[key] = value;
    unsent.add(key);
    clearTimeout(timers[key]);
    if (immediate) {
      sending = sending.then(() => send(key)).catch(() => {});
      return;
    }
    timers[key] = setTimeout(() => { sending = sending.then(() => send(key)).catch(() => {}); }, /^(scroll|place)\./.test(key) ? 300 : 80);
  },
  /** Starts with nothing remembered. What is kept on disk stays until something new is set. */
  forget() { memory = {}; },
};

async function send(key, opts) {
  if (unsent.delete(key)) await api('PUT', '/api/state', { key, value: memory[key] }, opts);
}

// The window closes: whatever is still waiting goes now, and outlives the page.
addEventListener('pagehide', () => { for (const key of [...unsent]) send(key, { keepalive: true }).catch(() => {}); });
