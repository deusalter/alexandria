// Adds the thirty linked notes across four folders if the archive has no notes yet (e.g. 150books).
import fs from 'node:fs';
import path from 'node:path';
import { seedNotesGraphFixture } from '../helpers/notes-graph-fixture.mjs';

export async function prepare(dir) {
  const notesDir = path.join(dir, 'memory', 'notes');
  if (!fs.existsSync(notesDir) || !fs.readdirSync(notesDir).length) await seedNotesGraphFixture(dir);
}
