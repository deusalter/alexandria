/* Every place, by the first word of its address. To replace one, change its line here. */
import * as library from './library.js';
import * as reader from './reader.js';
import * as studio from './studio.js';
import * as yourMemory from './your-memory.js';
import * as agentsMemory from './agents-memory.js';
import * as discoveries from './discoveries.js';
import * as graph from './graph.js';
import * as settings from './settings.js';
import * as exporting from './export.js';
import * as bringIn from './bring-in.js';
import * as sources from './sources.js';
import * as questions from './questions.js';

export const places = {
  library,
  reader,
  studio,
  'human-memory': yourMemory,
  'agent-memory': agentsMemory,
  discovery: discoveries,
  graph,
  settings,
  export: exporting,
  'bring-in': bringIn,
  sources,
  questions,
};
