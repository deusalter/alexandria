/* Where no agent is on this computer: the three you can get, each leading to its maker's own page. Nothing is asked of the
   network until you press one; it opens in your browser. */
import { AGENTS, agentName } from './archive.js';
import { h } from './dom.js';
import { toAgentsSettings, yourAgents } from './yours.js';

export { NO_AGENT } from './ask.js';
export { toAgentsSettings };
const MAKERS = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli/',
  antigravity: 'https://antigravity.google/docs/cli/install',
};
const leads = (id, words, more) => h('a', { href: MAKERS[id], target: '_blank', rel: 'noreferrer noopener', ...more }, words);
/** For the row of one of them. */
export const getIt = id => leads(id, 'Get it', { class: 'word', 'aria-label': 'Get ' + agentName(id) });
/** For any place that needs one: those of the three that can do what is done there. */
export const getOne = (can = AGENTS) => {
  const all = AGENTS.filter(id => can.includes(id)).map(id => leads(id, agentName(id), { class: 'mk-name', 'data-agent': id }));
  return h('span', { class: 'get-one' }, 'Get ', all.flatMap((a, i) => [i === 0 ? '' : i === all.length - 1 ? ' or ' : ', ', a]), '.');
};
/** Which of your taken agents are here, or null while the server cannot say. */
export const whoIs = () => yourAgents({ force: true }).catch(() => null);
/** fn, when you come back to this window, perhaps with one of them installed. Returns the way to stop. */
export function comingBack(fn) {
  addEventListener('focus', fn);
  return () => removeEventListener('focus', fn);
}
