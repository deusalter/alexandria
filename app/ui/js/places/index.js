/* Every place, by the first word of its address. To replace one, change its line here.
   A line names the place's module and the sheets that are its own. Neither comes with the start: both are fetched when the
   place is first opened, or once the app has gone quiet (js/loader.js). */

/** A place and its sheets, css/<name>.css. One that names none gets every sheet that waits: slower, never bare. */
const whenOpened = (load, ...names) => ({ load, css: names.length ? names : null });
/** One with no sheet to wait for. */
const plain = load => ({ load, css: [] });

export const places = {
  morning: whenOpened(() => import('./morning.js'), 'morning', 'library', 'stand', 'details'), // the page a day can open on: your shelf lies behind it
  library: whenOpened(() => import('./library.js'), 'library', 'stand', 'details'),
  reader: whenOpened(() => import('./reader.js'), 'page', 'desk', 'questions'), // the desk's: its contents list; questions: the evidence picker
  studio: whenOpened(() => import('./studio.js'), 'page', 'desk', 'citing', 'suggesting', 'near', 'sources', 'questions'),
  'human-memory': whenOpened(() => import('./your-memory.js'), 'versions', 'edge'),
  'agent-memory': plain(() => import('./agents-memory.js')),
  discovery: plain(() => import('./discoveries.js')),
  graph: plain(() => import('./graph.js')),
  gathered: plain(() => import('./gathered.js')), // what an agent laid side by side: no place of its own in the bar
  settings: { ...whenOpened(() => import('./settings.js'), 'settings', 'agents-see', 'backup'), themes: true }, // it shows every theme
  export: whenOpened(() => import('./export.js'), 'press'),
  'bring-in': whenOpened(() => import('./bring-in.js'), 'bringin'),
  sources: whenOpened(() => import('./sources.js'), 'page', 'desk', 'sources'),
  questions: whenOpened(() => import('./questions.js'), 'page', 'suggesting', 'questions', 'table'), // page, suggesting: the Ask strip on the table
  errands: whenOpened(() => import('./errands.js'), 'errands', 'two'), // what agents were sent to read: marked in the bar as Discoveries
  two: whenOpened(() => import('./two.js'), 'errands', 'two'), // two agents on one question
  versions: whenOpened(() => import('./versions.js'), 'versions'), // two versions of one page: no place of its own in the bar
  days: whenOpened(() => import('./days.js')), // one page on an earlier day: no place of its own in the bar
};
