/* Shared theme order and per-place stylesheet manifest, imported by both server/routes/start.mjs
   and ui/js/loader.js so the server and browser lists stay a single source of truth. */
export const THEME_IDS = [
  'mordant',
  'zwischenraum',
  'proof',
  'habitus',
  'engine',
  'legenda',
  'glossa',
  'fairsheet',
  'selvedge',
  'tacet',
  'lucubration',
];

// Canonical cascade order of every place and overlay stylesheet (after css/places.css).
export const PLACE_CSS_ORDER = [
  'css/library.css',
  'css/notes.css',
  'css/adding.css',
  'css/stand.css',
  'css/details.css',
  'css/studio.css',
  'css/ask.css',
  'css/arrange.css',
  'css/graph.css',
  'css/page.css',
  'css/settings.css',
  'css/agents-see.css',
  'css/backup.css',
  'css/mind.css',
  'css/search.css',
  'css/press.css',
  'css/bringin.css',
  'css/sources.css',
  'css/questions.css',
];

export const PLACE_CSS = {
  library: ['css/library.css', 'css/adding.css', 'css/stand.css', 'css/details.css'],
  reader: ['css/notes.css', 'css/adding.css', 'css/page.css'],
  studio: ['css/notes.css', 'css/studio.css', 'css/page.css'],
  'human-memory': ['css/notes.css', 'css/mind.css'],
  'agent-memory': ['css/mind.css'],
  discovery: ['css/mind.css'],
  graph: ['css/graph.css', 'css/mind.css'],
  gathered: ['css/mind.css'],
  settings: ['css/settings.css', 'css/agents-see.css', 'css/backup.css'],
  export: ['css/press.css'],
  'bring-in': ['css/bringin.css'],
  sources: ['css/page.css', 'css/sources.css'],
  questions: ['css/questions.css'],
};
