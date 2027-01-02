/* Small helpers shared by the Reader and Studio's Beside pane, so opening Studio
   does not statically load the Reader, Aloud, or Book Questions modules. */
import { putNote } from '../archive.js';
import { h } from '../dom.js';
import { emptyState } from '../pieces.js';

export const remember = (action, a) => putNote(a.id, action === 'remove' ? null : a);
export const unsaved = () => dispatchEvent(new Event('ax:unsaved'));
export const asset = (work, src) => `/api/works/${encodeURIComponent(work)}/${src}`; // a picture is written down as assets/<name>
export const stuck = (message, again) => h('div', { class: 'page reading reader' }, emptyState(message, { label: 'Try again', onclick: again }));
