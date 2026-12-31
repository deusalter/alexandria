/* What goes with the pointer when you carry a link: its words on a slip of the page, not the box the system draws with
   its address. Words you have chosen, and a picture, are drawn as they stand and are left alone. */
import { h } from './dom.js';

addEventListener('dragstart', (e) => {
  const link = e.target.closest?.('a[href]'), chosen = getSelection();
  if (!link || e.target.matches('img') || e.defaultPrevented || !e.dataTransfer || (!chosen.isCollapsed && chosen.containsNode(link, true))) return;
  const words = (link.getAttribute('aria-label') || link.innerText || link.textContent).replace(/\s+/g, ' ').trim(); if (!words) return;
  const slip = h('div', { class: 'carried-slip', 'aria-hidden': 'true' }, words.length > 90 ? words.slice(0, 90).replace(/\s+\S*$/, '') + ' …' : words);
  document.body.append(slip); e.dataTransfer.setDragImage(slip, 0, 0); setTimeout(() => slip.remove());
});

/* A link, a row or a cover of the app carried over something you write in puts nothing there: left to itself the browser
   types the address of the link. Words you have chosen go where you take them, and so does whatever comes from outside. */
const WRITTEN = 'input, textarea, [contenteditable]:not([contenteditable="false"])';
let thing = false;
const over = (e) => (e.target.nodeType === 1 ? e.target : e.target.parentElement)?.closest?.(WRITTEN);
const files = (e) => e.dataTransfer?.types.includes('Files') && (e.type === 'dragover' || e.dataTransfer.files.length);
const refuse = (e) => { if (thing && !e.defaultPrevented && over(e) && !files(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } };
// Before anything of the app adds its own to it: chosen words are already in there as text, a link and a picture as an address, a row not at all.
document.addEventListener('dragstart', (e) => { const has = e.dataTransfer?.types || []; thing = !has.length || has.includes('text/uri-list'); }, true);
for (const kind of ['dragover', 'drop']) {
  document.addEventListener(kind, (e) => { if (over(e)?.matches('.cm-content')) refuse(e); }, true);   // the Studio's page puts in by itself what is let go over it
  addEventListener(kind, refuse);   // everywhere else a place that takes the thing comes first
}
const done = () => { thing = false; };
for (const kind of ['dragend', 'pointermove', 'pointerdown']) document.addEventListener(kind, done, true);
addEventListener('drop', done);
