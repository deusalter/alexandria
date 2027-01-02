// The ends of All projects: a novel, a work of three hundred very short chapters and a work of one sentence, side by side.
//   node scripts/look-on-github.mjs studio/projects proof night 1280x800 1920x1080 empty do=tests/looks/projects-ends.mjs
import fs from 'node:fs';
import path from 'node:path';
import { anchor } from '../../ui/desk/passage.js';
import { library } from './projects-many.mjs';

const WORDS = ['The furnace cooled slowly.', 'There were eight.', 'Cold iron remembers every blow.', 'I listened at the vent until the dust settled.', 'By evening the clerk had copied every weight twice into the damp foolscap.'];
const nn = (n) => String(n).padStart(3, '0');
const text = (seed, n) => Array.from({ length: n }, (_, i) => WORDS[(seed * 3 + i * 7) % WORDS.length]).join(' ') + '\n';

const put = (dir, id, title, chapters, ago) => {
  const at = path.join(dir, 'manuscripts', id), date = new Date(Date.now() - ago * 86_400_000);
  fs.mkdirSync(at, { recursive: true });
  const list = chapters.map((body, i) => ({ id: `${id}/${nn(i + 1)}`, n: i + 1, title: `${i + 1}`, file: `${nn(i + 1)}.md`, lastEdited: date.toISOString().slice(0, 10), body }));
  for (const c of list) { fs.writeFileSync(path.join(at, c.file), c.body); fs.utimesSync(path.join(at, c.file), date, date); }
  const meta = path.join(at, 'manuscript.json');
  fs.writeFileSync(meta, JSON.stringify({ id, title, kind: 'novel', started: '2026-01-01', lastEdited: date.toISOString().slice(0, 10), chapters: list.map(({ body, ...c }) => c) }, null, 2) + '\n');
  fs.utimesSync(meta, date, date);
};

export const prepare = async (dir) => {
  put(dir, 'ms-ends-novel', 'The Salt Road', Array.from({ length: 12 }, (_, i) => text(i, 60 + ((i * 37) % 90))), 1);
  put(dir, 'ms-ends-note', 'A Note on Tides', [text(1, 1)], 2);
  put(dir, 'ms-ends-many', 'What the Clerk Kept', Array.from({ length: 300 }, (_, i) => text(i, 2 + (i % 7))), 3);
  const raw = fs.readFileSync(path.join(dir, 'manuscripts/ms-ends-novel/004.md'), 'utf8');
  const date = new Date().toISOString().slice(0, 10), id = `l-${date}-7f3a9c`;
  fs.mkdirSync(path.join(dir, 'manuscripts/ms-ends-novel/letters'), { recursive: true });
  fs.writeFileSync(path.join(dir, `manuscripts/ms-ends-novel/letters/${id}.json`), JSON.stringify({ id, date, at: new Date().toISOString(), ended: new Date().toISOString(), agent: 'claude', state: 'done', about: { chapters: [4] }, cold: false, seen: true, letter: 'The river is in this chapter.', read: {}, reading: { remarks: [{ id: 'r1', kind: 'fails', state: 'open', says: 'Too soon.', n: 4, place: anchor(raw, raw.length >> 1, (raw.length >> 1) + 6, false) }], laws: [], dropped: [] } }));
};

export default library(3).ready;
