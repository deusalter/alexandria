/* One list of what you can do from where you are. The keyboard runs it (keys.js), Settings prints it, Search
   offers it, and the desktop's menus name it by id. What every place can do is in everywhere.js.
     command({ id, name, keys: ['G', 'Ctrl K'], group, run, when, slow })
       when   it is there only while this returns true
       slow   waits a moment after its key, in case you had begun to type */
const list = new Map();

/** Adds one. Returns a function that takes it away again. */
export function command(c) {
  list.set(c.id, c);
  return () => { if (list.get(c.id) === c) list.delete(c.id); };
}
export const commands = () => every().filter(c => !c.when || c.when());
/** Those that cannot be run just now too. */
export const every = () => [...list.values()];
export const commandFor = key => commands().find(c => c.keys && c.keys.includes(key));
export function run(id, ...given) {
  const c = list.get(id);
  if (!c || (c.when && !c.when())) return false;
  c.run(...given);
  return true;
}

// ---------- the names of keys ----------
const NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', ' ': 'Space', Backspace: '⌫' };
/** What a key press is called: 'G', '?', 'Ctrl K', 'Shift D', 'Alt ←'. Command counts as Ctrl. */
export function keyName(e) {
  // On many keyboards a sign such as @ is typed with AltGr, which arrives as Ctrl and Alt together.
  const sign = e.key.length === 1 && e.getModifierState && e.getModifierState('AltGraph');
  const code = e.altKey && !sign && /^(?:Key|Digit)(.)$/.exec(e.code || '');
  const letter = code || /^[a-z]$/i.test(e.key), key = code ? code[1] : NAMES[e.key] || (letter ? e.key.toUpperCase() : e.key);
  return [!sign && (e.ctrlKey || e.metaKey) && 'Ctrl', !sign && e.altKey && 'Alt', e.shiftKey && (letter || e.key.length > 1) && 'Shift', key].filter(Boolean).join(' ');
}
/** e.key, except that with Alt held it is still the letter: Option on a Mac reports the sign it would type (Option T is †).
 *  A dead key (Option N) is left as it is, since its mark would be typed all the same. */
export function altKeyName(e) {
  if (!e.altKey || e.key.length !== 1 || /^[a-z]$/i.test(e.key) || e.getModifierState?.('AltGraph')) return e.key;
  const code = /^Key([A-Z])$/.exec(e.code || '');
  return code ? (e.shiftKey ? code[1] : code[1].toLowerCase()) : e.key;
}
const mac = /mac/i.test(navigator.platform) || (typeof window !== 'undefined' && window.alexandriaDesktop?.platform === 'darwin');
/** The same, as it is written on this computer's keyboard. */
export const keyLabel = key => (mac ? String(key).replace(/\bCtrl /g, '⌘ ').replace(/\bAlt /g, '⌥ ').replace(/\bShift /g, '⇧ ') : key);
