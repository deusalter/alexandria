/* Every place, by the first word of its address. To replace one, change its line here. */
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
import * as exporting from './export.js';
import * as bringIn from './bring-in.js';
import * as sources from './sources.js';
import * as questions from './questions.js';
import * as versions from './versions.js';
import * as errands from './errands.js';
import * as two from './two.js';
import * as days from './days.js';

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
  export: exporting,
  'bring-in': bringIn,
  sources,
  questions,
  errands, // what agents were sent to read: marked in the bar as Discoveries
  two, // two agents on one question
  versions, // two versions of one page: no place of its own in the bar
  days, // one page on an earlier day: no place of its own in the bar
};
