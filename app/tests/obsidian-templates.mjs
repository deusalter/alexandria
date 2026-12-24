#!/usr/bin/env node
// Moving in from Obsidian: the templates come as templates, from the folder that Obsidian or Templater names, and no other.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';
import { listTemplates, renderTemplateText, saveTemplate, trashTemplate } from '../server/notes/templates.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-obsidian-templates-'));
const put = (dir, files) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
};
const seen = dir => fs.readdirSync(dir, { recursive: true }).map(f => [f, fs.statSync(path.join(dir, f))]).map(([f, s]) => (s.isFile() ? `${f} ${s.mtimeMs} ${fs.readFileSync(path.join(dir, f), 'utf8')}` : f)).sort().join('\n');
const archive = path.join(tmp, 'archive');
fs.mkdirSync(archive);
const to = p => path.join(archive, ...p.split('/'));
const read = p => fs.readFileSync(to(p), 'utf8');
/** The choices as the page sends them: what the look into the vault proposed. */
const proposed = dry => dry.folders.map(f => ({ path: f.path, action: f.suggest }));
const suggest = (dry, p) => dry.folders.find(f => f.path === p)?.suggest;

const MEETING = '---\ntags: [meeting]\n---\n# {{title}}\n\n{{date:dddd, D MMMM}} at {{time:HH:mm}}\n\n- [ ] \n';
const WEEK = '# Week <% tp.date.now("WW") %>\n\n<%* if (tp.file.title) { %>\nPlan\n<%* } %>\n';
const vault = put(path.join(tmp, 'vault'), {
  '.obsidian/templates.json': '{ "folder": "Meta/Forms/", "dateFormat": "YYYY-MM-DD" }',
  '.obsidian/plugins/templater-obsidian/data.json': '{ "templates_folder": "Meta\\\\Commands", "trigger_on_file_creation": true }',
  '.obsidian/daily-notes.json': '{ "folder": "Days", "template": "Meta/Forms/Every day" }',
  'Garden/Beans.md': 'Sow in May.\n',
  'Meta/Forms/Every day.md': '## Weather\n\n## Seen\n',
  'Meta/Forms/Meeting.md': MEETING,
  'Meta/Forms/Work/Meeting.md': 'For work\n',
  'Meta/Forms/leaf.png': 'not a real picture',
  'Meta/Commands/Week.md': WEEK,
  'Templates/Not named.md': 'A note about templates.\n',
});
const before = seen(vault);

