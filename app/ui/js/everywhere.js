/* What you can do from every place, in the order it is shown. The keys of a single place are listed at the
   foot, for Settings; the place itself answers to them (ctx.onKey). */
import { openAsk } from './ask.js';
import { command } from './commands.js';
import { goTo } from './goto.js';
import { hand } from './hand.js';
import { graphHost } from './places/graph.js';
import { PLACES, back, behind, go } from './router.js';
import { currentTheme, nextTheme, toggleLight } from './themes.js';

export function addEverywhere() {
  for (const p of PLACES) command({ id: 'go.' + p.id, name: p.name, keys: [p.key], group: 'Go', run: () => go('#' + p.id) });
  const all = [
    { id: 'search', name: 'Search', keys: ['/', 'G', 'Ctrl K'], group: 'Go', run: () => goTo(true) },
    { id: 'settings', name: 'Settings', keys: ['Ctrl ,'], group: 'Go', run: () => go('#settings') },
    { id: 'back', name: 'Back', keys: ['Alt ←'], group: 'Go', when: () => !!behind(), run: back },

    { id: 'ask', name: 'Ask an agent', keys: ['@'], group: 'Everywhere', run: () => openAsk() },
    { id: 'hand', name: 'Agents’ changes', keys: ['H'], group: 'Everywhere', slow: true, run: () => hand.toggle() },
    { id: 'step-back', name: 'Step back', group: 'Everywhere', when: () => hand.anyActive(), run: () => hand.stepBack() },
    { id: 'light', name: 'Day or night', keys: ['D'], group: 'Everywhere', slow: true, when: () => currentTheme().conditions.length > 1, run: toggleLight },
    { id: 'theme', name: 'Next theme', keys: ['T'], group: 'Everywhere', slow: true, run: nextTheme },
    { id: 'legend', name: 'The graph’s legend', group: 'Everywhere', when: () => graphHost.shown && !!(graphHost.spec() || {}).embed, run: () => graphHost.post({ type: 'graph.control', op: 'legend' }) },
    { id: 'keys', name: 'Keys', keys: ['?'], group: 'Everywhere', run: () => go('#settings/keys') },
  ];
  all.forEach(command);
}

/** Held down, not pressed: the page as it was before any agent touched it. */
export const HELD = { key: 'U', name: 'Without the agents' };

export const PLACE_KEYS = {
  library: [['← → ↑ ↓', 'Choose a book'], ['Page ↑ ↓', 'Letter or year'], ['Enter', 'Open it']],
  reader: [['[ ]', 'Chapter'], ['Space', 'Page'], ['M', 'Mark'], ['N', 'Note']],
  studio: [['[ ]', 'Chapter'], ['Enter', 'Write'], ['Esc', 'Leave the text']],
<<<<<<< HEAD
  'human-memory': [['F', 'Find'], ['N', 'New note'], ['[ ]', 'Note']],
  'agent-memory': [['[ ]', 'Agent'], ['↑ ↓', 'Thought']],
=======
  'human-memory': [['[ ]', 'Note']],
  'agent-memory': [['[ ]', 'Agent'], ['← →', 'Claim'], ['K', 'That is right'], ['C', 'Not so'], ['X', 'Forget it']],
>>>>>>> notes-design/daybook
  discovery: [['[ ]', 'Discovery'], ['K', 'Keep'], ['C', 'Contest'], ['X', 'Dismiss']],
  graph: [['Shift D', 'Ornament']],
};
