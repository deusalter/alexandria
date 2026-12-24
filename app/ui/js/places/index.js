/* Every place, by the first word of its address. To replace one, change its line here. */
import { h, looks } from '../dom.js';
import * as library from './library.js';
import * as morning from './morning.js';
import * as reader from './reader.js';
import * as studio from './studio.js';
import * as yourMemory from './your-memory.js';
import * as agentsMemory from './agents-memory.js';
import * as discoveries from './discoveries.js';
import * as graph from './graph.js';
import * as gathered from './gathered.js';
import * as settings from './settings.js';

/** A place you only go to now and then is fetched when you do, so opening the app stays light. Its looks go between the mind's
    and those of what lies over a page. */
const whenOpened = (load, ...names) => {
  let place = null;
  return {
    mount(main, r, app) {
      if (place) return place.mount(main, r, app);
      let left = false;
      Promise.all([load(), ...names.map(n => looks(n))]).then(([m]) => { place = m; if (!left) app.again(); }).catch(e => { console.error(e); if (!left) main.append(h('p', { class: 'err', role: 'alert' }, 'This place failed to draw: ' + e.message)); });
      return { late: true, destroy() { left = true; } };
    },
  };
};

export const places = {
  morning,
  library,
  reader,
  studio,
  'human-memory': yourMemory,
  'agent-memory': agentsMemory,
  discovery: discoveries,
  graph,
  gathered, // what an agent laid side by side: no place of its own in the bar
  settings,
  export: whenOpened(() => import('./export.js')),
  'bring-in': whenOpened(() => import('./bring-in.js')),
  sources: whenOpened(() => import('./sources.js')),
  questions: whenOpened(() => import('./questions.js')),
  proposed: whenOpened(() => import('./proposed.js'), 'errands', 'two'), // notes agents would write in a margin
  errands: whenOpened(() => import('./errands.js'), 'errands', 'two'), // what agents were sent to read: marked in the bar as Discoveries
  two: whenOpened(() => import('./two.js'), 'errands', 'two'), // two agents on one question
  versions: whenOpened(() => import('./versions.js')), // two versions of one page: no place of its own in the bar
  days: whenOpened(() => import('./days.js')), // one page on an earlier day: no place of its own in the bar
};
