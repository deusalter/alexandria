/* Bringing a draft in: #bring-in. The whole draft and its cuts, before any of it is kept. In ui/desk/bringin.js. */
import { makeBringIn } from '../../desk/bringin.js';
import { handLine } from '../whole.js';
import { api, refresh } from '../archive.js';
import { openMenu } from '../menu.js';
import { nothing } from '../pieces.js';
import { go } from '../router.js';

export function mount(main, _route, ctx) {
  const bring = makeBringIn({ host: main, api, menu: openMenu, nothing, done: async (ms) => { await refresh(); go('#studio/' + ms.id + '/01', { replace: true }); } });
  ctx.onKey(['Escape'], () => ctx.back());
  return { key: bring.key, focus: bring.focus, destroy: bring.destroy, bring };
}
