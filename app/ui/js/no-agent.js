/* Where no agent is on this computer: the three you can get, each leading to its maker's own page. Nothing is asked of the
   network until you press one; it opens in your browser. */
import { AGENTS, agentName, api } from './archive.js';
import { h } from './dom.js';

export { NO_AGENT } from './ask.js';
const MAKERS = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli/',
  antigravity: 'https://antigravity.google/docs/cli/install',
};
const leads = (id, words, more) => h('a', { href: MAKERS[id], target: '_blank', rel: 'noreferrer noopener', ...more }, words);
/** For the row of one of them. */
export const getIt = id => leads(id, 'Get it', { class: 'word', 'aria-label': 'Get ' + agentName(id) });
/** For any place that needs one. */
export const getOne = () => {
  const [a, b, c] = AGENTS.map(id => leads(id, agentName(id), { class: 'mk-name', 'data-agent': id }));
  return h('span', { class: 'get-one' }, 'Get ', a, ', ', b, ' or ', c, '.');
};
/** Whether there is none. False while the server cannot say. */
export const noneHere = () => api('GET', '/api/agents').then(got => !(Array.isArray(got) ? got : got.agents).some(a => a.installed), () => false);
/** fn, when you come back to this window, perhaps with one of them installed. Returns the way to stop. */
export function comingBack(fn) {
  addEventListener('focus', fn);
  return () => removeEventListener('focus', fn);
}
