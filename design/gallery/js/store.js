// Private marks and notes, kept in localStorage. Keyed by a stable id (usually the image path or "kind:id").
const KEY = 'alexandria.gallery.picks.v1';
const PREF = 'alexandria.gallery.prefs.v1';
const listeners = new Set();

function load(k, fallback) {
  try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; }
}
let picks = load(KEY, {});
let prefs = load(PREF, {});

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch { /* storage full or disabled */ }
  listeners.forEach(fn => fn());
}
window.addEventListener('storage', e => { if (e.key === KEY) { picks = load(KEY, {}); listeners.forEach(fn => fn()); } });

export const store = {
  get: id => picks[id] || null,
  marked: id => !!picks[id]?.mark,
  note: id => picks[id]?.note || '',
  all: () => Object.entries(picks).map(([id, v]) => ({ id, ...v })).filter(p => p.mark || p.note).sort((a, b) => (b.t || 0) - (a.t || 0)),
  count: () => Object.values(picks).filter(p => p.mark || p.note).length,
  toggle(id, info = {}) {
    const p = picks[id] || {};
    picks[id] = { ...p, ...info, mark: !p.mark, t: Date.now() };
    if (!picks[id].mark && !picks[id].note) delete picks[id];
    save();
    return !!picks[id]?.mark;
  },
  setNote(id, note, info = {}) {
    const p = picks[id] || {};
    picks[id] = { ...p, ...info, note: String(note || '').slice(0, 4000), t: Date.now() };
    if (!picks[id].mark && !picks[id].note) delete picks[id];
    save();
  },
  remove(id) { delete picks[id]; save(); },
  clear() { picks = {}; save(); },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  pref(k, d) { return k in prefs ? prefs[k] : d; },
  setPref(k, v) { prefs[k] = v; try { localStorage.setItem(PREF, JSON.stringify(prefs)); } catch { /* */ } },
};
