// A drawing of Excalidraw on its page and in a note. For look-on-github.mjs, from app/:
//   human-memory/n/Drawings/What%20everybody%20wants.excalidraw.md human-memory/n/The%20ledger.md empty do=tests/looks/drawing.mjs
import path from 'node:path';
import { writeDrawings } from '../fixtures/drawings.mjs';

export const prepare = (dir) => writeDrawings(path.join(dir, 'memory', 'notes'));
