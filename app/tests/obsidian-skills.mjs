import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, walkVaultReadOnly } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { getNote } from '../server/notes/store.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-skills-'));
const vault = path.join(root, 'vault'), archive = path.join(root, 'archive'), notes = path.join(archive, 'memory/notes');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(vault, file)), { recursive: true });
  fs.writeFileSync(path.join(vault, file), text);
};
const skill = '---\nname: scene\ndescription: For a scene.\n---\nKeep the tide in sight.\n';
const move = () => importObsidianVault(archive, { vaultPath: vault });
const files = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => {
  const file = path.join(e.parentPath, e.name);
  return [path.relative(dir, file), fs.readFileSync(file), fs.statSync(file).mtimeMs];
});
try {
  fs.mkdirSync(archive);
  write('Book/People.md', 'Mara.');
  write('Book/skills/sound/SKILL.md', 'How waves sound.');
  await move();
  const old = files(notes);
  for (const tool of ['.claude', '.agents']) {
    const base = 'Book/' + tool + '/skills/scene/';
    write(base + 'SKILL.md', skill);
    write(base + 'references/Tides.md', 'A tide table.');
    write(base + 'scripts/look.py', 'print("the sea")');
    write(base + '.env', 'Keep out.');
    write('Book/' + tool + '/settings.json', '{}');
    write('Book/' + tool + '/skills/other/something.md', 'No entry point.');
  }
  write('Book/.another/skills/scene/SKILL.md', 'Elsewhere');
  write('Book/other.py', 'No.');
  write('Book/skills/sound/examples/dawn.md', 'Quiet.');
  const before = files(vault), scan = await dryRunObsidianVault(archive, { vaultPath: vault });
  assert.equal(scan.totals.same, 2);
  assert.equal(scan.totals.new, 4);
  assert.deepEqual(files(notes), old);
  assert.equal(scan.folders.find(f => f.path === 'Book/skills/scene').suggest, 'notes');
  assert.deepEqual((await move()).errors, []);
  assert.deepEqual(files(vault), before);
  assert.equal(files(notes).length, 6);
  const entry = 'Book/skills/scene/SKILL.md';
  const item = await getNote(archive, entry);
  assert.equal(item.content, skill);
  assert.equal(item.allowAgents, false);
  assert.equal((await getNote(archive, 'Book/skills/scene/scripts/look.py.md')).content, 'print("the sea")');
  const once = files(notes);
  assert.equal((await move()).unchanged, 6);
  assert.deepEqual(files(notes), once);
  console.log('PASS: An earlier vault gains only new skill notes, once, with scripts kept as text');
  fs.writeFileSync(path.join(notes, entry), 'My new scene.');
  write('Book/.agents/skills/scene/SKILL.md', 'A different skill.');
  await move();
  assert.equal(fs.readFileSync(path.join(notes, entry), 'utf8'), 'My new scene.');
  assert.ok(files(notes).some(([, bytes]) => bytes.toString() === 'A different skill.'));
  assert.ok(files(notes).some(([, bytes]) => bytes.toString() === skill));
  console.log('PASS: A different skill of the same name and a local edit both survive');
  write('Book/skills/sound/examples/run.lua', 'return "quiet"');
  write('Book/.agents/skills/omit/SKILL.md', 'Not this time.');
  await importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'Book/skills/omit', action: 'exclude' }] });
  assert.ok(!fs.existsSync(path.join(notes, 'Book/skills/omit/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(notes, 'Book/skills/sound/examples/run.lua')));
  assert.equal((await getNote(archive, 'Book/skills/sound/examples/run.lua.md')).content, 'return "quiet"');
  console.log('PASS: A skill may be left out and a visible script comes as text');
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(vault, 'Book/.agents/skills/scene'), path.join(vault, 'Book/.claude/skills/linked'));
    fs.symlinkSync(path.join(vault, 'Book'), path.join(vault, 'Book/.agents/skills/scene/link'));
    fs.symlinkSync(path.join(vault, 'Book/.agents'), path.join(vault, '.agents'));
    const walked = await walkVaultReadOnly(vault);
    assert.ok(!walked.files.some(f => /\/link|^skills\//.test(f.relPath)));
    console.log('PASS: Links are left behind at every level');
  }
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('All passed');
