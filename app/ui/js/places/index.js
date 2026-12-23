/* Every place, by the first word of its address. To add or replace one, change its line here: its module, and the
   stylesheets only it needs (the ones index.html marks data-lazy). Both are fetched when it is first opened, or when
   the app has gone quiet. A line that gives the module itself (import * as it), or no css, works too: it only loads more. */
export const places = {
  morning: { load: () => import('./morning.js'), css: ['morning', 'library', 'stand', 'details'] }, // the page a day can open on: your shelf lies behind it
  library: { load: () => import('./library.js'), css: ['library', 'stand', 'details'] },
  reader: { load: () => import('./reader.js'), css: ['page', 'desk', 'questions'] }, // the desk's: its contents list; questions: the evidence picker
  studio: { load: () => import('./studio.js'), css: ['page', 'desk', 'citing', 'suggesting', 'near', 'sources', 'questions'] },
  'human-memory': { load: () => import('./your-memory.js'), css: ['versions', 'edge'] },
  'agent-memory': { load: () => import('./agents-memory.js'), css: [] },
  discovery: { load: () => import('./discoveries.js'), css: [] },
  graph: { load: () => import('./graph.js'), css: [] },
  gathered: { load: () => import('./gathered.js'), css: [] }, // what an agent laid side by side: no place of its own in the bar
  settings: { load: () => import('./settings.js'), css: ['settings', 'agents-see', 'backup'], themes: true }, // it shows every theme
  export: { load: () => import('./export.js'), css: ['press'] },
  'bring-in': { load: () => import('./bring-in.js'), css: ['bringin'] },
  sources: { load: () => import('./sources.js'), css: ['page', 'desk', 'sources'] },
  questions: { load: () => import('./questions.js'), css: ['page', 'suggesting', 'questions', 'table'] }, // page, suggesting: the Ask strip on the table
  versions: { load: () => import('./versions.js'), css: ['versions'] }, // two versions of one page: no place of its own in the bar
  days: { load: () => import('./days.js'), css: ['versions', 'edge'] }, // one page on an earlier day: no place of its own in the bar
  errands: { load: () => import('./errands.js'), css: ['errands', 'two'] }, // what agents were sent to read: marked in the bar as Discoveries
  two: { load: () => import('./two.js'), css: ['errands', 'two'] }, // two agents on one question
};
