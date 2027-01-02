#!/usr/bin/env node
// UI & server test for Draft 2: Prologue/Epilogue ordering, multi-paragraph Word comments & clean
// import preview, Obsidian templates with default: true, Morning page Ask (with privacy & left-out
// enforcement), and read-picker ArrowDown reaching folder arrows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { orderManuscriptChapters, orderWithParts } from '../server/notes/obsidian-scan.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';
import { listTemplates, saveTemplate } from '../server/notes/templates.mjs';
import { parseDraftBuffer, previewDraftBuffer } from '../server/export/draft-import.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { signedNote } from '../ui/studio/word-note.js';
import { p, says, word } from './helpers/word-draft.mjs';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  waitForCondition,
} from './ui-harness.mjs';

process.env.ALEXANDRIA_AGENTS = 'none';

const runner = createRunner();
const errors = [];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ax-import-asking-'));
let srv = null, browser = null;
const seenPrompts = [];

try {
  // 1. Prologue and Epilogue stand before and after numbered chapters wherever their files lie
  await runner.check('Prologue and Epilogue sort before and after numbered chapters in root, single folder, and part folders', () => {
    const besideSingle = [
      { relPath: 'Novel/Epilogue.md', name: 'Epilogue.md', stem: 'Epilogue', title: 'Epilogue', order: null },
      { relPath: 'Novel/Prologue.md', name: 'Prologue.md', stem: 'Prologue', title: 'Prologue', order: null },
      { relPath: 'Novel/Chapters/02.md', name: '02.md', stem: '02', title: '02', order: 2 },
      { relPath: 'Novel/Chapters/01.md', name: '01.md', stem: '01', title: '01', order: 1 },
    ];
    assert.deepEqual(orderWithParts(besideSingle, 'Novel').ordered.map((c) => c.stem), ['Prologue', '01', '02', 'Epilogue']);

    const sameFolder = [
      { relPath: 'Chapters/Epilogue.md', name: 'Epilogue.md', stem: 'Epilogue', title: 'Epilogue', order: null },
      { relPath: 'Chapters/01.md', name: '01.md', stem: '01', title: '01', order: 1 },
      { relPath: 'Chapters/Prologue.md', name: 'Prologue.md', stem: 'Prologue', title: 'Prologue', order: null },
      { relPath: 'Chapters/02.md', name: '02.md', stem: '02', title: '02', order: 2 },
    ];
    assert.deepEqual(orderManuscriptChapters(sameFolder).map((c) => c.stem), ['Prologue', '01', '02', 'Epilogue']);

    const withParts = [
      { relPath: 'Novel/Epilogue.md', name: 'Epilogue.md', stem: 'Epilogue', title: 'Epilogue', order: null },
      { relPath: 'Novel/Part 2/01.md', name: '01.md', stem: '01', title: '01', order: 1 },
      { relPath: 'Novel/Prologue.md', name: 'Prologue.md', stem: 'Prologue', title: 'Prologue', order: null },
      { relPath: 'Novel/Part 1/01.md', name: '01.md', stem: '01', title: '01', order: 1 },
    ];
    const parted = orderWithParts(withParts, 'Novel');
    assert.deepEqual(parted.ordered.map((c) => c.relPath), ['Novel/Prologue.md', 'Novel/Part 1/01.md', 'Novel/Part 2/01.md', 'Novel/Epilogue.md']);
    assert.equal(parted.parts.length, 2);

    // Explicit order still wins over Prologue/Epilogue rules
    assert.deepEqual(
      orderManuscriptChapters(sameFolder, ['02.md', 'Epilogue.md', 'Prologue.md', '01.md']).map((c) => c.stem),
      ['02', 'Epilogue', 'Prologue', '01'],
    );
  });

  // 2. Multi-paragraph Word comments round-trip cleanly and never leak <!-- ax-word... --> into preview firstWords
  await runner.check('Multi-paragraph Word comments keep paragraph breaks and stay out of import preview firstWords', async () => {
    const stamp = '2021-05-17T14:39:00Z';
    const ref = (id) => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
    const comment = (id, body) => `<w:comment w:id="${id}" w:author="An Editor" w:date="${stamp}">${body}</w:comment>`;
    const body = p(says('The ') + '<w:commentRangeStart w:id="0"/>' + says('grey sea') + '<w:commentRangeEnd w:id="0"/>' + ref(0) + says(' was still under the fog.'));
    const notes = comment(0, p(says('First paragraph.') + '<w:br/>' + says('Second line.')) + p(says('Second paragraph.')));
    const buf = word(body, {}, {
      'word/comments.xml': `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${notes}</w:comments>`,
    });

    const prev = await previewDraftBuffer(buf, 'shore.docx');
    const fw = prev.chapters[0]?.firstWords || '';
    assert.doesNotMatch(fw, /<!--|ax-word-start|ax-word-end|An Editor/, `preview leaked comment markers: ${fw}`);
    assert.match(fw, /^The grey sea was still under the fog\./, `unexpected preview: ${fw}`);

    const parsed = await parseDraftBuffer(buf, 'shore.docx');
    const chText = parsed.chapters[0].text;
    const m = /<!-- (Word[\s\S]*?) -->(<!-- ax-word-end[\s\S]*?-->)/.exec(chText);
    assert.ok(m, 'expected signed Word comment in chapter text');
    const decoded = signedNote(m[1], m[2]);
    assert.equal(decoded?.text, 'First paragraph.\nSecond line.\n\nSecond paragraph.');

    const docxDir = path.join(tmp, 'docx-check');
    const msAt = path.join(docxDir, 'manuscripts', 'ms-shore');
    fs.mkdirSync(msAt, { recursive: true });
    fs.writeFileSync(path.join(msAt, 'manuscript.json'), JSON.stringify({ id: 'ms-shore', title: 'Shore', kind: 'novel', chapters: [{ n: 1, title: 'Water', file: '01.md' }] }));
    fs.writeFileSync(path.join(msAt, '01.md'), chText, 'utf8');
    const { buffer } = await exportManuscriptDocx(docxDir, 'ms-shore');
    const cXml = new AdmZip(buffer).readAsText('word/comments.xml');
    assert.equal((cXml.match(/<w:p\b/g) || []).length, 2, `expected 2 <w:p> paragraphs in exported comment XML: ${cXml}`);
    assert.ok(cXml.includes('<w:br/>'), `expected <w:br/> preserved inside first paragraph: ${cXml}`);
  });

  // 3. Obsidian template with default: true never becomes default by itself
  await runner.check('Obsidian template with default: true is imported as non-default and stays idempotent on re-import', async () => {
    const vault = path.join(tmp, 'vault-tpl');
    const archive = path.join(tmp, 'archive-tpl');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    fs.mkdirSync(path.join(vault, 'Templates'), { recursive: true });
    fs.mkdirSync(archive, { recursive: true });
    fs.writeFileSync(path.join(vault, '.obsidian', 'templates.json'), '{"folder":"Templates"}');
    fs.writeFileSync(path.join(vault, 'Templates', 'Field.md'), '---\ndefault: true\ntags: [field]\n---\n\n# {{title}}\n');

    const dry1 = await dryRunObsidianVault(archive, { vaultPath: vault });
    await importObsidianVault(archive, { vaultPath: vault, folders: dry1.folders.map((f) => ({ path: f.path, action: f.suggest })) });

    const list1 = (await listTemplates(archive)).templates;
    const field1 = list1.find((t) => t.id === 'note/Field.md');
    assert.ok(field1, 'Field.md template should be imported');
    assert.equal(field1.isDefault, false, 'imported Obsidian template must not become default by itself');
    assert.match(field1.content, /tags: \[field\]/, 'other frontmatter properties must stay intact');

    // Re-importing the unchanged vault reports 0 conflicts and 0 changes
    const dry2 = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual([dry2.totals.new, dry2.totals.changed, dry2.totals.conflict], [0, 0, 0]);

    // Explicitly setting default in Alexandria still works
    await saveTemplate(archive, 'note/Field.md', { isDefault: true });
    const field2 = (await listTemplates(archive)).templates.find((t) => t.id === 'note/Field.md');
    assert.equal(field2.isDefault, true, 'explicit user choice should set default');

    await closeNoteIndex(archive);
    await closeArchiveIndex(archive);
  });

  // 4, 5 & Studio Word comment pre-wrap check in live server + browser with stand-in agent
  const liveArchive = path.join(tmp, 'live-archive');
  await ensureArchiveLayout(liveArchive);
  setConversationRunner(async ({ prompt, onDelta }) => {
    seenPrompts.push(String(prompt || ''));
    const reply = 'Morning answer received.';
    onDelta?.(reply);
    return reply;
  });
  const rawSrv = await startServer({ archiveDir: liveArchive, port: 0 });
  srv = {
    baseUrl: `http://${rawSrv.host}:${rawSrv.port}`,
    token: rawSrv.token,
    headers: { 'X-Alexandria-Token': rawSrv.token },
    archiveDir: liveArchive,
    stop: async () => {
      await rawSrv.close();
      await closeNoteIndex(liveArchive);
      await closeArchiveIndex(liveArchive);
    },
  };
  const api = async (p, opts = {}) => {
    const r = await fetch(`${srv.baseUrl}${p}`, {
      ...opts,
      headers: { ...srv.headers, ...(opts.headers || {}) },
    });
    const text = await r.text();
    return { status: r.status, ok: r.ok, text, json: () => (text ? JSON.parse(text) : null) };
  };

  // Seed one open book and one manuscript (with a note-to-yourself %%PRIVATE_COMMENT%%)
  const epub = createSampleEpub({
    title: 'Northern Soundings',
    author: 'Clara Fenwick',
    year: '1894',
    chapters: [{
      title: 'Chapter 1. Benchmarks',
      body: [
        'OPEN_BOOK_MORNING_PASSAGE: The surveyors measured twice across the grey channel before trusting a single figure.',
        'LATER_SPOILER_PASSAGE: This later paragraph must not appear ahead of the first block.',
      ],
    }],
  });
  const impBook = await importEpubApi(srv.baseUrl, epub, 'soundings.epub', srv.token);
  const workId = impBook.work?.id || impBook.id;
  const { texts } = (await api(`/api/works/${encodeURIComponent(workId)}/texts?include=blocks`)).json();
  const textId = texts[0].id;
  const firstBlockId = texts[0].blocks[0].id;

  const ms = (await api('/api/manuscripts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Harbour Draft', kind: 'novel' }),
  })).json().manuscript;
  await api(`/api/manuscripts/${encodeURIComponent(ms.id)}/chapters/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Quay',
      text: 'OPEN_DRAFT_MORNING_LINE: The lantern flickered over the wet stones. %%PRIVATE_DRAFT_SECRET%%\n\n<!-- Word · An Editor · 2021-05-17 — First para. ↵  ↵ Second para. --><!-- ax-word-end 0 2021-05-17T14:39:00Z An%20Editor -->',
    }),
  });

  // Set morning page state so both the open book and open manuscript appear on #morning
  await api('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'last.reader', value: textId, seq: 10 }),
  });
  await api('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'place.' + workId, value: { textId, block: firstBlockId, book: 0.1 }, seq: 11 }),
  });
  await api('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'last.studio', value: `${ms.id}/01`, seq: 12 }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', async (r) => {
    if (r.request().method() === 'GET') {
      await r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          agents: [{ id: 'claude', name: 'Claude Code', installed: true, signedIn: true, models: [{ id: 'sonnet', label: 'Sonnet' }] }],
        }),
      });
      return;
    }
    await r.continue();
  });

  // 4a. Morning page Ask sends visible items (and strips %%PRIVATE_DRAFT_SECRET%%, omits later spoiler)
  await runner.check('Asking on the morning page carries what stands on it while obeying closed, left-out, and private-note rules', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#morning`, { waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-it');
    await page.waitForTimeout(800);

    // Intercept /api/summon to confirm client sends morning anchor.refs, then let it reach real server + stand-in runner
    let clientAnchor = null;
    await page.route('**/api/summon', async (r) => {
      if (r.request().method() === 'POST') {
        const body = JSON.parse(r.request().postData() || '{}');
        clientAnchor = body.anchor;
      }
      await r.continue();
    });

    await page.keyboard.press('@');
    const inp = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp.waitFor({ state: 'visible' });
    await inp.fill('What stands on my morning page?');
    await inp.press('Enter');
    await waitForCondition(() => seenPrompts.length >= 1, 'stand-in agent did not receive morning prompt', 12000);
    await page.unroute('**/api/summon');

    assert.ok(Array.isArray(clientAnchor?.refs) && clientAnchor.refs.length >= 2, `morning Ask should attach visible refs, got ${JSON.stringify(clientAnchor)}`);
    const p1 = seenPrompts.at(-1);
    assert.ok(p1.includes('On your morning page today:'), 'prompt should include morning page heading');
    assert.ok(p1.includes('OPEN_BOOK_MORNING_PASSAGE'), 'prompt should include visible morning book passage');
    assert.ok(p1.includes('OPEN_DRAFT_MORNING_LINE'), 'prompt should include visible morning manuscript draft');
    assert.ok(!p1.includes('LATER_SPOILER_PASSAGE'), 'prompt must not include blocks after the morning stopping point');
    assert.ok(!p1.includes('PRIVATE_DRAFT_SECRET'), 'prompt must strip %%notes to yourself%%');

    // Now close the book (privacy exclusion) and leave out the manuscript chapter:
    // (a) Closing the book omits it from morning Ask while keeping the open manuscript
    const closeRes = await api('/api/privacy/exclusions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: workId, label: 'Northern Soundings', kind: 'work' }),
    });
    assert.ok(closeRes.ok, `failed to close book: ${closeRes.text}`);

    const rMixed = await api('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent: 'claude',
        place: 'morning',
        prompt: 'What is open on my morning page?',
        anchor: { refs: [firstBlockId, `${ms.id}/01`], title: 'Morning page' },
      }),
    });
    assert.ok(rMixed.ok, `mixed open+closed morning ask should succeed for open items: ${rMixed.status} ${rMixed.text}`);
    const p2 = seenPrompts.at(-1);
    assert.ok(p2.includes('OPEN_DRAFT_MORNING_LINE'), 'open manuscript should still be sent');
    assert.ok(!p2.includes('OPEN_BOOK_MORNING_PASSAGE'), 'closed book must NOT be sent on morning page');

    // (b) Leaving out the manuscript chapter too leaves nothing open -> refused, nothing sent
    const loRes = await api(`/api/works/${encodeURIComponent(ms.id)}/knows/leave-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `${ms.id}/01`, kind: 'chapter', label: 'Quay', leaveOut: true }),
    });
    assert.ok(loRes.ok, `failed to leave out chapter: ${loRes.text}`);
    const beforeClosedAll = seenPrompts.length;
    const rClosedAll = await api('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent: 'claude',
        place: 'morning',
        prompt: 'Tell me about these',
        anchor: { refs: [firstBlockId, `${ms.id}/01`], title: 'Morning page' },
      }),
    });
    assert.equal(rClosedAll.status, 403, `all-closed/left-out morning ask should be refused, got ${rClosedAll.status}`);
    assert.equal(seenPrompts.length, beforeClosedAll, 'agent must not be called when no morning items may leave');

    // (c) Only a left-out manuscript chapter (no privacy exclusion) -> 409 left_out, nothing sent
    const rLeftOutOnly = await api('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent: 'claude',
        place: 'morning',
        prompt: 'Tell me about my draft',
        anchor: { refs: [`${ms.id}/01`], title: 'Morning page' },
      }),
    });
    assert.equal(rLeftOutOnly.status, 409, `left-out-only morning ask should return 409, got ${rLeftOutOnly.status}`);
    assert.equal(seenPrompts.length, beforeClosedAll, 'agent must not be called for left-out-only morning ask');

    // Bring book back open for the long-chapter/long-note/question/preview morning checks below
    const delEx = await api(`/api/privacy/exclusions?ref=${encodeURIComponent(workId)}`, { method: 'DELETE' });
    assert.ok(delEx.ok, `failed to reopen book: ${delEx.status} ${delEx.text}`);
    await api(`/api/works/${encodeURIComponent(ms.id)}/knows/leave-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `${ms.id}/01`, kind: 'chapter', label: 'Quay', leaveOut: false }),
    });
  });

  // 4b. Long draft chapter & long note with short dialogue-sized paragraphs ending in markers
  //     (1, 2, and 3 things on the page), morning question at #reader/<chapter>?at=<mark>,
  //     and /api/privacy/preview listing each morning item exactly once.
  await runner.check('Morning Ask always sends the shown end/middle of long drafts and notes (1, 2, 3 items), mark questions, and deduplicates privacy preview', async () => {
    const msLong = (await api('/api/manuscripts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Long Quay Draft', kind: 'novel' }),
    })).json().manuscript;
    const chapParas = Array.from({ length: 120 }, (_, i) => `"Line ${i + 1} across the wet timber quay," said Clara softly.`);
    chapParas[9] = 'CHAPTER_PARA10_MARKER: Clara paused beside the tenth mooring post and listened to the bell.';
    chapParas[35] = 'CHAPTER_MID_MARKER_442: She paused halfway down the jetty to check the tide gauge.';
    chapParas.push('CHAPTER_END_MARKER_991: The last foghorn answered from beyond the outer bar.');
    const chapBody = chapParas.join('\n\n');
    assert.ok(chapBody.length > 6200, 'chapter should exceed full 6,000-char morning budget');
    await api(`/api/manuscripts/${encodeURIComponent(msLong.id)}/chapters/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Jetty', text: chapBody }),
    });

    const noteParas = Array.from({ length: 120 }, (_, i) => `Field entry ${i + 1}: the north channel marker stood clear above the shoal.`);
    noteParas[58] = 'NOTE_MID_MARKER_512: The compass drifted four degrees near the iron pier.';
    noteParas.push('NOTE_END_MARKER_773: Final sounding confirmed twelve fathoms at low slack.');
    const noteBody = noteParas.join('\n\n');
    assert.ok(noteBody.length > 7500, 'note should exceed full 6,000-char morning budget');
    const notePath = 'Field/LongNote.md';
    const noteRef = `note:${notePath}`;
    const fullNotePath = path.join(liveArchive, 'memory', 'notes', 'Field', 'LongNote.md');
    fs.mkdirSync(path.dirname(fullNotePath), { recursive: true });
    fs.writeFileSync(fullNotePath, noteBody, 'utf8');

    const annCreate = await api('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId,
        textId,
        target: firstBlockId,
        quote: 'The surveyors measured twice across the grey channel',
        start: 27,
        end: 79,
        note: 'QUESTION_MARK_MARKER_884: Why did the surveyors distrust the first figure?',
      }),
    });
    assert.ok(annCreate.ok, `failed to create mark question: ${annCreate.status} ${annCreate.text}`);
    const markId = annCreate.json()?.annotation?.id || annCreate.json()?.id;
    assert.ok(markId && markId.startsWith('a-'), `expected mark id a-..., got ${markId}`);

    const chapRef = `${msLong.id}/01`;
    const askMorning = async (refs, places) => {
      const r = await api('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: 'claude',
          place: 'morning',
          prompt: 'What happens next?',
          anchor: { refs, ...(places ? { places } : {}), title: 'Morning page' },
        }),
      });
      assert.ok(r.ok, `morning ask failed (${refs.length} items): ${r.status} ${r.text}`);
      return seenPrompts.at(-1);
    };

    const noteEndPlace = { [noteRef]: { at: noteBody.length, quote: 'Final sounding confirmed twelve fathoms at low slack.' } };
    const noteMidPlace = { [noteRef]: { at: noteBody.indexOf('NOTE_MID_MARKER_512') + 40, quote: 'NOTE_MID_MARKER_512: The compass drifted four degrees near the iron pier.' } };
    const chapEndPlace = { [chapRef]: { at: chapBody.length, quote: 'The last foghorn answered from beyond the outer bar.' } };

    // 1 thing on the page (chapter alone; note alone at end and at middle)
    const p1Chap = await askMorning([chapRef], chapEndPlace);
    assert.ok(p1Chap.includes('CHAPTER_END_MARKER_991'), '1 item: long chapter must include ending marker');
    const p1ChapNoPlace = await askMorning([chapRef]);
    assert.ok(p1ChapNoPlace.includes('CHAPTER_END_MARKER_991'), '1 item (no place hint): long chapter must count blank lines and cut from start');
    const p1NoteEnd = await askMorning([noteRef], noteEndPlace);
    assert.ok(p1NoteEnd.includes('NOTE_END_MARKER_773'), '1 item: long note must include ending marker');
    const p1NoteMid = await askMorning([noteRef], noteMidPlace);
    assert.ok(p1NoteMid.includes('NOTE_MID_MARKER_512'), '1 item: long note must include mid-note shown passage');

    // 2 things on the page (3,000-char share each)
    const p2Chap = await askMorning([chapRef, firstBlockId], chapEndPlace);
    assert.ok(p2Chap.includes('CHAPTER_END_MARKER_991'), '2 items: long chapter must include ending marker');
    assert.ok(!p2Chap.includes('[object Object]'), 'book passage label must never contain [object Object]');
    assert.ok(p2Chap.includes('Northern Soundings · Benchmarks'), `book passage label should show book and chapter title, got: ${p2Chap.slice(p2Chap.indexOf('On your morning page today:'))}`);
    const p2Note = await askMorning([noteRef, firstBlockId], noteEndPlace);
    assert.ok(p2Note.includes('NOTE_END_MARKER_773'), '2 items: long note must include ending marker');

    // 3 things on the page (2,000-char share each)
    const p3All = await askMorning([chapRef, noteRef, firstBlockId], { ...chapEndPlace, ...noteEndPlace });
    assert.ok(p3All.includes('CHAPTER_END_MARKER_991'), '3 items: long chapter must include ending marker');
    assert.ok(p3All.includes('NOTE_END_MARKER_773'), '3 items: long note must include ending marker');
    const p3Q = await askMorning([chapRef, firstBlockId, markId], { ...chapEndPlace, [markId]: { quote: 'Why did the surveyors distrust the first figure?' } });
    assert.ok(p3Q.includes('CHAPTER_END_MARKER_991'), '3 items with mark question: long chapter ending preserved');
    assert.ok(p3Q.includes('QUESTION_MARK_MARKER_884'), '3 items with mark question: mark question text included');

    // /api/privacy/preview lists each morning thing exactly once (no empty-text duplicate)
    const prevRes = await api('/api/privacy/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent: 'claude',
        place: 'morning',
        prompt: 'What happens next?',
        anchor: { refs: [chapRef, noteRef, firstBlockId], places: { ...chapEndPlace, ...noteEndPlace }, title: 'Morning page' },
      }),
    });
    assert.ok(prevRes.ok, `privacy preview failed: ${prevRes.status} ${prevRes.text}`);
    const willSend = prevRes.json()?.willSend || [];
    const morningRefs = willSend.filter((x) => [chapRef, noteRef, firstBlockId].includes(x.ref));
    assert.equal(morningRefs.length, 3, `expected each of 3 morning items once in privacy preview, got ${JSON.stringify(morningRefs.map((x) => ({ ref: x.ref, chars: x.chars })))}`);
    assert.ok(morningRefs.every((x) => x.chars > 0), `every morning item in preview must carry its text: ${JSON.stringify(morningRefs.map((x) => ({ ref: x.ref, chars: x.chars })))}`);

    // Live browser check on #morning: writing in the long note + question mark (#reader/<chapter>?at=<mark>)
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.note', value: { path: notePath, at: noteBody.length }, seq: 25 }),
    });
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'morning', value: null, seq: 26 }),
    });
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) {
        if (k !== 'alexandria.token') localStorage.removeItem(k);
      }
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-it');
    await page.waitForTimeout(800);

    let liveAnchor = null;
    await page.route('**/api/summon', async (r) => {
      if (r.request().method() === 'POST') {
        liveAnchor = JSON.parse(r.request().postData() || '{}').anchor;
      }
      await r.continue();
    });
    const beforeLive = seenPrompts.length;
    await page.keyboard.press('@');
    const inp2 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp2.waitFor({ state: 'visible' });
    await inp2.fill('What did I just note and ask?');
    await inp2.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeLive, 'stand-in agent did not receive live long-note morning prompt', 12000);
    await page.unroute('**/api/summon');

    const pLive = seenPrompts.at(-1);
    assert.ok(liveAnchor?.refs?.includes(noteRef), `live morning Ask should include long note ref, got ${JSON.stringify(liveAnchor)}`);
    assert.ok(pLive.includes('NOTE_END_MARKER_773'), 'live morning Ask on long note must send the ending line shown on the page');
    assert.ok(!pLive.includes('[object Object]'), 'book passage title must never say [object Object]');
    if (liveAnchor?.refs?.includes(markId)) {
      assert.ok(pLive.includes('QUESTION_MARK_MARKER_884'), 'live morning Ask with mark question must send the question text');
    }

    // 4c. Agent-made morning page: 120-paragraph chapter, agent question about paragraph 10,
    //     plus writing at the end of the same chapter + book passage (verifying no [object Object]).
    const todayIso = (() => {
      const d = new Date();
      d.setHours(d.getHours() - 4);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    })();
    const morningDir = path.join(liveArchive, 'mornings');
    fs.mkdirSync(morningDir, { recursive: true });
    fs.writeFileSync(path.join(morningDir, `${todayIso}.json`), JSON.stringify({
      day: todayIso,
      at: new Date().toISOString(),
      agent: 'claude',
      do: [{
        agent: 'claude',
        verb: 'morning.compose',
        target: { surface: 'morning' },
        params: {
          day: todayIso,
          lead: 'question',
          side: 'left',
          order: ['writing', 'reading'],
          question: {
            about: chapRef,
            words: chapParas[9],
            text: 'AGENT_MORNING_QUESTION_555: Why did Clara hesitate at the tenth post?',
          },
        },
      }],
    }, null, 2), 'utf8');
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.note', value: null, seq: 30 }),
    });
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.studio', value: chapRef, seq: 31 }),
    });
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'morning', value: null, seq: 32 }),
    });
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) {
        if (k !== 'alexandria.token') localStorage.removeItem(k);
      }
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-question[data-agent]');
    await page.waitForTimeout(800);

    let agentMorningAnchor = null;
    await page.route('**/api/summon', async (r) => {
      if (r.request().method() === 'POST') {
        agentMorningAnchor = JSON.parse(r.request().postData() || '{}').anchor;
      }
      await r.continue();
    });
    const beforeAgentMorning = seenPrompts.length;
    await page.keyboard.press('@');
    const inp3 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp3.waitFor({ state: 'visible' });
    await inp3.fill('What about that question and where I stopped?');
    await inp3.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeAgentMorning, 'stand-in agent did not receive agent-made morning prompt', 12000);
    await page.unroute('**/api/summon');

    const pAgentMorning = seenPrompts.at(-1);
    assert.ok(pAgentMorning.includes('CHAPTER_PARA10_MARKER'), `agent-made morning Ask must send paragraph 10 beside the question (anchor: ${JSON.stringify(agentMorningAnchor)})`);
    assert.ok(pAgentMorning.includes('AGENT_MORNING_QUESTION_555'), 'agent-made morning Ask must send the agent question text');
    assert.ok(pAgentMorning.includes('CHAPTER_END_MARKER_991'), 'two things from one chapter must keep both places (paragraph 10 and end)');
    assert.ok(!pAgentMorning.includes('[object Object]'), 'book passage label must never contain [object Object]');
    if (agentMorningAnchor?.refs?.includes(firstBlockId)) {
      assert.ok(pAgentMorning.includes('Northern Soundings · Benchmarks'), 'book passage label should show book and chapter title');
    }

    // Agent question text also travels for note and mark sources
    const pNoteQ = await askMorning([noteRef], { [noteRef]: { quote: 'NOTE_MID_MARKER_512: The compass drifted four degrees near the iron pier.', question: 'AGENT_NOTE_Q_666: Why did the compass drift?' } });
    assert.ok(pNoteQ.includes('NOTE_MID_MARKER_512') && pNoteQ.includes('AGENT_NOTE_Q_666'), 'agent question and passage should travel for a note source');
    const pMarkQ = await askMorning([markId], { [markId]: { quote: 'Why did the surveyors distrust the first figure?', question: 'AGENT_MARK_Q_777: What was the second reading?' } });
    assert.ok(pMarkQ.includes('QUESTION_MARK_MARKER_884') && pMarkQ.includes('AGENT_MARK_Q_777'), 'agent question should travel for a mark source');

    // 4d. Two places in one ~2,100-char paragraph (question at start, writing stopped at end)
    //     both live on #morning with a book passage beside it and under tighter 3-item / 4,200-char budgets.
    const msOnePara = (await api('/api/manuscripts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Beacon Draft', kind: 'novel' }),
    })).json().manuscript;
    const longParaStart = 'LONG_PARA_START_MARKER: The outer beacon blinked twice through the drizzle.';
    const longParaEnd = 'LONG_PARA_END_MARKER: She shut the ledger and bolted the door.';
    const longParaMiddle = 'Across the quiet quay the lantern swung slowly above the pilings while the tide crept up the lower steps. '.repeat(19).trim();
    const longPara = `${longParaStart} ${longParaMiddle} ${longParaEnd}`;
    assert.ok(longPara.length >= 2000 && longPara.length <= 2400, `expected ~2,100-char paragraph, got ${longPara.length}`);
    const oneParaChapBody = [
      'Short opening line one.',
      'Short opening line two.',
      longPara,
    ].join('\n\n');
    await api(`/api/manuscripts/${encodeURIComponent(msOnePara.id)}/chapters/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Beacon', text: oneParaChapBody }),
    });
    const oneParaRef = `${msOnePara.id}/01`;

    // Also a ~4,200-char single-paragraph chapter (exceeds draftNear LONG = 3,000) with a footnote mark among the first words of the last sentence
    const hugeParaStart = 'HUGE_PARA_START_MARKER: First watch began under a copper moon.';
    const hugeParaEnd = 'She shut the ledger[^1] and bolted the HUGE_PARA_END_MARKER door.';
    const hugeParaEndPlain = 'She shut the ledger and bolted the HUGE_PARA_END_MARKER door.';
    const hugePara = `${hugeParaStart} ${'The wind shifted west along the outer shingle while bells rang from the moored sloops. '.repeat(48).trim()} ${hugeParaEnd}\n\n[^1]: Kept under the bench.`;
    assert.ok(hugePara.length > 4000, `expected >4,000-char paragraph, got ${hugePara.length}`);
    await api(`/api/manuscripts/${encodeURIComponent(msOnePara.id)}/chapters/2`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Breakwater', text: hugePara }),
    });
    const hugeParaRef = `${msOnePara.id}/02`;

    // Direct 3-item check (forces bodyCap < 2000 -> two windows of the same 2,100-char paragraph)
    const pOnePara3 = await askMorning([oneParaRef, noteRef, firstBlockId], {
      [oneParaRef]: [
        { quote: longParaStart, question: 'LONG_PARA_Q_811: Why did the beacon blink twice?' },
        { quote: longParaEnd, at: oneParaChapBody.length },
      ],
      ...noteEndPlace,
    });
    assert.ok(pOnePara3.includes('LONG_PARA_START_MARKER'), '3-item same-paragraph Ask must keep start window');
    assert.ok(pOnePara3.includes('LONG_PARA_END_MARKER'), '3-item same-paragraph Ask must keep end window');
    assert.ok(pOnePara3.includes('LONG_PARA_Q_811'), '3-item same-paragraph Ask must keep question text');

    // Direct >4,000-char single-paragraph check with footnote mark in the first words of the last sentence
    const pHugePara = await askMorning([hugeParaRef], {
      [hugeParaRef]: [
        { quote: hugeParaStart, question: 'HUGE_PARA_Q_812: What happened on first watch?' },
        { quote: hugeParaEndPlain, at: hugePara.length },
      ],
    });
    assert.ok(pHugePara.includes('HUGE_PARA_START_MARKER'), '4,200-char same-paragraph Ask must keep start window');
    assert.ok(pHugePara.includes('HUGE_PARA_END_MARKER'), '4,200-char same-paragraph Ask with footnote mark must keep end window');
    assert.ok(pHugePara.includes('HUGE_PARA_Q_812'), '4,200-char same-paragraph Ask must keep question text');

    const clearMorningAndHand = async () => {
      let seq = Date.now() * 1000 + 1000000;
      for (const key of ['morning', 'evening', 'hand.state']) {
        await api('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, value: null, seq: seq++ }),
        });
      }
      await page.evaluate(() => {
        for (const k of Object.keys(localStorage)) {
          if (k !== 'alexandria.token') localStorage.removeItem(k);
        }
      });
    };

    // Live #morning check with one ~2,100-char paragraph + book passage beside it
    fs.writeFileSync(path.join(morningDir, `${todayIso}.json`), JSON.stringify({
      day: todayIso,
      at: new Date().toISOString(),
      agent: 'claude',
      do: [{
        agent: 'claude',
        verb: 'morning.compose',
        target: { surface: 'morning' },
        params: {
          day: todayIso,
          lead: 'question',
          side: 'left',
          order: ['writing', 'reading'],
          question: {
            about: oneParaRef,
            words: longParaStart,
            text: 'LONG_PARA_Q_811: Why did the beacon blink twice?',
          },
        },
      }],
    }, null, 2), 'utf8');
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.studio', value: oneParaRef, seq: Date.now() * 1000 + 500000 }),
    });
    await clearMorningAndHand();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-question[data-agent]');
    await page.waitForTimeout(800);
    const beforeOnePara = seenPrompts.length;
    await page.keyboard.press('@');
    const inp4 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp4.waitFor({ state: 'visible' });
    await inp4.fill('How do these two ends of the paragraph connect?');
    await inp4.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeOnePara, 'stand-in agent did not receive same-paragraph morning prompt', 12000);
    const pLiveOnePara = seenPrompts.at(-1);
    assert.ok(pLiveOnePara.includes('LONG_PARA_START_MARKER'), `live #morning same-paragraph Ask must keep start marker, got: ${pLiveOnePara.slice(pLiveOnePara.indexOf('<archive-material>'), pLiveOnePara.indexOf('</archive-material>') + 20)}`);
    assert.ok(pLiveOnePara.includes('LONG_PARA_END_MARKER'), 'live #morning same-paragraph Ask must keep end marker');
    assert.ok(pLiveOnePara.includes('LONG_PARA_Q_811'), 'live #morning same-paragraph Ask must keep question text');

    // 4e. Earlier questions follow what the page says now (mark and memory note)
    const markSentence = 'MARK_FACT_311: The barometer dropped six points before dusk.';
    const markQuestion = 'MARK_Q_411: Why did the barometer drop before dusk?';
    const ann2Res = await api('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId,
        textId,
        target: firstBlockId,
        quote: 'The surveyors measured twice across the grey channel',
        start: 27,
        end: 79,
        note: markSentence,
      }),
    });
    assert.ok(ann2Res.ok, `failed to create second mark: ${ann2Res.status} ${ann2Res.text}`);
    const mark2Id = ann2Res.json()?.annotation?.id || ann2Res.json()?.id;
    assert.ok(mark2Id && mark2Id.startsWith('a-'), `expected second mark id, got ${mark2Id}`);

    fs.writeFileSync(path.join(morningDir, `${todayIso}.json`), JSON.stringify({
      day: todayIso,
      at: new Date().toISOString(),
      agent: 'claude',
      do: [{
        agent: 'claude',
        verb: 'morning.compose',
        target: { surface: 'morning' },
        params: {
          day: todayIso,
          lead: 'question',
          side: 'left',
          order: ['writing', 'reading'],
          question: {
            about: mark2Id,
            words: markSentence,
            text: markQuestion,
          },
        },
      }],
    }, null, 2), 'utf8');

    // Open #morning while the mark sentence is open -> question renders and travels
    await clearMorningAndHand();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-question[data-agent]');
    assert.ok((await page.locator('.page.morning .mn-question[data-agent]').textContent()).includes('MARK_Q_411'), 'open mark question should render on #morning');
    const pMarkOpen = await askMorning([mark2Id], { [mark2Id]: { quote: markSentence, question: markQuestion } });
    assert.ok(pMarkOpen.includes('MARK_Q_411'), 'open mark question should travel');

    // Update the mark note to wrap the sentence in %% ... %% (keeping hand.state as in real use)
    const patchMark = await api(`/api/annotations/${encodeURIComponent(mark2Id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: `%%${markSentence}%%` }),
    });
    assert.ok(patchMark.ok, `failed to update mark: ${patchMark.status} ${patchMark.text}`);

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning.is-set .mn-it');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.page.morning .mn-question[data-agent]').count(), 0, 'mark question should not render after its sentence is wrapped');
    const beforeMarkGone = seenPrompts.length;
    await page.keyboard.press('@');
    const inp5 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp5.waitFor({ state: 'visible' });
    await inp5.fill('What stands on the page now?');
    await inp5.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeMarkGone, 'stand-in agent did not receive prompt after mark edit', 12000);
    const pMarkLiveAfter = seenPrompts.at(-1);
    assert.ok(!pMarkLiveAfter.includes('MARK_Q_411') && !pMarkLiveAfter.includes('MARK_FACT_311'), 'live morning Ask must not send mark question after its sentence is wrapped');
    const pMarkDirectAfter = await askMorning([mark2Id], { [mark2Id]: { quote: markSentence, question: markQuestion } });
    assert.ok(!pMarkDirectAfter.includes('MARK_Q_411') && !pMarkDirectAfter.includes('MARK_FACT_311'), 'server must not send mark question after its sentence is wrapped');

    // Memory note: same check (open -> wrapped in %% ... %% and <!-- ... -->)
    const memSentence = 'MEM_FACT_512: The east weir was opened at noon.';
    const memQuestion = 'MEM_Q_612: Who opened the east weir at noon?';
    const memRes = await api('/api/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-20',
        title: 'Weir Log',
        body: `Ordinary log line.\n\n${memSentence}`,
      }),
    });
    assert.ok(memRes.ok, `failed to create memory entry: ${memRes.status} ${memRes.text}`);
    const memId = memRes.json()?.entry?.id || memRes.json()?.id;
    assert.ok(memId && /^(?:h-|m-)/.test(memId), `expected memory id, got ${memId}`);

    fs.writeFileSync(path.join(morningDir, `${todayIso}.json`), JSON.stringify({
      day: todayIso,
      at: new Date().toISOString(),
      agent: 'claude',
      do: [{
        agent: 'claude',
        verb: 'morning.compose',
        target: { surface: 'morning' },
        params: {
          day: todayIso,
          lead: 'question',
          side: 'left',
          order: ['writing', 'reading'],
          question: {
            about: memId,
            words: memSentence,
            text: memQuestion,
          },
        },
      }],
    }, null, 2), 'utf8');

    await clearMorningAndHand();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-question[data-agent]');
    assert.ok((await page.locator('.page.morning .mn-question[data-agent]').textContent()).includes('MEM_Q_612'), 'open memory question should render on #morning');
    const pMemOpen = await askMorning([memId], { [memId]: { quote: memSentence, question: memQuestion } });
    assert.ok(pMemOpen.includes('MEM_Q_612'), 'open memory question should travel');

    const memRaw = (await api(`/api/memory/${encodeURIComponent(memId)}`)).json()?.body || '';
    const putMem = await api(`/api/memory/${encodeURIComponent(memId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        was: memRaw,
        body: memRaw.replace(memSentence, `%%${memSentence}%%`),
      }),
    });
    assert.ok(putMem.ok, `failed to update memory entry: ${putMem.status} ${putMem.text}`);

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning.is-set .mn-it');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.page.morning .mn-question[data-agent]').count(), 0, 'memory question should not render after its sentence is wrapped');
    const beforeMemGone = seenPrompts.length;
    await page.keyboard.press('@');
    const inp6 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp6.waitFor({ state: 'visible' });
    await inp6.fill('Anything else on the page?');
    await inp6.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeMemGone, 'stand-in agent did not receive prompt after memory edit', 12000);
    const pMemLiveAfter = seenPrompts.at(-1);
    assert.ok(!pMemLiveAfter.includes('MEM_Q_612') && !pMemLiveAfter.includes('MEM_FACT_512'), 'live morning Ask must not send memory question after its sentence is wrapped');
    const pMemDirectAfter = await askMorning([memId], { [memId]: { quote: memSentence, question: memQuestion } });
    assert.ok(!pMemDirectAfter.includes('MEM_Q_612') && !pMemDirectAfter.includes('MEM_FACT_512'), 'server must not send memory question after its sentence is wrapped');

    const memAfterBody = (await api(`/api/memory/${encodeURIComponent(memId)}`)).json()?.body || '';
    const putMemHtml = await api(`/api/memory/${encodeURIComponent(memId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        was: memAfterBody,
        body: memAfterBody.replace(`%%${memSentence}%%`, `<!-- ${memSentence} -->`),
      }),
    });
    assert.ok(putMemHtml.ok, `failed to update memory entry with HTML comment: ${putMemHtml.status} ${putMemHtml.text}`);
    const pMemHtmlAfter = await askMorning([memId], { [memId]: { quote: memSentence, question: memQuestion } });
    assert.ok(!pMemHtmlAfter.includes('MEM_Q_612') && !pMemHtmlAfter.includes('MEM_FACT_512'), 'server must not send memory question after its sentence is in an HTML comment');

    // Long (>240-char) sentence on a morning page: tail past char 240 wrapped while #morning stays open (no reload)
    const longLead = 'After the harbour bell struck eleven, Clara walked all the way down the wet granite steps past the stacked lobster pots, the folded canvas sails, the rusted anchor chains, and the weathered tide boards until she reached the narrow stone culvert standing ';
    const longTail = 'LONG_SENTENCE_TAIL_914: by the northern sluice.';
    const longFullSentence = `${longLead}${longTail}`;
    assert.ok(longLead.length > 245 && longFullSentence.length > 290, `expected marker past 240 chars, lead=${longLead.length}, total=${longFullSentence.length}`);
    const longSentenceQ = 'LONG_SENTENCE_Q_915: Why did Clara walk down to the northern sluice?';
    await api(`/api/manuscripts/${encodeURIComponent(msOnePara.id)}/chapters/3`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Sluice', text: longFullSentence }),
    });
    const longSentRef = `${msOnePara.id}/03`;
    fs.writeFileSync(path.join(morningDir, `${todayIso}.json`), JSON.stringify({
      day: todayIso,
      at: new Date().toISOString(),
      agent: 'claude',
      do: [{
        agent: 'claude',
        verb: 'morning.compose',
        target: { surface: 'morning' },
        params: {
          day: todayIso,
          lead: 'question',
          side: 'left',
          order: ['writing', 'reading'],
          question: {
            about: longSentRef,
            words: longFullSentence,
            text: longSentenceQ,
          },
        },
      }],
    }, null, 2), 'utf8');
    await api('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.studio', value: longSentRef, seq: Date.now() * 1000 + 500000 }),
    });
    await clearMorningAndHand();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.morning .mn-question[data-agent]');
    assert.ok((await page.locator('.page.morning .mn-question[data-agent]').textContent()).includes('LONG_SENTENCE_Q_915'), 'open long-sentence question should render on #morning');

    // Ask once while open (confirm question travels)
    const beforeLongOpen = seenPrompts.length;
    await page.keyboard.press('@');
    const inp7 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp7.waitFor({ state: 'visible' });
    await inp7.fill('Tell me about this scene.');
    await inp7.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeLongOpen, 'stand-in agent did not receive open long-sentence prompt', 12000);
    assert.ok(seenPrompts.at(-1).includes('LONG_SENTENCE_Q_915'), 'open long-sentence question should travel');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Wrap the tail past char 240 via API WITHOUT reloading #morning, then ask again from the same open page
    const updLong = await api(`/api/manuscripts/${encodeURIComponent(msOnePara.id)}/chapters/3`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Sluice', text: `${longLead}%%${longTail}%%` }),
    });
    assert.ok(updLong.ok, `failed to update long-sentence chapter: ${updLong.status} ${updLong.text}`);
    const beforeLongWrapped = seenPrompts.length;
    await page.keyboard.press('@');
    const inp8 = page.locator('.dl-leaf textarea, .dlg textarea, .dl-dock textarea').first();
    await inp8.waitFor({ state: 'visible' });
    await inp8.fill('Ask again without reloading.');
    await inp8.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeLongWrapped, 'stand-in agent did not receive post-edit long-sentence prompt', 12000);
    const pLongAfter = seenPrompts.at(-1);
    assert.ok(!pLongAfter.includes('LONG_SENTENCE_Q_915') && !pLongAfter.includes('LONG_SENTENCE_TAIL_914'), 'same open #morning page must not send question or tail after tail past char 240 is wrapped');
  });

  // 5. Read-picker ArrowDown reaches folder expand arrows when no chapters or direct notes are open
  await runner.check('Ask read-picker ArrowDown from empty Find reaches folder arrows and preserves checkbox order', async () => {
    const res = await page.evaluate(async () => {
      const { makeChoices } = await import('/ui/team/read-picker.js');
      const host = document.createElement('div');
      document.body.append(host);
      const render = makeChoices(() => {}, () => {});

      // Case 1: no open chapters, readable note only inside subfolder
      host.replaceChildren(...render({
        chapters: [{ n: 1, title: 'One', open: false }],
        notes: [{ path: 'Top/Sub/Deep.md', title: 'Deep', open: true }],
        novel: { folders: [] },
        reads: { chapters: [], notes: [] },
      }, []));
      const find1 = host.querySelector('.thr-find');
      find1.focus();
      find1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const case1 = { tag: document.activeElement?.tagName, cls: document.activeElement?.className, ariaLabel: document.activeElement?.getAttribute('aria-label') };

      // Case 2: open chapter exists -> ArrowDown lands on chapter checkbox first
      host.replaceChildren(...render({
        chapters: [{ n: 1, title: 'One', open: true }],
        notes: [{ path: 'Top/Sub/Deep.md', title: 'Deep', open: true }],
        novel: { folders: [] },
        reads: { chapters: [], notes: [] },
      }, []));
      const find2 = host.querySelector('.thr-find');
      find2.focus();
      find2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const case2 = { role: document.activeElement?.getAttribute('role'), k: document.activeElement?.dataset?.k };

      host.remove();
      return { case1, case2 };
    });
    assert.ok(res.case1.cls?.includes('thr-open'), `expected .thr-open arrow focused, got ${JSON.stringify(res.case1)}`);
    assert.equal(res.case2.role, 'checkbox', `expected open chapter checkbox focused, got ${JSON.stringify(res.case2)}`);
    assert.equal(res.case2.k, 'chapter 1');
  });

  // 6. Studio multi-paragraph Word comment renders with pre-wrap so paragraphs stay separate
  await runner.check('Studio margin note keeps pre-wrap for multi-paragraph Word comments', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#studio/${encodeURIComponent(ms.id)}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.desk-host .note .nt');
    const noteStyle = await page.evaluate(() => {
      const nt = document.querySelector('.desk-host .note .nt');
      return { whiteSpace: nt ? getComputedStyle(nt).whiteSpace : '', text: nt?.textContent || '' };
    });
    assert.equal(noteStyle.whiteSpace, 'pre-wrap', `expected pre-wrap on Studio margin note, got ${JSON.stringify(noteStyle)}`);
    assert.equal(noteStyle.text, 'First para.\n\nSecond para.');
  });

  await runner.check('No page errors', () => assert.deepEqual(errors, []));
} finally {
  resetConversationRunner();
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
