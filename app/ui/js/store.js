/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive; the browser keeps a copy, for the moment before the server answers. */
import { api } from './archive.js';

const PREFIX = 'alexandria.';
const memory = Object.create(null);
const timers = Object.create(null);
let loaded = false;
let sending = Promise.resolve(); // one after the other: two at once would each write over what the other kept

export const store = {
  get(key, fallback) {
    if (key in memory) return memory[key];
    try { const v = localStorage.getItem(PREFIX + key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
  },
  set(key, value) {
    memory[key] = value;
    keepCopy(key, value);
    if (!loaded) return;
    clearTimeout(timers[key]);
    timers[key] = setTimeout(() => {
      delete timers[key];
      sending = sending.then(() => api('PUT', '/api/state', { key, value })).catch(() => {});
    }, key.startsWith('scroll.') ? 300 : 80);
  },
};

function keepCopy(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) {}
}

/** Reads what the server remembers, before the first place is drawn. Two seconds at most. */
export async function loadStore({ fresh = false } = {}) {
  if (fresh) {
    try { Object.keys(localStorage).filter(k => k.startsWith(PREFIX) && k !== 'alexandria.token').forEach(k => localStorage.removeItem(k)); } catch (e) {}
  } else {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    try {
      const res = await api('GET', '/api/state', null, { signal: ctrl.signal });
      const saved = (res && res.state) || res || {};
      if (typeof saved === 'object') for (const [k, v] of Object.entries(saved)) { memory[k] = v; keepCopy(k, v); }
    } catch (e) {} finally { clearTimeout(timer); }
  }
  loaded = true;
}
