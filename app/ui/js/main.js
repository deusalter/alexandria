/* Alexandria's interface. The themes register themselves, in the order the menu shows them; then it starts. */
import { askBox } from './ask-box.js'; // first: while a question is up it hears every key before anything else does
import '../themes/mordant/theme.js';
import '../themes/zwischenraum/theme.js';
import '../themes/proof/theme.js';
import '../themes/habitus/theme.js';
import '../themes/engine/theme.js';
import '../themes/legenda/theme.js';
import '../themes/glossa/theme.js';
import '../themes/fairsheet/theme.js';
import '../themes/selvedge/theme.js';
import '../themes/tacet/theme.js';
import '../themes/lucubration/theme.js';
import { announce } from './check.js';
import './carried.js';
import './names.js';
import { run } from './commands.js';
import { listen } from './live.js';
import { keeps } from './mind/keeping.js';
import { start } from './shell.js';
import { state } from './state.js';
import { store } from './store.js';
import { back, forward, go, redraw, step } from './router.js';
import { api, refresh } from './archive.js';
import { setLight, toggleLight, userSetTheme } from './themes.js';

import { configureCounts } from './places/book-pages-count.js';
import { hand } from './hand.js';
import { chosenFace } from './typefaces.js';
import { scale, textZoom } from './scale.js';

configureCounts(id => {
  const t = store.get('type', {}), tune = hand.layout.tune || {};
  return [innerWidth, innerHeight, scale * textZoom(), tune.size ?? t.size ?? 20,
    tune.leading ?? t.leading ?? 1.56, tune.measure ?? t.chars ?? 66, t.edge || 'even',
    chosenFace(store, 'reading', id), document.documentElement.dataset.theme, !!t.ownChars, !!t.ownSize];
}, row => api('PUT', '/api/book-pages', row, { keepalive: true }));

// A file let go where nothing takes it: the browser would leave the app to show it.
for (const kind of ['dragover', 'drop']) addEventListener(kind, (e) => { if (!e.defaultPrevented && e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });

// The cursor rests when you do (caret.js). Fetched when you are first in a field.
const writing = () => { if (document.activeElement?.matches('input, textarea, [contenteditable]')) { removeEventListener('focusin', writing); import('./caret.js').catch(() => addEventListener('focusin', writing)); } }; // you left just then: next time
addEventListener('focusin', writing); writing();

// The desktop window (desktop/main.mjs) works the page through these. Nothing in the page itself uses them.
window.AX = { state, store, go, back, forward, step, commands: { run }, render: redraw, setLight, toggleLight, userSetTheme, live: { refreshCorpus: (changes = []) => refresh(changes) } };
window.addEventListener('alexandria:nav', (e) => {
  const d = e.detail;
  if (d && (d.dir === 'back' || d.dir === 'forward')) step(d.dir, d.via || 'menu');
});

const isPreview = new URLSearchParams(location.search).has('preview');
if (isPreview) document.body.classList.add('in-preview');

// Before that window closes, the archive is told where you are and how you left things: the app ends right after, and the
// next start has another address, so nothing the page kept for itself is found again. An archive that does not answer
// holds nobody up, and you are not asked about it.
if (!isPreview) keeps(() => Promise.race([store.settled(), new Promise(r => setTimeout(r, 1500))]).then(() => true));

window.alexandriaDesktop?.onMemoryAdded?.(({ id }) => {
  refresh(id ? [{ kind: 'memory', action: 'added', id }] : []).catch(() => {});
});

window.alexandriaDesktop?.onRightMenu?.((menu, choose) => import('./right-menu.js').then(m => m.rightMenu(menu, choose), () => {}));

window.alexandriaDesktop?.onQuestion?.(askBox); // the module is here from the start: the question may be that the archive stopped answering

start();
if (!isPreview) {
  listen();
  setTimeout(announce, 6000); // what the check found before this window was here
}
