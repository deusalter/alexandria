// An import makes new notes private and keeps the old ones accessible. Count
// comparisons, not milliseconds, while the rules are checked again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { isNoteAllowedForAgents } from '../server/notes/privacy.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-note-rules-'));
const file = rel => path.join(root, 'memory', 'notes', rel);
const size = 120;
try {
  await fs.mkdir(file(''), { recursive: true });
  await fs.mkdir(path.join(root, 'privacy'));
  const allow = [];
  for (let n = 0; n < size; n++) {
    allow.push({ ref: `note:Open ${n}.md`, kind: 'linked-note' });
    for (const name of ['Open', 'Closed']) await fs.writeFile(file(`${name} ${n}.md`), `A pair of notes about the tide ${n}.`);
  }
  await fs.writeFile(path.join(root, 'privacy', 'exclusions.json'), JSON.stringify({
    items: [{ ref: 'all:linked-notes', kind: 'scope' }], allow,
  }));
  assert.ok(await learnNoteRules(root));
  // The two copies disappeared at once. The new file could have been the private one.
  await fs.writeFile(file('Again.md'), await fs.readFile(file('Open 0.md')));
  await fs.unlink(file('Open 0.md'));
  await fs.unlink(file('Closed 0.md'));
  const normalize = String.prototype.normalize;
  let asked = 0;
  try {
    String.prototype.normalize = function (form) {
      if (form === 'NFC' && /^Closed \d+\.md$/.test(this)) asked++;
      return normalize.call(this, form);
    };
    assert.ok(await learnNoteRules(root));
  } finally { String.prototype.normalize = normalize; }
  assert.equal(await isNoteAllowedForAgents(root, 'Again.md'), false);
  assert.equal(await isNoteAllowedForAgents(root, 'Closed 1.md'), false);
  assert.equal(await isNoteAllowedForAgents(root, 'Open 1.md'), true);
  assert.ok(asked < size * 40, `Compared private paths ${asked} times for ${size} pairs`);
  console.log(`PASS: ${asked} private name comparisons for ${size} pairs\nfailed: 0`);
} finally { await fs.rm(root, { recursive: true, force: true }); }
