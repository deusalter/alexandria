/* An address that is none, in the look you wear. */
import { h } from '../dom.js';
import { nothing } from '../pieces.js';

export function mount(main) {
  main.append(h('div', { class: 'page nowhere' }, nothing('There is no such page.', h('a', { class: 'primary', href: '#library' }, 'Library'))));
  return {};
}
