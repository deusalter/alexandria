import { api } from './archive.js';
import { store } from './store.js';
import { configureCounts, createBookPageModel } from './places/book-pages-count.js';
import { registerBookPageModel } from './found-headings.js';
import { hand } from './hand.js';
import { chosenFace } from './typefaces.js';
import { scale, textZoom } from './scale.js';

registerBookPageModel(createBookPageModel);

configureCounts(id => {
  const t = store.get('type', {}), tune = hand.layout.tune || {};
  return [innerWidth, innerHeight, scale * textZoom(), tune.size ?? t.size ?? 20,
    tune.leading ?? t.leading ?? 1.56, tune.measure ?? t.chars ?? 66, t.edge || 'even',
    chosenFace(store, 'reading', id), document.documentElement.dataset.theme, !!t.ownChars, !!t.ownSize];
}, row => api('PUT', '/api/book-pages', row, { keepalive: true }));
