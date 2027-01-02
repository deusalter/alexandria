/* What you can do from every place, in the order it is shown. The keys of a single place are listed at the
   foot, for Settings; the place itself answers to them (ctx.onKey). */
import { chooseFiles } from './adding.js';
import { openAsk, openQuickAsk } from './ask.js';
import { emit } from './bus.js';
import { command, isMac } from './commands.js';
import { openNoteFinder, searchFor } from './search.js';
import { guideHere } from './guide.js';
import { hand } from './hand.js';
import { graphHost, readLegend } from './places/graph.js';
import { PLACES, ahead, back, behind, forward, go, goPlace, lastText } from './router.js';
import { isLeft, toggleFold } from './rail.js';
import { state } from './state.js';
import { travel } from './mind/travel.js';
import { currentTheme, nextTheme, toggleLight } from './themes.js';

/** The manuscript that is open in the Studio. */
const piece = () => (state.route?.arg || lastText('studio') || '').split('/')[0];

export function addEverywhere() {
  command({ id: 'go.morning', name: 'Morning page', keys: ['0'], group: 'Go', run: () => go('#morning') });
  for (const p of PLACES) command({ id: 'go.' + p.id, name: p.name, keys: [p.key], group: 'Go', run: () => goPlace(p.id) });
  const all = [
    { id: 'search', name: 'Search', keys: ['/', 'G', 'Ctrl K'], group: 'Go', run: () => searchFor(true) },
    { id: 'open-note', name: 'Open a note', keys: ['Ctrl O'], group: 'Go', run: () => openNoteFinder() },
    { id: 'settings', name: 'Settings', keys: ['Ctrl ,'], group: 'Go', run: () => goPlace('settings') },
    { id: 'export', name: 'Export', keys: ['Ctrl E'], group: 'Everywhere', when: () => state.route?.surface === 'studio' && !!piece(), run: () => go('#export/' + piece()) },
    { id: 'print-chapter', name: 'Print this chapter', keys: ['Ctrl P'], group: 'Everywhere', when: () => state.route?.surface === 'studio' && !!piece(), run: () => { const n = Number((state.route.arg || lastText('studio') || '').split('/')[1]); go('#export/' + piece() + (n ? '?chapter=' + n : '')); } },
    { id: 'only-page', name: 'Only the page', keys: ['Alt P'], group: 'Everywhere', when: () => state.route?.surface === 'studio' && !!document.querySelector('.writing-page:not(.blank-sheet) .cm-content'), run: () => emit('studio:only') },
    { id: 'sources', name: 'Sources', group: 'Everywhere', run: () => go('#sources') },
    { id: 'add-books', name: 'Add books', group: 'Everywhere', run: chooseFiles },
    { id: 'bring-in', name: 'Bring in a draft', group: 'Everywhere', run: () => go('#bring-in') },
    { id: 'questions', name: 'Questions', group: 'Everywhere', run: () => { const id = ((state.route?.surface === 'studio' ? state.route?.arg : lastText('studio')) || '').split('/')[0]; go(/^ms-[^/]+$/.test(id) ? '#questions/' + id : '#questions'); } },
    { id: 'errands', name: 'Reading reports', group: 'Everywhere', run: () => go('#errands') },
    { id: 'proposed', name: 'Proposed notes', group: 'Everywhere', run: () => go('#proposed') },
    { id: 'days', name: 'Earlier days', group: 'Everywhere', run: () => go('#days') },
    { id: 'classics', name: 'Ten classics', group: 'Go', run: () => go('#library/classics') },
    { id: 'guide', name: 'The guide', also: 'help', keys: ['F1'], group: 'Go', run: guideHere },
    { id: 'back', name: 'Back', keys: isMac ? ['Ctrl [', 'Alt ←'] : ['Alt ←'], group: 'Go', when: () => !!history.state?.besideNote || !!behind(), run: back },
    { id: 'forward', name: 'Forward', keys: isMac ? ['Ctrl ]', 'Alt →'] : ['Alt →'], group: 'Go', when: () => !!ahead(), run: forward },
    { id: 'toggle-rail', name: 'Navigation bar', keys: isMac ? ['Ctrl \\'] : ['Ctrl \\', 'Alt \\'], group: 'Everywhere', when: isLeft, run: () => toggleFold() },

    { id: 'ask', name: 'Ask an agent', keys: ['@'], group: 'Everywhere', run: () => openAsk() },
    { id: 'quick-ask', name: 'Quick question', keys: ['Alt Shift A'], group: 'Everywhere', run: () => openQuickAsk() },
    { id: 'hand', name: 'Agents’ changes', keys: ['H'], group: 'Everywhere', slow: true, run: () => hand.toggle() },
    { id: 'step-back', name: 'Step back', keys: ['⌫'], group: 'Everywhere', when: () => hand.anyActive(), run: () => hand.stepBack(travel) },
    { id: 'light', name: 'Day or night', keys: ['D'], group: 'Everywhere', slow: true, when: () => currentTheme().conditions.length > 1, run: toggleLight },
    { id: 'theme', name: 'Next theme', keys: ['T'], group: 'Everywhere', slow: true, run: nextTheme },
    { id: 'pictures', name: 'Pictures of your graph', group: 'Everywhere', run: () => go('#graph/pictures') },
    { id: 'graph-days', name: 'Your graph, day by day', group: 'Everywhere', run: () => go('#graph/days') },
    { id: 'legend', name: 'The graph’s legend', group: 'Everywhere', when: () => graphHost.shown && !!(graphHost.spec() || {}).embed, run: () => readLegend() },
    { id: 'keys', name: 'Keys', keys: ['?'], group: 'Everywhere', run: () => go('#settings/keys') },
  ];
  all.forEach(command);
}

