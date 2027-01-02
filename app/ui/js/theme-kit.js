/* Everything a theme may use from the app, and nothing else: import * as kit from '../../js/theme-kit.js'.
   Documented in docs/THEMES.md. */
import { on, onWhileThere } from './bus.js';
export const onRoute = fn => on('route', fn);
export const onRailLayout = (el, fn) => onWhileThere(el, 'rail:layout', fn);
export { A, AGENTS, agentName, coverOf, date } from './archive.js';
export { esc, h, lead, md, picture, shape, wander } from './dom.js';
export { chapterCount, go, lastText, openLabel, readerTarget } from './router.js';
export { scale, textZoom } from './scale.js';
export { asYours, bookCloth, boundClothCss, boundCover, chosenSpine, clothTone, coverAspect, fitTitle, grid, hasPicture, isSpineChosen, noteShelfScroll, onBoard, pagesOf, pictureEdgeOf, sizesFor, spineFreeBand, stand, unknown } from './stand.js';
export { state } from './state.js';
export { store } from './store.js';
export { currentTheme, later, registerTheme } from './themes.js';
