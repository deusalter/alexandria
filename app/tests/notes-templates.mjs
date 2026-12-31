#!/usr/bin/env node
// Tests for plain-file user templates (<archive>/templates/) for note, day, book, and chapter:
// atomic CRUD, single default per kind, trash (never permanent delete), conflict checks, path guards,
// and single-pass safe {{token}} expansion (preserving unknown tokens and user front matter).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureArchiveSnapshot, listPageHistory } from '../server/history/engine.mjs';
import { startServer } from '../server/index.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion, setExclusion } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import { createNote, saveNote } from '../server/notes/store.mjs';
import { createMemoryEntry } from '../server/writes.mjs';
import {
  asTemplateText,
  createTemplate,
  getTemplate,
  listTemplates,
  listTrashedTemplates,
  restoreTemplate,
  renderSavedTemplate,
  renderTemplateText,
  saveTemplate,
  trashTemplate,
} from '../server/notes/templates.mjs';

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${name}: ${err.stack || err.message}`);
  }
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-templates-'));
let srv = null;

try {
  await check('renderTemplateText expands date/time/vars/cursor, strips only for/default, keeps user front matter and unknown tokens', async () => {
    const raw = [
      '---',
      'for: book',
      'default: true',
      'tags: [reading, notes]',
      'created: {{date}}',
      '---',
      '',
      '# {{book}} — {{author}} ({{bookYear}})',
      '',
      'Read on {{date:D MMM YYYY}} ({{weekday}} at {{time}}).',
      '{{cursor}}Keep {{unknown_token}} untouched.',
      '',
    ].join('\n');
    const fixedNow = new Date(2026, 3, 12, 9, 5, 0); // 2026-04-12 09:05 Sunday
    const { text, cursorOffset } = renderTemplateText(
      raw,
      { book: 'Phaedrus', author: 'Plato', bookYear: '370 BC' },
      { now: fixedNow },
    );
    assert.ok(!text.includes('for: book'), 'for key should be stripped');
    assert.ok(!text.includes('default: true'), 'default key should be stripped');
    assert.ok(text.includes('tags: [reading, notes]'), 'user front matter should remain');
    assert.ok(text.includes('created: 2026-04-12'), 'date inside front matter should expand');
    assert.ok(text.includes('# Phaedrus — Plato (370 BC)'), 'book vars should expand');
    assert.ok(text.includes('Read on 12 Apr 2026 (Sunday at 09:05).'), 'date format and weekday should expand');
    assert.ok(text.includes('Keep {{unknown_token}} untouched.'), 'unknown token should stay verbatim');
    assert.ok(!text.includes('{{cursor}}'), 'cursor marker should be removed');
    assert.equal(text.slice(cursorOffset, cursorOffset + 4), 'Keep', 'cursor offset should point right after {{cursor}}');
  });

  await check('renderTemplateText is single-pass and strips empty front-matter fence when only for/default existed', async () => {
    const raw = '---\nfor: note\ndefault: true\n---\n\n# {{title}}\n';
    const { text } = renderTemplateText(raw, { title: 'About {{date}}' }, { now: new Date(2026, 3, 12) });
    assert.equal(text, '# About {{date}}\n', 'user title containing {{date}} must not be recursively expanded');
  });

  await check('plain files on disk (folder-based and flat with for:) are discovered without rewriting', async () => {
    const tRoot = path.join(tmpDir, 'templates');
    await fs.mkdir(path.join(tRoot, 'day'), { recursive: true });
    const dayRaw = '## {{weekday}}, {{date:D MMMM YYYY}}\n\n- [ ] {{cursor}}\n';
    const flatRaw = '---\nfor: chapter\n---\n\n# {{chapter}}\n\nFrom {{manuscript}}.\n';
    await fs.writeFile(path.join(tRoot, 'day', 'Morning.md'), dayRaw, 'utf8');
    await fs.writeFile(path.join(tRoot, 'Scene.md'), flatRaw, 'utf8');

    const { templates } = await listTemplates(tmpDir);
    assert.equal(templates.length, 2);
    assert.equal(templates.find(t => t.id === 'day/Morning.md')?.kind, 'day');
    assert.equal(templates.find(t => t.id === 'Scene.md')?.kind, 'chapter');
    assert.equal(await fs.readFile(path.join(tRoot, 'day', 'Morning.md'), 'utf8'), dayRaw);
    assert.equal(await fs.readFile(path.join(tRoot, 'Scene.md'), 'utf8'), flatRaw);
  });

  await check('createTemplate, single default per kind, saveTemplate conflict guard, and trashTemplate', async () => {
    const t1 = await createTemplate(tmpDir, {
      name: 'Field Note',
      kind: 'note',
      content: '# {{title}}\n\nFolder: {{folder}}\n',
      isDefault: true,
    });
    assert.equal(t1.id, 'note/Field Note.md');
    assert.equal(t1.isDefault, true);

    const t2 = await createTemplate(tmpDir, {
      name: 'Brief Note',
      kind: 'note',
      content: '# {{title}}\n',
      isDefault: true,
    });
    assert.equal(t2.isDefault, true);
    const t1After = await getTemplate(tmpDir, t1.id);
    assert.equal(t1After.isDefault, false, 'setting a new default should unset previous default of same kind');

    // Optimistic concurrency conflict check
    await assert.rejects(
      () => saveTemplate(tmpDir, t2.id, { content: 'bad', expectedRev: 'stale-rev' }),
      err => err && err.statusCode === 409 && err.conflict === true,
    );

    const saved = await saveTemplate(tmpDir, t2.id, {
      content: '---\ndefault: true\n---\n# {{title}} ({{date}})\n',
      expectedRev: t2.rev,
    });
    assert.ok(saved.content.includes('({{date}})'));

    const rendered = await renderSavedTemplate(tmpDir, {
      kind: 'note',
      vars: { title: 'Soundings', date: '2026-04-15' },
    });
    assert.equal(rendered.template.id, t2.id);
    assert.equal(rendered.text, '# Soundings (2026-04-15)\n');

    // Trash moves file into trash/templates/ instead of permanent delete
    const trashed = await trashTemplate(tmpDir, t1.id);
    assert.equal(trashed.ok, true);
    const trashAbs = path.join(tmpDir, trashed.trashedTo);
    const trashText = await fs.readFile(trashAbs, 'utf8');
    assert.ok(trashText.includes('# {{title}}'));
    await assert.rejects(() => getTemplate(tmpDir, t1.id), err => err && err.statusCode === 404);
  });

  await check('an ordinary page becomes a template without losing its own properties or headings', async () => {
    const dir = path.join(tmpDir, 'ordinary');
    const page = '---\nfor: Alice\nname: Alice Liddell\nkind: person\ndefault: en\n---\n\n# Visit\n';
    const made = await createTemplate(dir, { name: 'Visit', kind: 'note', content: page });
    assert.equal(made.name, 'Visit', 'the name is the file name, not a property of the page');
    assert.equal(made.kind, 'note');
    assert.equal(made.isDefault, false);
    assert.equal(made.content, page, 'the page is copied byte for byte');
    assert.equal(renderTemplateText(made.content).text, page);

    const ruled = '---\n# Morning\n---\n\nBody\n';
    assert.equal(renderTemplateText(ruled).text, ruled, 'a heading between two rules stays');

    const flagged = await createTemplate(dir, { name: 'Flagged', kind: 'day', content: '---\nfor: book\ndefault: true\n---\nx\n' });
    assert.equal(flagged.kind, 'day', 'the folder says the kind');
    assert.equal(flagged.isDefault, false, 'a copied page does not make itself the default');
  });

  await check('creates of one name never overwrite, and a save refuses what is not text', async () => {
    const dir = path.join(tmpDir, 'races');
    const both = await Promise.allSettled([
      createTemplate(dir, { name: 'Same', content: 'first' }),
      createTemplate(dir, { name: 'Same', content: 'second' }),
    ]);
    assert.deepEqual(both.map(r => r.status), ['fulfilled', 'rejected']);
    assert.equal(both[1].reason.statusCode, 409);
    assert.equal((await getTemplate(dir, 'note/Same.md')).content, 'first');
    await assert.rejects(() => saveTemplate(dir, 'note/Same.md', { content: null }), err => err.statusCode === 400);

    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    await fs.writeFile(path.join(dir, 'templates', 'note', 'Old.md'), latin1);
    await assert.rejects(() => saveTemplate(dir, 'note/Old.md', { isDefault: true }), err => err.statusCode === 422);
    assert.deepEqual(await fs.readFile(path.join(dir, 'templates', 'note', 'Old.md')), latin1);
  });

  await check('templates have earlier days like other pages of yours', async () => {
    const dir = path.join(tmpDir, 'days');
    await createTemplate(dir, { name: 'Kept', content: 'as it was\n' });
    await captureArchiveSnapshot(dir);
    const history = await listPageHistory(dir, { relPath: 'templates/note/Kept.md' });
    assert.ok(history.versions.length >= 1, 'no earlier version of the template was kept');
  });

  await check('a copy of a page leaves out what names that page, and nothing else', async () => {
    const page = '---\nid: h-2026-01-02\ncreated: 2026-01-02\naliases:\n  - Walk\ntags: [field]\ndate: {{date}}\n---\n\n# Walk\n\nTide out. ^abc123\n\n^solo\n```\nx ^2\n```\n';
    assert.equal(asTemplateText(page), '---\ntags: [field]\ndate: {{date}}\n---\n\n# Walk\n\nTide out.\n\n```\nx ^2\n```\n');
    assert.equal(asTemplateText('---\nid: 7\n---\n\nBody\n'), 'Body\n');
    assert.equal(asTemplateText('Plain\r\nwords\r\n'), 'Plain\r\nwords\r\n');
  });

  await check('replacing keeps the old one in the trash, and it can be put back', async () => {
    const dir = path.join(tmpDir, 'replace');
    await createTemplate(dir, { name: 'Walk', kind: 'day', content: 'old\n', isDefault: true });
    const made = await createTemplate(dir, { name: 'Walk', kind: 'day', content: 'new\n', replace: true });
    assert.equal(made.page, 'new\n');
    assert.equal(made.isDefault, true, 'the default passes to the one that replaces it');
    const { items } = await listTrashedTemplates(dir);
    assert.deepEqual(items.map(i => [i.name, i.kind]), [['Walk', 'day']]);
    const beside = await restoreTemplate(dir, made.replaced);
    assert.deepEqual([beside.id, beside.page, beside.isDefault], ['day/Walk 2.md', 'old\n', false], 'beside the one that has its name, which stays the default');
    assert.deepEqual([(await getTemplate(dir, made.id)).page, (await getTemplate(dir, made.id)).isDefault], ['new\n', true]);
    const again = await createTemplate(dir, { name: 'Walk 2', kind: 'day', content: 'old\n', replace: true });
    await assert.rejects(() => restoreTemplate(dir, again.replaced), err => err.statusCode === 409 && /word for word/.test(err.message));
    await trashTemplate(dir, made.id);
    const gone = await createTemplate(dir, { name: 'Walk', kind: 'day', content: 'old\n', isDefault: true });
    const back = await restoreTemplate(dir, (await trashTemplate(dir, gone.id)).trashedTo);
    assert.equal(back.isDefault, true);
    assert.equal(back.id, 'day/Walk.md');
    assert.equal(back.page, 'old\n');
    await assert.rejects(() => restoreTemplate(dir, '../../state.json'), err => err.statusCode === 400);
  });

  await check('a template is renamed, and its page saved without losing its own lines', async () => {
    const dir = path.join(tmpDir, 'rename');
    await createTemplate(dir, { name: 'First', kind: 'chapter', content: 'a\n', isDefault: true });
    await createTemplate(dir, { name: 'Taken', kind: 'chapter', content: 'b\n' });
    await assert.rejects(() => saveTemplate(dir, 'chapter/First.md', { name: 'Taken' }), err => err.statusCode === 409);
    const cased = await saveTemplate(dir, 'chapter/First.md', { name: 'first' });
    assert.equal(cased.id, 'chapter/first.md');
    const saved = await saveTemplate(dir, cased.id, { name: 'Scene', page: 'c\n' });
    assert.equal(saved.id, 'chapter/Scene.md');
    assert.equal(saved.page, 'c\n');
    assert.equal(saved.isDefault, true);
    await fs.writeFile(path.join(dir, 'templates', 'Flat.md'), '---\nfor: day\n---\nx\n');
    const flat = await saveTemplate(dir, 'Flat.md', { page: 'y\n' });
    assert.equal(flat.kind, 'day');
    assert.equal(flat.page, 'y\n');
  });

  await check('rules, blank first lines, unseen words and dates', async () => {
    const dir = path.join(tmpDir, 'edges');
    const ruled = '---\n\nMorning thoughts\n\n---\n\nAfter\n';
    await createTemplate(dir, { name: 'Ruled', content: ruled });
    const chosen = await saveTemplate(dir, 'note/Ruled.md', { isDefault: true });
    assert.equal(chosen.content, '---\ndefault: true\n---\n\n' + ruled, 'the line lands above the page, not inside it');
    assert.equal(renderTemplateText(chosen.content).text, ruled);

    const lead = await createTemplate(dir, { name: 'Lead', content: '\n# Lead\n', isDefault: true });
    assert.equal(renderTemplateText(lead.content).text, '\n# Lead\n');
    assert.equal((await saveTemplate(dir, lead.id, { isDefault: false })).content, '\n# Lead\n');

    await saveTemplate(dir, lead.id, { content: 'over it, unread\n' });
    const kept = await Promise.all((await fs.readdir(path.join(dir, '.trash'))).map(f => fs.readFile(path.join(dir, '.trash', f), 'utf8')));
    assert.ok(kept.includes('\n# Lead\n'), 'what stood there was not kept');

    const when = renderTemplateText('{{date:Do [of] MMMM}}', { date: '2026-12-22' }).text;
    assert.equal(when, '22nd of December');
    const near = (t, date) => renderTemplateText(t, { date }).text;
    assert.equal(near('<< [[{{yesterday}}]] | [[{{tomorrow}}]] >>', '2026-01-01'), '<< [[2025-12-31]] | [[2026-01-02]] >>', 'the days before and after');
    assert.equal(near('{{date-1d}} {{date+1w:dddd D MMM}} {{date +1M:YYYY-MM-DD}} {{date-1y:YYYY}}', '2024-01-31'), '2024-01-30 Wednesday 7 Feb 2024-02-29 2023', 'so many days, weeks, months and years away');
    assert.equal(near('{{date+5m}} {{date+x}}', '2024-01-31'), '{{date+5m}} {{date+x}}', 'what is no day stays as it is written');
    assert.equal(renderTemplateText('{{date}}', { date: '2024-02-29' }).text, '2024-02-29', 'leap day renders verbatim');
    assert.equal(renderTemplateText('{{date}} ({{date:YYYY-MM-DD}})', { date: '0050-03-10' }).text, '0050-03-10 (0050-03-10)');
    for (const badDate of ['2026-02-31', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', 'not-a-date']) {
      assert.throws(
        () => renderTemplateText('{{date}}', { date: badDate }),
        err => err && err.statusCode === 400,
        `impossible date ${badDate} should be rejected with 400`,
      );
    }
  });

  await check("a page's own default: false and for: day properties survive becoming a template, default toggle, and render", async () => {
    const dir = path.join(tmpDir, 'own-props');
    const page = '---\nfor: day\ndefault: false\ntags: [work]\n---\n\n# Meeting {{date}}\n';
    const made = await createTemplate(dir, { name: 'Meeting', kind: 'note', content: page });
    assert.equal(made.kind, 'note');
    assert.equal(made.isDefault, false);
    assert.equal(made.content, page, 'copied byte for byte without dropping default: false');
    assert.equal(made.page, page, 'folder template page view keeps both for: day and default: false');
    const rendered = await renderSavedTemplate(dir, { id: made.id, vars: { date: '2026-05-01' } });
    assert.equal(rendered.text, '---\nfor: day\ndefault: false\ntags: [work]\n---\n\n# Meeting 2026-05-01\n');

    // Also with fromPage: true (stripping only identity properties like id/created) and default: no / 0.
    const fromPageSrc = '---\nid: note-1\ncreated: 2026-01-01\nfor: book\ndefault: no\n---\n\n# Outline\n';
    const expectedClean = '---\nfor: book\ndefault: no\n---\n\n# Outline\n';
    const copied = await createTemplate(dir, { name: 'Outline', kind: 'chapter', content: fromPageSrc, fromPage: true });
    assert.equal(copied.kind, 'chapter');
    assert.equal(copied.isDefault, false);
    assert.equal(copied.content, expectedClean);
    assert.equal(copied.page, expectedClean);
    assert.equal((await renderSavedTemplate(dir, { id: copied.id })).text, expectedClean);

    // Toggling isDefault on and back off preserves the page's own default: false and for: day byte for byte.
    const asDef = await saveTemplate(dir, made.id, { isDefault: true });
    assert.equal(asDef.isDefault, true);
    assert.equal(asDef.kind, 'note');
    assert.equal(asDef.page, page);
    assert.equal((await renderSavedTemplate(dir, { kind: 'note', vars: { date: '2026-05-02' } })).text, '---\nfor: day\ndefault: false\ntags: [work]\n---\n\n# Meeting 2026-05-02\n');
    const edited = '---\nfor: day\ndefault: false\ntags: [work]\n---\n\n# Edited {{date}}\n';
    const savedPage = await saveTemplate(dir, made.id, { page: edited });
    assert.equal(savedPage.isDefault, true);
    assert.equal(savedPage.page, edited);
    const unset = await saveTemplate(dir, made.id, { isDefault: false });
    assert.equal(unset.isDefault, false);
    assert.equal(unset.content, edited, 'unsetting default restores the page front matter cleanly');
    assert.equal(unset.page, edited);

    // Flat template keeps its own kind even when the page has colliding for:/default: properties.
    await fs.writeFile(path.join(dir, 'templates', 'Flat.md'), '---\nfor: day\ndefault: false\n---\nBody\n');
    const flatDef = await saveTemplate(dir, 'Flat.md', { isDefault: true });
    assert.equal(flatDef.kind, 'day');
    assert.equal(flatDef.isDefault, true);
    assert.equal(flatDef.page, '---\ndefault: false\n---\nBody\n');
    assert.equal((await renderSavedTemplate(dir, { id: 'Flat.md' })).text, '---\ndefault: false\n---\nBody\n');
    const flatSaved = await saveTemplate(dir, 'Flat.md', { page: '---\nfor: book\ndefault: false\n---\nNew\n' });
    assert.equal(flatSaved.kind, 'day');
    assert.equal(flatSaved.isDefault, true);
    assert.equal(flatSaved.page, '---\nfor: book\ndefault: false\n---\nNew\n');
    assert.equal((await renderSavedTemplate(dir, { id: 'Flat.md' })).text, '---\nfor: book\ndefault: false\n---\nNew\n');
  });

  await check('a sync copy starts nothing, and a name of emoji is short enough to be a file', async () => {
    const dir = path.join(tmpDir, 'copies');
    await createTemplate(dir, { name: 'Scene', kind: 'chapter', content: 'mine\n' });
    const copy = path.join(dir, 'templates', 'chapter', 'Scene.sync-conflict-20261222-101010-ABCDEF1.md');
    await fs.writeFile(copy, '---\ndefault: true\n---\ntheirs\n');
    assert.equal((await renderSavedTemplate(dir, { kind: 'chapter' })).template, null);
    await saveTemplate(dir, 'chapter/Scene.md', { isDefault: true });
    assert.equal((await renderSavedTemplate(dir, { kind: 'chapter' })).text, 'mine\n');
    assert.ok((await fs.readFile(copy, 'utf8')).includes('default: true'));
    const long = await createTemplate(dir, { name: '🌊'.repeat(100), content: 'x' });
    assert.ok(Buffer.byteLength(long.id) <= 200);
    await trashTemplate(dir, long.id);
  });

  await check('path traversal and invalid kinds are rejected', async () => {
    await assert.rejects(() => getTemplate(tmpDir, '../state.json'), err => err && err.statusCode === 400);
    await assert.rejects(() => getTemplate(tmpDir, 'note/../../secret.md'), err => err && err.statusCode === 400);
    await assert.rejects(() => createTemplate(tmpDir, { name: 'Bad', kind: 'invalid', content: '' }), err => err && err.statusCode === 400);
  });

  await check('HTTP /api/templates endpoints work end-to-end', async () => {
    srv = await startServer({ archiveDir: tmpDir, port: 0, host: '127.0.0.1' });
    const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
    const req = async (method, urlPath, body) => {
      const r = await fetch(`http://127.0.0.1:${srv.port}${urlPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, data: await r.json() };
    };

    const created = await req('POST', '/api/templates', {
      name: 'Book Log',
      kind: 'book',
      content: '# {{book}} by {{author}}\n\nStarted {{date}}.\n',
      isDefault: true,
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.template.id, 'book/Book Log.md');

    const listed = await req('GET', '/api/templates?kind=book');
    assert.equal(listed.status, 200);
    assert.equal(listed.data.templates.length, 1);

    const rendered = await req('POST', '/api/templates/render', {
      kind: 'book',
      vars: { book: 'Moby-Dick', author: 'Herman Melville', date: '2026-05-01' },
    });
    assert.equal(rendered.status, 200);
    assert.equal(rendered.data.text, '# Moby-Dick by Herman Melville\n\nStarted 2026-05-01.\n');

    const badDateRes = await req('POST', '/api/templates/render', {
      kind: 'book',
      vars: { book: 'Moby-Dick', date: '2026-02-31' },
    });
    assert.equal(badDateRes.status, 400);

    // What is refused over HTTP says why, and a stale save says what is there now.
    const again = await req('POST', '/api/templates', { name: 'Book Log', kind: 'book', content: 'x' });
    assert.equal(again.status, 409);
    assert.equal((await req('GET', '/api/templates/file?id=note/zz.md')).status, 404);
    assert.equal((await req('POST', '/api/templates', { name: 'Bad', kind: 'nope' })).status, 400);
    const stale = await req('PUT', '/api/templates/file', { id: 'book/Book Log.md', content: 'y', expectedRev: 'stale' });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.conflict, true);
    assert.ok(stale.data.currentRev && stale.data.currentContent.includes('{{book}}'));

    const oldFile = path.join(tmpDir, 'templates', 'note', 'Cafe.md');
    await fs.mkdir(path.dirname(oldFile), { recursive: true });
    await fs.writeFile(oldFile, Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const read = (await req('GET', '/api/templates/file?id=note/Cafe.md')).data.template;
    const lossy = await req('PUT', '/api/templates/file', { id: read.id, content: read.content + 'more\n', expectedRev: read.rev });
    assert.equal(lossy.status, 422);
    assert.deepEqual([...await fs.readFile(oldFile)], [0x63, 0x61, 0x66, 0xe9, 0x0a]);

    const del = await req('DELETE', `/api/templates/file?id=${encodeURIComponent(created.data.template.id)}`);
    assert.equal(del.status, 200);
    assert.equal(del.data.ok, true);
  });

  await check('templates follow source state, refuse closed book templates, undo note rules cleanly, and keep held templates closed without writing lasting rules', async () => {
    // 1. Settings arriving hold: template starts closed, book template is refused, and no lasting rule is written for anything else
    const holdDir = path.join(tmpDir, 'hold-tpl');
    await fs.mkdir(path.join(holdDir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(holdDir, 'archive.json'), JSON.stringify({
      version: 1,
      settings: { count: 1, updated: new Date().toISOString() },
    }));
    await fs.writeFile(path.join(holdDir, 'memory', 'notes', 'Waiting.md'), '# Waiting\n\nBody.\n');
    assert.equal(await isNoteAllowedForAgents(holdDir, 'Waiting.md'), false, 'note is temporarily held');
    const fromHeld = await createTemplate(holdDir, {
      kind: 'note',
      name: 'From Waiting',
      content: '# Waiting\n\nBody.\n',
      fromPage: true,
      fromNote: 'Waiting.md',
    });
    assert.equal(fromHeld.startClosed, true, 'template made while source is held starts closed');
    const holdExcl = await getExclusions(holdDir);
    assert.equal(holdExcl.items.length, 0, 'making a template while held must not write a lasting rule for the source');
    await assert.rejects(
      () => createTemplate(holdDir, {
        kind: 'book',
        name: 'Held Book',
        content: 'Body.\n',
        fromPage: true,
        fromNote: 'Waiting.md',
      }),
      err => err && err.statusCode === 400 && /Waiting for settings/i.test(err.message),
      'book template while held must be refused',
    );

    // 2. Saved closed note -> template marks startClosed; book kind refused; saving into empty note closes it and undoing takes rule back
    const closedDir = path.join(tmpDir, 'closed-tpl');
    await fs.mkdir(path.join(closedDir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(closedDir, 'memory', 'notes', 'Quiet.md'), '# Quiet\n\nPrivate words.\n');
    await setEntityAgentAccess(closedDir, [{ ref: 'note:Quiet.md', kind: 'linked-note', label: 'Quiet.md', allowAgents: false }]);
    await assert.rejects(
      () => createTemplate(closedDir, {
        kind: 'book',
        name: 'Quiet Book',
        content: 'Private words.\n',
        fromPage: true,
        fromNote: 'Quiet.md',
      }),
      err => err && err.statusCode === 400 && /cannot start closed/i.test(err.message),
      'book template from closed note must be refused',
    );
    const noteTpl = await createTemplate(closedDir, {
      kind: 'note',
      name: 'Quiet Note',
      content: '# Quiet\n\nPrivate words.\n',
      fromPage: true,
      fromNote: 'Quiet.md',
    });
    assert.equal(noteTpl.startClosed, true, 'saved closed note marks template startClosed');

    const empty = await createNote(closedDir, { title: 'Already There', content: '' });
    assert.equal(empty.allowAgents, true, 'empty note starts open');
    const rendered = await renderSavedTemplate(closedDir, { id: noteTpl.id });
    const savedExisting = await saveNote(closedDir, empty.path, rendered.text, { startClosed: rendered.template.startClosed });
    assert.equal(savedExisting.allowAgents, false, 'existing empty note saved from closed template becomes closed');
    assert.equal(savedExisting.templateClosed, true, 'saveNote reports that the template set the closing rule');
    assert.equal(await isNoteAllowedForAgents(closedDir, empty.path), false, 'existing empty note stays closed on disk');

    const undone = await saveNote(closedDir, empty.path, '', { expectedRev: savedExisting.rev, undoTemplateClosed: true });
    assert.equal(undone.allowAgents, true, 'undoing template back to empty removes the rule it added');
    assert.equal(await isNoteAllowedForAgents(closedDir, empty.path), true, 'undone empty note is open to agents again');

    // 3. Day entry created from a closed template (and template from a closed day) starts closed
    const dayTpl = await createTemplate(closedDir, {
      kind: 'day',
      name: 'Quiet Day',
      content: 'Private day prompt.\n',
      fromPage: true,
      fromNote: 'Quiet.md',
    });
    assert.equal(dayTpl.startClosed, true, 'day template from closed note marks startClosed');
    const createdDay = await createMemoryEntry(closedDir, {
      date: '2026-12-28',
      title: '28 December',
      body: 'Private day prompt.\nMore.',
      startClosed: dayTpl.startClosed,
    });
    const exAfterDay = await getExclusions(closedDir);
    const mapAfterDay = await loadArchiveExclusionMap(closedDir);
    assert.ok(matchExclusion(exAfterDay, createdDay.entry.id, { kind: 'memory' }, mapAfterDay), 'new day from closed template is excluded');

    // Template made from a closed day also carries startClosed
    const dayFromClosedDay = await createTemplate(closedDir, {
      kind: 'day',
      name: 'From Quiet Day',
      content: 'Private day prompt.\n',
      fromPage: true,
      fromEntry: createdDay.entry.id,
    });
    assert.equal(dayFromClosedDay.startClosed, true, 'day template from closed day marks startClosed');

    // Open day -> template does not carry startClosed
    const openDay = await createMemoryEntry(closedDir, { date: '2026-12-27', title: '27 December', body: 'Open day.\n' });
    const dayFromOpenDay = await createTemplate(closedDir, {
      kind: 'day',
      name: 'From Open Day',
      content: 'Open day.\n',
      fromPage: true,
      fromEntry: openDay.entry.id,
    });
    assert.equal(dayFromOpenDay.startClosed, false, 'day template from open day stays open');
    await setExclusion(closedDir, openDay.entry.id, false);
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}

console.log(`notes-templates: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