/** Held down, not pressed: the page as it was before any agent touched it. */
export const HELD = { key: 'U', name: 'Without the agents’ changes' };

export const PLACE_KEYS = {
  library: [['F', 'Find a book'], ['← → ↑ ↓', 'Choose a book'], ['Page ↑ ↓', 'Letter or year'], ['Enter', 'Take down or read'], ['E', 'Details']],
  reader: [['C', 'Contents'], ['F', 'Search'], ['G', 'Go to page'], ['[ ]', 'Chapter'], ['Space ← →', 'Page'], ['J K', 'Sentence'], ['Shift J K', 'One more sentence with it'], ['. ,', 'Word'], ['M', 'Mark'], ['N', 'Note'], ['E', 'Explain'], ['Shift E', 'Evidence'], ['A', 'Ask about the words'], ['Shift A', 'Quick question'], ['W', 'Look up a word'], ['B', 'Bookmark'], ['L', 'Listen'], ['Z', 'A picture, larger'], ['O', 'The printed page of a PDF'], ['P', 'Pages'], [isMac ? 'Shift F / ⌃⌘ F' : 'Shift F / F11', 'Whole screen'], ['Y', 'Type']],
  studio: [['Ctrl I', 'Italic'], ['Ctrl B', 'Bold'], ['Ctrl U', 'Underline'], ['Ctrl Shift H', 'Mark'], ['Alt C', 'Contents'], ['Alt I', 'Chapter plan'], ['Alt M', 'Table'], ['Alt O', 'People'], ['Alt Page ↑ ↓', 'Chapter'], ['Alt ↑ ↓', 'Move text or a chapter'], ['Ctrl Enter', 'New chapter here'], ['Ctrl F', 'Find'], [isMac ? 'Ctrl Alt R' : 'Ctrl H', 'Replace'], ['Alt Delete', 'Keep one place as it is'], ['Ctrl Alt M', 'Note to yourself'], ['Ctrl Alt F', 'Footnote'], ['Ctrl Alt P', 'Picture'], ['Alt Z', 'A picture, larger'], ['@', 'Cite'], ['Alt S', 'Sources'], ['Alt V', 'Versions'], ['Alt J', 'Days'], ['Alt G', 'Edits'], ['Alt K', 'Ask for work'], ['Alt N', 'Next suggestion'], ['Alt T', 'Take it'], ['Alt L', 'Leave it'], ['Alt Shift T', 'Take all of its kind'], ['Alt W', 'What came beside it'], ['Alt Shift W', 'Put away this note'], ['Alt B', 'A book beside it'], ['Q', 'Quote from that book'], ['Alt R', 'Listen'], ['Alt Enter', 'Where a quotation is from'], ['Alt Y', 'Type']],
  'human-memory': [['Ctrl I', 'Italic'], ['Ctrl B', 'Bold'], ['Ctrl U', 'Underline'], ['Ctrl Shift H', 'Mark'], ['F', 'Find'], ['N', 'New note'], ['Alt W', 'Open the nearby note'], ['Alt Shift W', 'Put away this note'], ['Alt K', 'Ask for work'], ['[ ]', 'Note'], ['Alt ↑ ↓', 'Move a section'], ['F2', 'The signs of a table']],
  errands: [['[ ]', 'Claim'], ['← →', 'Passage'], ['K', 'Take it'], ['X', 'Leave it']],
  proposed: [['[ ]', 'Note'], ['K', 'Take it'], ['X', 'Leave it']],
  two: [['[ ]', 'Point'], ['← →', 'Passage'], ['K', 'Take it'], ['X', 'Leave it']],
  graph: [['/', 'Find'], ['P', 'Pictures'], ['Y', 'Days'], ['Space', 'Play the days'], ['F', 'The whole window'], ['L', 'What the marks mean'], ['Shift D', 'Without ornament']],
};
