/* Everything a theme may use from the app, and nothing else: import * as kit from '../../js/theme-kit.js'.
   Documented in docs/THEMES.md. */
export { A, AGENTS, agentName, coverOf, date } from './archive.js';
export { esc, h, lead, md, picture } from './dom.js';
export { chapterCount, go, lastText, openLabel } from './router.js';
export { scale } from './scale.js';
export { fitTitle, grid, hasPicture, onBoard, sizesFor, stand } from './stand.js';
export { state } from './state.js';
export { store } from './store.js';
export { currentTheme, registerTheme } from './themes.js';
export { shape, wander } from '../studio/strand.js';
