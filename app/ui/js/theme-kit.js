/* Everything a theme may use from the app, and nothing else: import * as kit from '../../js/theme-kit.js'.
   The same object is the third argument of every slot. Documented in docs/THEMES.md. */
export { A, AGENTS, agentName, date } from './archive.js';
export { esc, h, lead, md } from './dom.js';
export { registerGraph } from './places/graph.js';
export { go, lastText, openLabel } from './router.js';
export { scale } from './scale.js';
export { state } from './state.js';
export { store } from './store.js';
export { currentTheme, registerTheme } from './themes.js';
