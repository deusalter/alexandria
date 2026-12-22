/* Alexandria's interface. Loads only the worn theme and opening place first, then starts;
   the rest load when idle or on first use (loader.js). */
import { start } from './shell.js';
import { state } from './state.js';
import { store } from './store.js';
import { go, redraw } from './router.js';
import { refresh } from './archive.js';
import { setLight, toggleLight, userSetTheme } from './themes.js';

// The desktop window (desktop/main.mjs) works the page through these. Nothing in the page itself uses them.
window.AX = { state, store, go, render: redraw, setLight, toggleLight, userSetTheme, live: { refreshCorpus: () => refresh() } };

start();
