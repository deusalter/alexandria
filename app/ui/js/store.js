/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api } from './archive.js';

let memory = { ...window.ALEXANDRIA_STATE };
const timers = Object.create(null);
const unsent = new Set();        // keys whose value the server has not been told yet
const inFlight = new Set();      // keys currently being sent, so a closing tab does not drop them
let sending = Promise.resolve(); // one after the other, so that an older value never arrives last

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  /** Whether a saved reading place exists for this chapter. */
  hasPlace(textId) { return Object.entries(memory).some(([k, v]) => k.startsWith('place.') && v && v.textId === textId); },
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

const canKeepalive = (key, value) => {
  try { return JSON.stringify({ key, value }).length <= 32768; } catch { return false; }
};

async function send(key, opts) {
  if (!unsent.delete(key)) return;
  const value = memory[key];
  const reqOpts = opts || (canKeepalive(key, value) ? { keepalive: true } : undefined);
  inFlight.add(key);
  try { await api('PUT', '/api/state', { key, value }, reqOpts); }
  finally { inFlight.delete(key); }
}

// The window closes: whatever is still waiting or in flight goes now, and outlives the page.
addEventListener('pagehide', () => {
  for (const key of new Set([...unsent, ...inFlight])) {
    clearTimeout(timers[key]);
    unsent.add(key);
    send(key, canKeepalive(key, memory[key]) ? { keepalive: true } : undefined).catch(() => {});
  }
});
