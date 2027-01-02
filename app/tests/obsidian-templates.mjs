#!/usr/bin/env node
// Moving in from Obsidian: the templates come as templates, from the folder that Obsidian or Templater names, and no other.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';
import { templatePlaces } from '../server/notes/obsidian-scan.mjs';
import { createTemplate, getTemplate, listTemplates, renderSavedTemplate, renderTemplateText, restoreTemplate, saveTemplate, trashTemplate } from '../server/notes/templates.mjs';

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
  await check('nor by a later move, when the one in the vault was changed; and the same goes for a note of yours', async () => {
    const other = path.join(tmp, 'other');
    put(archive, { 'memory/notes/Harbour.md': 'My own harbour\n' });
    put(other, { 'Harbour.md': 'Their harbour\n' });
    const move = async () => importObsidianVault(archive, { vaultPath: other, folders: proposed(dry = await dryRunObsidianVault(archive, { vaultPath: other })) });
    assert.deepEqual((await move()).conflicts.map(x => x.path), ['Harbour.md']);
    for (const text of ['Changed\n', 'Changed again\n']) {
      put(other, { 'Harbour.md': 'Their harbour. ' + text, 'T/Meeting.md': 'Their meeting. ' + text });
      const report = await move();
      assert.deepEqual([dry.totals.changed, dry.totals.conflict, report.updated], [0, 2, 0], 'it says it will renew what is yours');
      assert.deepEqual([read('memory/notes/Harbour.md'), read('templates/note/Meeting.md')], ['My own harbour\n', 'My own\n']);
      assert.deepEqual(report.conflicts.map(x => read(x.kept)).sort(), ['Their harbour. ' + text, 'Their meeting. ' + text]);
    }
    put(other, { 'Harbour.md': 'My own harbour\n' });
    assert.deepEqual([(await move()).conflicts, read('memory/notes/Harbour.md')], [[], 'My own harbour\n'], 'the same words are kept twice');
  });
  await check('what lies beside the templates and is none stays private, whatever goes for the folder they are in', async () => {
    const v = put(path.join(tmp, 'beside'), { '.obsidian/templates.json': '{"folder":"Desk/Forms"}', 'Desk/Open.md': 'x\n', 'Desk/Forms/Letter.md': 'Dear\n', 'Desk/Forms/names.txt': 'Not for agents\n' });
    await importObsidianVault(archive, { vaultPath: v, folders: [{ path: '', action: 'notes' }, { path: 'Desk', action: 'notes', allowAgents: true }, { path: 'Desk/Forms', action: 'templates', allowAgents: true }] });
    const rules = JSON.parse(read('privacy/exclusions.json')).items.map(x => x.ref);
    assert.ok(rules.includes('note-folder:Desk/Forms') && !rules.includes('note-folder:Desk'), rules.join());
  });
  await check('a folder you sent to Notes keeps the templates in it, and long names fit every file system', async () => {
    const long = '樹'.repeat(55), v = put(path.join(tmp, 'nested'), { '.obsidian/templates.json': '{"folder":"Meta/Forms"}', '.obsidian/daily-notes.json': '{"template":"Meta/Forms/Day.markdown"}', 'Meta/A.md': 'a\n', ['Meta/Forms/' + long + '.md']: 'one\n', ['Meta/Forms/' + '林'.repeat(40) + '/' + long + '.md']: 'two\n', 'Meta/Forms/Day.markdown': 'Day\n', 'Else/Week.md': WEEK });
    dry = await dryRunObsidianVault(archive, { vaultPath: v });
    assert.deepEqual(dry.notUnderstood.filter(x => x.kind === 'templater').map(x => x.path), ['Else/Week.md'], 'commands in another folder are not told before the move');
    await importObsidianVault(archive, { vaultPath: v, folders: proposed(dry) });
    const all = (await listTemplates(archive)).templates.map(t => t.id);
    assert.ok(all.includes('day/Day.md'), all.join());
    assert.deepEqual(all.filter(x => x.includes(long.slice(0, 40)) && Buffer.byteLength(path.basename(x)) < 215).length, 2, all.join());
    await importObsidianVault(archive, { vaultPath: v, folders: [{ path: '', action: 'notes' }, { path: 'Meta', action: 'notes' }] });
    assert.equal(suggest(await dryRunObsidianVault(archive, { vaultPath: v }), 'Meta/Forms'), 'notes');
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
  await check('a folder in the templates that you sent to Notes stays there the next time you look', async () => {
    const v = put(path.join(tmp, 'inner'), { '.obsidian/templates.json': '{"folder":"Forms"}', 'Forms/Visit.md': 'Who\n', 'Forms/Archive/Old.md': 'A letter\n' });
    await importObsidianVault(archive, { vaultPath: v, folders: [{ path: '', action: 'notes' }, { path: 'Forms', action: 'templates' }, { path: 'Forms/Archive', action: 'notes' }] });
    dry = await dryRunObsidianVault(archive, { vaultPath: v });
    assert.deepEqual([suggest(dry, 'Forms'), suggest(dry, 'Forms/Archive'), dry.totals.new], ['templates', 'notes', 0]);
  });
  await check('a folder whose name no template may have still tells two of one name apart', () => {
    const file = (folder) => ({ relPath: folder + '/Meeting.md', folder, stem: 'Meeting' });
    assert.deepEqual([...templatePlaces([file('Forms'), file('Forms/Work\\2026')]).values()], ['templates/note/Meeting.md', 'templates/note/Meeting (Work 2026).md']);
  });
  await check('settings that name no folder, one that is not there, or cannot be read, propose nothing', async () => {
    const bad = { none: '{}', empty: '{"folder":""}', top: '{"folder":"/"}', gone: '{"folder":"Elsewhere"}', out: '{"folder":"../vault/Meta"}', broken: '{"folder":', list: '[1]', number: '{"folder":3}' };
    for (const [name, said] of Object.entries(bad)) {
      const v = put(path.join(tmp, 'bad-' + name), { '.obsidian/templates.json': said, 'Templates/A.md': 'x\n', 'Notes/B.md': 'y\n' });
      assert.deepEqual((await dryRunObsidianVault(archive, { vaultPath: v })).folders.map(f => f.suggest), ['notes', 'notes'], name);
    }
  });
  await check('a template brought in from Obsidian with default: true does not become the default until chosen', async () => {
    const a = path.join(tmp, 'default-archive');
    fs.mkdirSync(a);
    try {
      await createTemplate(a, { name: 'Mine', kind: 'note', content: 'My default note\n', isDefault: true });
      const NOTE_TPL = '---\ndefault: true\ntags: [imported]\n---\nImported note\n';
      const DAY_TPL = '---\ndefault: yes\n---\nImported day\n';
      const CONFLICT_TPL = '---\ndefault: true\n---\nConflict copy\n';
      const v = put(path.join(tmp, 'default-vault'), {
        '.obsidian/templates.json': '{"folder":"Meta/Forms"}',
        '.obsidian/daily-notes.json': '{"template":"Meta/Forms/DefaultDay"}',
        'Meta/Forms/DefaultNote.md': NOTE_TPL,
        'Meta/Forms/DefaultDay.md': DAY_TPL,
        'Meta/Forms/Mine.md': CONFLICT_TPL,
      });
      const d = await dryRunObsidianVault(a, { vaultPath: v });
      const report = await importObsidianVault(a, { vaultPath: v, folders: proposed(d) });
      assert.equal(report.errors.length, 0);
      assert.equal(report.conflicts.length, 1);
      const conflictId = report.conflicts[0].kept.replace(/^templates\//, '');

      // Imported template files stay verbatim byte for byte on disk.
      assert.equal(fs.readFileSync(path.join(a, 'templates/note/DefaultNote.md'), 'utf8'), NOTE_TPL);
      assert.equal(fs.readFileSync(path.join(a, 'templates/day/DefaultDay.md'), 'utf8'), DAY_TPL);
      assert.equal(fs.readFileSync(path.join(a, report.conflicts[0].kept), 'utf8'), CONFLICT_TPL);

      // None of the imported templates becomes default; the user's own default remains.
      const listed = (await listTemplates(a)).templates;
      const byId = Object.fromEntries(listed.map(t => [t.id, t]));
      assert.equal(byId['note/Mine.md'].isDefault, true);
      assert.equal(byId['note/DefaultNote.md'].isDefault, false);
      assert.equal(byId['day/DefaultDay.md'].isDefault, false);
      assert.equal(byId[conflictId].isDefault, false);
      assert.equal((await getTemplate(a, 'note/DefaultNote.md')).isDefault, false);
      assert.equal((await getTemplate(a, 'day/DefaultDay.md')).isDefault, false);
      assert.equal((await renderSavedTemplate(a, { kind: 'note' })).template?.id, 'note/Mine.md');
      assert.equal((await renderSavedTemplate(a, { kind: 'day' })).template, null);

      // Editing page content or renaming an unchosen imported template still does not make it default.
      const edited = await saveTemplate(a, 'note/DefaultNote.md', { page: '---\ntags: [imported]\n---\nEdited imported\n' });
      assert.equal(edited.isDefault, false);
      const renamed = await saveTemplate(a, 'day/DefaultDay.md', { name: 'Daily Imported' });
      assert.equal(renamed.id, 'day/Daily Imported.md');
      assert.equal(renamed.isDefault, false);
      assert.equal((await renderSavedTemplate(a, { kind: 'day' })).template, null);

      // Trashing and restoring an unchosen imported template (even to a numbered sibling) keeps it non-default.
      const trashed = await trashTemplate(a, 'day/Daily Imported.md');
      await createTemplate(a, { name: 'Daily Imported', kind: 'day', content: 'Fresh day\n' });
      const restored = await restoreTemplate(a, trashed.trashedTo);
      assert.equal(restored.id, 'day/Daily Imported 2.md');
      assert.equal(restored.isDefault, false);
      assert.equal((await renderSavedTemplate(a, { kind: 'day' })).template, null);

      // Explicitly choosing the imported template as default works and survives a later re-import.
      const chosen = await saveTemplate(a, 'note/DefaultNote.md', { isDefault: true });
      assert.equal(chosen.isDefault, true);
      assert.equal((await getTemplate(a, 'note/Mine.md')).isDefault, false);
      assert.equal((await renderSavedTemplate(a, { kind: 'note' })).template?.id, 'note/DefaultNote.md');
      const d2 = await dryRunObsidianVault(a, { vaultPath: v });
      await importObsidianVault(a, { vaultPath: v, folders: proposed(d2) });
      assert.equal((await getTemplate(a, 'note/DefaultNote.md')).isDefault, true);
      assert.equal((await renderSavedTemplate(a, { kind: 'note' })).template?.id, 'note/DefaultNote.md');
    } finally {
      await closeNoteIndex(a);
      await closeArchiveIndex(a);
    }
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
