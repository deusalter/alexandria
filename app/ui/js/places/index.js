/* Every place, by the first word of its address. To replace one, change its line here.
   No place's module comes with the start: it is fetched when the place is first opened, or once the app has gone quiet
   (js/loader.js). The opening screens wait for their own sheets only; every other one waits for all of them. */

/** A place that is fetched when you first go to it. css: sheets of its own that index.html does not list (js/dom.js). */
const whenOpened = (load, ...css) => ({ load, css });
/** One the app can open on: it waits for these sheets and no others, so that opening stays light. */
const opening = (load, ...only) => ({ load, only });

export const places = {
  morning: opening(() => import('./morning.js'), 'morning', 'library', 'stand', 'details', 'mind', 'notes'), // the page a day can open on: your shelf lies behind it
  library: opening(() => import('./library.js'), 'library', 'stand'),
  // A saved place can open directly in the Reader. Include its side panels,
  // evidence picker and chapter notes even before the first idle callback.
  reader: opening(() => import('./reader.js'), 'page', 'desk', 'citing', 'team', 'library', 'stand', 'details',
    'agents-see', 'errands', 'two', 'edge', 'questions', 'notes', 'mind', 'ask', 'arrange'),
  'your-reading': opening(() => import('./your-reading.js'), 'your-reading'),
  // Start the editor and its command tree alongside the place, waiting only for Studio's own sheets.
  studio: opening(() => Promise.all([
    import('./studio.js'), import('../../studio/index.js'), import('../../vendor/codemirror/commands.js'),
  ]).then(([studio]) => studio), 'page', 'desk', 'home', 'projects', 'studio-table', 'citing', 'suggesting', 'team', 'near', 'edge', 'errands', 'two', 'notes', 'mind', 'ask', 'arrange'),
  'human-memory': whenOpened(() => import('./your-memory.js')),
  graph: opening(() => Promise.all([import('./graph.js'), import('../mind/graph-card.js'), import('../mind/first-sight.js')]).then(([graph]) => graph), 'graph', 'mind', 'ask'),
  gathered: whenOpened(() => import('./gathered.js')), // what an agent laid side by side: no place of its own in the bar
  settings: { ...whenOpened(() => import('./settings.js')), themes: true }, // it shows every theme
  export: whenOpened(() => import('./export.js')),
  'bring-in': whenOpened(() => import('./bring-in.js')),
  sources: whenOpened(() => import('./sources.js')),
  questions: whenOpened(() => import('./questions.js')),
  proposed: whenOpened(() => import('./proposed.js'), 'errands', 'two'), // notes agents would write in a margin
  errands: whenOpened(() => import('./errands.js'), 'errands', 'two'), // what agents were sent to read
  two: whenOpened(() => import('./two.js'), 'errands', 'two'), // two agents on one question
  versions: whenOpened(() => import('./versions.js')), // two versions of one page: no place of its own in the bar
  days: whenOpened(() => import('./days.js')), // one page on an earlier day: no place of its own in the bar
  pharos: whenOpened(() => import('./pharos.js'), 'pharos'), // the Pharos arrival scene: full-bleed, opened from Settings or first visit
  nowhere: whenOpened(() => import('./nowhere.js')), // where the server sends you from an address that is none (server/static.mjs)
};
