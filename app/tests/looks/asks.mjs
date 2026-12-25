// A note that asks of the others in the words of Dataview. For look-on-github.mjs, from app/:
//   human-memory/n/Harbour.md empty do=tests/looks/asks.mjs
import path from 'node:path';
import { writeAsks } from '../fixtures/asks.mjs';

export const prepare = (dir) => writeAsks(path.join(dir, 'memory', 'notes'));
