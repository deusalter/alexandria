/* One list of what you can do from where you are. The keyboard runs it (keys.js), Settings prints it, Search
   offers it, and the desktop's menus name it by id. What every place can do is in everywhere.js.
     command({ id, name, keys: ['G', 'Ctrl K'], group, run, when, slow })
       when   it is there only while this returns true
       also   another word Search finds it by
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
/** What a key does, by its name. With Alt it does what it does alone. */
export const commandOf = name => commandFor(name) || (/^(Alt|Shift) /.test(name) ? commandFor(name.replace(/^\w+ /, '')) : undefined);
export function run(id, ...given) {
  const c = list.get(id);
  if (!c || (c.when && !c.when())) return false;
  c.run(...given);
  return true;
}

// ---------- the names of keys ----------
const NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', ' ': 'Space', Backspace: '⌫' };
const mac = /mac/i.test(navigator.platform) || (typeof window !== 'undefined' && window.alexandriaDesktop?.platform === 'darwin');
export const isMac = mac;

// ---------- "Alt" ----------
// The app's letter commands are held with Alt. On a Mac, Option is how letters are typed (ç ł ś, @ on a German keyboard),
// so there they are held with ⌃⌘. What is held, how it is written and what a screen reader hears are all decided here.
const macs = ['D', 'F', 'Q']; // ⌃⌘ with these is the Mac's own: look up a word, full screen, lock the screen
/** What the Keys page says of them while you type. A Mac's signs, such as / and @, have no ⌃⌘ form. */
export const whileTyping = () => (mac ? ['⌃⌘', `While\u00a0typing, except ${macs.join('\u00a0')}`] : ['Alt + key', 'While you type']);
/** The letter or figure of an "Alt" command, or ''. Never with Ctrl or AltGr down: that is somebody typing ł or @. */
export function altKey(e) {
  if (e.getModifierState?.('AltGraph') || !(mac ? e.ctrlKey && e.metaKey && !e.altKey : e.altKey && !e.ctrlKey && !e.metaKey)) return '';
  const code = /^(?:Key|Digit)(.)$/.exec(e.code || ''), key = /^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : code?.[1] || '';
  return mac && macs.includes(key) ? '' : key.toLowerCase();
}
/** ⌃⌘ pressed on a Mac for something that is not the app's: then nothing here answers it, ⌘F and ⌘D included. */
export const macsPress = e => mac && e.ctrlKey && e.metaKey && !altKey(e);
/** Whether a press is a Mac's Option, which belongs to writing: it types a sign, or moves by a word. */
export const optionWrites = e => mac && e.altKey && !e.ctrlKey && !e.metaKey;

/** What a key press is called: 'G', '?', 'Ctrl K', 'Shift D', 'Alt ←'. Command counts as Ctrl. */
export function keyName(e) {
  // On many keyboards a sign such as @ is typed with AltGr, which arrives as Ctrl and Alt together.
  const sign = e.key.length === 1 && e.getModifierState && e.getModifierState('AltGraph');
  if (macsPress(e)) return '';
  const own = !sign && altKey(e);
  if (own) return ['Alt', e.shiftKey && /[a-z]/.test(own) && 'Shift', own.toUpperCase()].filter(Boolean).join(' ');
  if (optionWrites(e) && (e.key.length === 1 || e.key === 'Dead')) return e.key; // only the sign it types
  const letter = /^[a-z]$/i.test(e.key), key = NAMES[e.key] || (letter ? e.key.toUpperCase() : e.key);
  return [!sign && (e.ctrlKey || e.metaKey) && 'Ctrl', !sign && e.altKey && 'Alt', e.shiftKey && (letter || e.key.length > 1) && 'Shift', key].filter(Boolean).join(' ');
}
/** Whether a press is held with Ctrl or Alt, so that it is a command while you write, too. */
export const heldKey = e => /^(Ctrl|Alt) /.test(keyName(e)) && !optionWrites(e);
const LETTERED = /(?<!Ctrl )\bAlt (?=(Shift )?[A-Z0-9]\b|\+ key)/g; // 'Alt T' and 'Alt + key', not 'Alt ←' or 'Ctrl Alt M'
const PLUS_MOD = /\b(Ctrl|Alt|Shift)\+(?=[A-Za-z0-9←→↑↓/\\,.\[\]?])/g;
/** The same, as it is written on this computer's keyboard. */
export const keyLabel = key => {
  const clean = String(key).replace(PLUS_MOD, '$1 ');
  return mac ? clean.replace(LETTERED, '⌃⌘ ').replace(/\bCtrl /g, '⌘ ').replace(/\bAlt /g, '⌥ ').replace(/\bShift /g, '⇧ ') : clean;
};
/** The same, as aria-keyshortcuts says it. */
export const ariaKeys = key => String(key).replace(LETTERED, mac ? 'Control+Meta+' : 'Alt+').replace(/\bCtrl /g, mac ? 'Meta+' : 'Control+').replace(/\bAlt /g, 'Alt+').replace(/\bShift /g, 'Shift+').replace(/[←→↑↓]|\bEsc\b/g, k => SAID[k]);
const SAID = { '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown', Esc: 'Escape' };
/** For a button that has a key: what it shows when pointed at. A screen reader has the name from the button: it is told the key, once. */
export const keyed = (key, name) => ({ title: name ? `${name} (${keyLabel(key)})` : keyLabel(key), 'aria-description': '', 'aria-keyshortcuts': ariaKeys(key) });
