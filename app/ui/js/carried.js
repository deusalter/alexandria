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
