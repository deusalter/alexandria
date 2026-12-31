/* Lightweight door to Ask and Arrange so boot does not pull in ask.js, leaf.js, dialogue.js and arrange.js. */
import { api } from './archive.js';
import { partSheet } from './loader.js';

let askImpl = null;
let askLoading = null;
let arrangeImpl = null;

export function registerAsk(mod) {
  askImpl = mod;
}

export function registerArrange(mod) {
  arrangeImpl = mod;
}

function loadAsk() {
  if (askImpl) return Promise.resolve(askImpl);
  return (askLoading ||= Promise.all([
    import('./ask.js'),
    partSheet('ask'),
    partSheet('arrange'),
    partSheet('mind'),
    partSheet('notes'),
  ]).then(([m]) => (askImpl = m)).catch(e => { askLoading = null; throw e; }));
}

export const askOpen = () => (askImpl ? askImpl.askOpen() : false);
export const closeAsk = (...args) => { if (askImpl) return askImpl.closeAsk(...args); };
export const backOutOfAsk = (...args) => { if (askImpl) return askImpl.backOutOfAsk(...args); };
export const askOnRedraw = (...args) => { if (askImpl) return askImpl.askOnRedraw(...args); };
export const openAsk = (...args) => (askImpl ? askImpl.openAsk(...args) : loadAsk().then(m => m.openAsk(...args)).catch(e => console.error(e)));
export const openQuickAsk = (...args) => (askImpl ? askImpl.openQuickAsk(...args) : loadAsk().then(m => m.openQuickAsk(...args)).catch(e => console.error(e)));
export async function takeUp() {
  if (askImpl) return askImpl.takeUp();
  const got = await api('POST', '/api/answers/left');
  if (!got?.morning && !got?.conversations?.length) return;
  const mod = await loadAsk();
  return mod.takeUp(got);
}
export const glossOf = (...args) => (askImpl ? askImpl.glossOf(...args) : null);

export const arrangeOpen = () => (arrangeImpl ? arrangeImpl.arrangeOpen() : false);
export const closeArrange = (...args) => { if (arrangeImpl) return arrangeImpl.closeArrange(...args); };