try {
  let dry;
  await check('the look into the vault proposes Templates for the folders Obsidian and Templater name, and for nothing else', async () => {
    dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual(Object.fromEntries(dry.folders.map(f => [f.path, f.suggest])), { Garden: 'notes', Meta: 'notes', 'Meta/Commands': 'templates', 'Meta/Forms': 'templates', 'Meta/Forms/Work': 'templates', Templates: 'notes' });
    assert.deepEqual(dry.notUnderstood.filter(x => x.kind === 'templater').map(x => x.path), ['Meta/Commands/Week.md']);
    assert.ok(!fs.existsSync(to('templates')), 'something was copied by looking');
  });
  await check('they are there after the move, word for word, the one for daily notes among the days, and a second of one name beside the first', async () => {
    const report = await importObsidianVault(archive, { vaultPath: vault, folders: proposed(dry) });
    assert.deepEqual([report.errors, report.conflicts, report.templates, report.notesImported], [[], [], 4, 2]);
    assert.deepEqual((await listTemplates(archive)).templates.map(t => `${t.id} ${t.isDefault}`).sort(), ['day/Every day.md false', 'note/Meeting (Work).md false', 'note/Meeting.md false', 'note/Week.md false']);
    assert.deepEqual([read('templates/note/Meeting.md'), read('templates/note/Week.md')], [MEETING, WEEK]);
    assert.ok(fs.existsSync(to('memory/notes/Meta/Forms/leaf.png')), 'the picture beside them is lost');
    assert.ok(!fs.existsSync(to('memory/notes/Meta/Forms/Meeting.md')), 'it came as a note too');
    assert.deepEqual(report.notUnderstood.map(x => [x.path, x.kind]), [['Meta/Commands/Week.md', 'templater']]);
    assert.equal(seen(vault), before, 'the vault was touched');
  });
  await check('what they say of the day and the hour is filled in as in Obsidian, and commands of Templater stay', () => {
    const now = new Date(2026, 2, 5, 14, 7, 9), said = x => renderTemplateText(x, { title: 'Harbour', date: '2026-03-05' }, { now }).text;
    assert.equal(said(MEETING), '---\ntags: [meeting]\n---\n# Harbour\n\nThursday, 5 March at 14:07\n\n- [ ] \n');
    assert.equal(said('{{time:h:mm a}} {{time:[at] HH.mm.ss}} {{time}} {{time:}}'), '2:07 pm at 14.07.09 14:07 14:07');
    assert.equal(said(WEEK), WEEK);
  });
  await check('another move brings nothing twice: a changed one is renewed, one you wrote in is kept beside, one thrown away stays away', async () => {
    dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual([dry.totals.new, dry.totals.changed, dry.totals.conflict], [0, 0, 0]);
    put(vault, { 'Meta/Commands/Week.md': 'Plan\n', 'Meta/Forms/Meeting.md': 'Who came\n' });
    await saveTemplate(archive, 'note/Meeting.md', { content: 'My own\n' });
    await trashTemplate(archive, 'day/Every day.md');
    dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual([dry.totals.new, dry.totals.changed, dry.totals.conflict], [0, 1, 1]);
    const report = await importObsidianVault(archive, { vaultPath: vault, folders: proposed(dry) });
    assert.deepEqual([read('templates/note/Week.md'), read('templates/note/Meeting.md'), read(report.conflicts[0].kept)], ['Plan\n', 'My own\n', 'Who came\n']);
    assert.match(report.conflicts[0].kept, /^templates\/note\/Meeting \(from Obsidian \d{4}-\d\d-\d\d\)\.md$/);
    assert.ok(!fs.existsSync(to('templates/day/Every day.md')), 'what you threw away is back');
  });
  await check('a template of yours with the same name is never written over', async () => {
    const other = put(path.join(tmp, 'other'), { '.obsidian/templates.json': '{"folder":"T"}', 'T/Meeting.md': 'From another vault\n' });
    dry = await dryRunObsidianVault(archive, { vaultPath: other });
    assert.equal(dry.totals.conflict, 1);
    const report = await importObsidianVault(archive, { vaultPath: other, folders: proposed(dry) });
    assert.deepEqual([read('templates/note/Meeting.md'), read(report.conflicts[0].kept)], ['My own\n', 'From another vault\n']);
  });
  await check('templates that came as notes before are proposed as templates, until you say otherwise', async () => {
    const old = put(path.join(tmp, 'old'), { '.obsidian/templates.json': '{"folder":"T"}', 'T/Walk.md': 'Where to\n' });
    await importObsidianVault(archive, { vaultPath: old, folders: [{ path: '', action: 'notes' }] });
    dry = await dryRunObsidianVault(archive, { vaultPath: old });
    assert.deepEqual([suggest(dry, 'T'), dry.totals.new], ['templates', 1]);
    await importObsidianVault(archive, { vaultPath: old, folders: [{ path: '', action: 'notes' }, { path: 'T', action: 'notes' }] });
    dry = await dryRunObsidianVault(archive, { vaultPath: old });
    assert.deepEqual([suggest(dry, 'T'), dry.totals.new], ['notes', 0]);
  });
  await check('settings that name no folder, one that is not there, or cannot be read, propose nothing', async () => {
    const bad = { none: '{}', empty: '{"folder":""}', top: '{"folder":"/"}', gone: '{"folder":"Elsewhere"}', out: '{"folder":"../vault/Meta"}', broken: '{"folder":', list: '[1]', number: '{"folder":3}' };
    for (const [name, said] of Object.entries(bad)) {
      const v = put(path.join(tmp, 'bad-' + name), { '.obsidian/templates.json': said, 'Templates/A.md': 'x\n', 'Notes/B.md': 'y\n' });
      assert.deepEqual((await dryRunObsidianVault(archive, { vaultPath: v })).folders.map(f => f.suggest), ['notes', 'notes'], name);
    }
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
