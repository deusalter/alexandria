/* Bringing a draft in: #bring-in. The whole draft and its cuts, before any of it is kept. In ui/desk/bringin.js. */
import { makeBringIn } from '../../desk/bringin.js';
import { emit } from '../bus.js';
import { handLine } from '../whole.js';
import { api, refresh } from '../archive.js';
import { openMenu } from '../menu.js';
import { go } from '../router.js';

export function mount(main, _route, ctx) {
  const bring = makeBringIn({ host: main, api, menu: openMenu, line: handLine, done: async (ms) => { await refresh(); go('#studio/' + ms.id + '/01', { replace: true }); emit('import:kept'); } });
  ctx.onKey(['Escape'], () => ctx.back());
  return { key: bring.key, focus: bring.focus, destroy: bring.destroy, bring };
}
