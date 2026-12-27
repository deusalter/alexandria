import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { listNotes } from '../server/notes/store.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.stack ? err.stack : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

let activeToken = '';

async function apiJson(baseUrl, method, reqPath, body, headers = {}) {
  const init = {
    method,
    headers: { ...(activeToken ? { 'X-Alexandria-Token': activeToken } : {}), ...headers },
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

async function run() {
  const tmpArchive = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-api-'));
  let srv = null;

  try {
    srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
    activeToken = srv.token || '';
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. Empty archive endpoints
    await check('GET /api/notes/tree, list, tags, tasks, trash on empty archive', async () => {
      const tree = await apiJson(base, 'GET', '/api/notes/tree');
      assert.equal(tree.status, 200);
      assert.deepEqual(tree.json.trail, []);
      assert.deepEqual(tree.json.folders, []);
      assert.deepEqual(tree.json.files, []);
      assert.equal(tree.json.counts.notes, 0);

      const list = await apiJson(base, 'GET', '/api/notes/list');
      assert.equal(list.status, 200);
      assert.equal(list.json.total, 0);
      assert.deepEqual(list.json.notes, []);

      const missing = await apiJson(base, 'GET', '/api/notes/file?path=Missing.md');
      assert.equal(missing.status, 404);
    });

    // 2. Untitled note creation (`POST /api/notes/file` with only `{ folder }`)
    await check('POST /api/notes/file with only folder creates Untitled, Untitled 2 with empty title', async () => {
      const f = await apiJson(base, 'POST', '/api/notes/folder', { path: 'Inbox' });
      assert.equal(f.status, 201);

      const u1 = await apiJson(base, 'POST', '/api/notes/file', { folder: 'Inbox' });
      assert.equal(u1.status, 201);
      assert.equal(u1.json.note.path, 'Inbox/Untitled.md');
      assert.equal(u1.json.note.title, '');
      assert.ok(typeof u1.json.note.mtimeMs === 'number');

      const u2 = await apiJson(base, 'POST', '/api/notes/file', { folder: 'Inbox' });
      assert.equal(u2.status, 201);
      assert.equal(u2.json.note.path, 'Inbox/Untitled 2.md');
      assert.equal(u2.json.note.title, '');

      // Clean up untitled notes via trash
      const t1 = await apiJson(base, 'POST', '/api/notes/trash', { path: 'Inbox/Untitled.md' });
      assert.equal(t1.status, 200);
      assert.ok(t1.json.trashed?.id?.startsWith('tr-'));
      await apiJson(base, 'DELETE', '/api/notes/file?path=' + encodeURIComponent('Inbox/Untitled 2.md'));
    });

    // 3. Create nested notes, verify one-level tree + trail + opening + sentence backlinks + q= search
    await check('one-level tree, trail, opening, sentence backlinks, and title-first q= search work', async () => {
      const targetMd = [
        '---',
        'title: "Sea Charts"',
        'tags: [hydrography]',
        '---',
        '# Sea Charts',
        '',
        'First real sentence of prose after the front matter and heading, kept verbatim for opening preview.',
        '',
        '## Goals',
        '- [ ] Verify 1857 soundings',
        '',
      ].join('\n');

      const refMd = [
        '# Field Notebook',
        '',
        'Earlier sentence unrelated. In Leith we compared [[Work/Sea Charts|the old charts]] against the new plate. Later sentence.',
        '',
        '- Checked ![[Work/Sea Charts#Goals]] before winter.',
        '',
      ].join('\n');

      const c1 = await apiJson(base, 'POST', '/api/notes/file', { path: 'Work/Sea Charts.md', content: targetMd });
      assert.equal(c1.status, 201);
      assert.equal(c1.json.note.title, 'Sea Charts');
      assert.ok(c1.json.note.opening.startsWith('First real sentence of prose'));

      const c2 = await apiJson(base, 'POST', '/api/notes/file', { path: 'Work/Deep/Field Notebook.md', content: refMd });
      assert.equal(c2.status, 201);

      // One-level tree at root
      const rootTree = await apiJson(base, 'GET', '/api/notes/tree');
      assert.equal(rootTree.status, 200);
      assert.deepEqual(rootTree.json.trail, []);
      const workFolder = rootTree.json.folders.find((fl) => fl.path === 'Work');
      assert.ok(workFolder, 'Expected Work folder at root');
      assert.equal(workFolder.notes, 2, 'Expected recursive note count = 2');
      assert.equal(workFolder.folders, 1, 'Expected 1 direct subfolder (Deep)');
      assert.ok(workFolder.updated, 'Expected ISO updated timestamp');
      assert.equal(workFolder.allowAgents, true);

      // One-level tree inside Work/Deep
      const deepTree = await apiJson(base, 'GET', '/api/notes/tree?folder=' + encodeURIComponent('Work/Deep'));
      assert.equal(deepTree.status, 200);
      assert.deepEqual(deepTree.json.trail, [
        { path: 'Work', name: 'Work' },
        { path: 'Work/Deep', name: 'Deep' },
      ]);
      assert.equal(deepTree.json.files.length, 1);
      assert.equal(deepTree.json.files[0].path, 'Work/Deep/Field Notebook.md');

      // Sentence backlinks with exact start/end offsets
      const blRes = await apiJson(base, 'GET', '/api/notes/backlinks?path=' + encodeURIComponent('Work/Sea Charts.md'));
      assert.equal(blRes.status, 200);
      assert.equal(blRes.json.backlinks.length, 2);
      const proseBl = blRes.json.backlinks[0];
      assert.equal(proseBl.path, 'Work/Deep/Field Notebook.md');
      assert.equal(proseBl.title, 'Field Notebook');
      assert.equal(proseBl.folder, 'Work/Deep');
      assert.equal(proseBl.text, 'In Leith we compared [[Work/Sea Charts|the old charts]] against the new plate.');
      assert.equal(proseBl.text.slice(proseBl.start, proseBl.end), '[[Work/Sea Charts|the old charts]]');

      // Title-first then body-words live list search (`q=`)
      const qTitle = await apiJson(base, 'GET', '/api/notes/list?q=Sea');
      assert.equal(qTitle.status, 200);
      assert.equal(qTitle.json.notes[0].path, 'Work/Sea Charts.md', 'Title match must come first');

      const qBody = await apiJson(base, 'GET', '/api/notes/list?q=Leith');
      assert.equal(qBody.status, 200);
      assert.equal(qBody.json.total, 1);
      assert.equal(qBody.json.notes[0].path, 'Work/Deep/Field Notebook.md');
      assert.ok(qBody.json.notes[0].match && typeof qBody.json.notes[0].match.text === 'string');
      assert.ok(qBody.json.notes[0].match.end > qBody.json.notes[0].match.start);

      // Tags & tasks
      const tags = await apiJson(base, 'GET', '/api/notes/tags');
      assert.ok(tags.json.tags.some((t) => t.tag === 'hydrography'));
      const tasks = await apiJson(base, 'GET', '/api/notes/tasks?status=open');
      assert.equal(tasks.json.tasks.length, 1);
    });

    await check('a name is found with a slip or letters left out, names that have it as typed always first', async () => {
      for (const [p, content] of [['Near/Low water.md', 'The slip is bare.'], ['Near/Lamps on bridges.md', 'Lit at dusk.'], ['Near/Lobsters.md', 'In pots.'], ['Near/From the pier.md', 'A view.'], ['Near/Masonry.md', 'The form of an arch.']]) {
        assert.equal((await apiJson(base, 'POST', '/api/notes/file', { path: p, content })).status, 201);
      }
      const named = async (q) => (await apiJson(base, 'GET', `/api/notes/list?q=${encodeURIComponent(q)}`)).json.notes.map((n) => n.path.replace(/^Near\/|\.md$/g, ''));
      for (const q of ['lwo watr', 'lw watre']) assert.deepEqual((await named(q)).slice(0, 1), q === 'lw watre' ? [] : ['Low water'], q);
      for (const q of ['lmp brdg', 'lamsp', 'lam bri', 'bridges lamps']) assert.equal((await named(q))[0], 'Lamps on bridges', q);
      assert.deepEqual(await named('lob'), ['Lobsters', 'Lamps on bridges']);
      // The name with nothing left over comes first, however many longer ones are newer.
      for (let i = 1; i <= 22; i++) await apiJson(base, 'POST', '/api/notes/file', { path: `Near/Low water log ${i}.md`, content: 'Read at the post.' });
      assert.equal((await named('lwo watr'))[0], 'Low water');
      // A slip is not forgiven while something says what you typed.
      assert.deepEqual(await named('form'), ['Masonry']);
      assert.deepEqual(await named('zzqx'), []);
      assert.deepEqual(await named('"lwo watr"'), [], 'quoted words are taken as they are');
    });

    // 4. Issue #38 blocking regression: moving a note into an existing folder with `#` or `[`
    //    must keep path-style wiki-links working (bare stem when unique; skip without corrupting if colliding)
    await check('a note is found without its accents and vowel signs, and is quoted as it was written', async () => {
      const filler = 'Παλιὰ χαρτιὰ καὶ ὄνειρα. '.repeat(20);
      for (const [title, content] of [['Ἀρχή', filler + 'Ἐν ἀρχῇ ἦν ὁ λόγος, ' + filler], ['مكتبة', 'هٰذَا كِتَابٌ قَدِيمٌ']])
        await apiJson(base, 'POST', '/api/notes/file', { folder: 'Signs', title, content });
      const find = async (q) => (await apiJson(base, 'GET', `/api/notes/list?folder=Signs&q=${encodeURIComponent(q)}`)).json.notes;
      for (const [q, said] of [['λογος', 'λόγος'], ['"ην ο λογος"', 'ἦν ὁ λόγος'], ['ΛΟΓ', 'λόγ'], ['كتاب', 'كِتَابٌ'], ['"كتاب قديم"', 'كِتَابٌ قَدِيمٌ']]) {
        const [n] = await find(q);
        assert.ok(n && n.match, `Not found: ${q}`);
        assert.equal(n.match.text.slice(n.match.start, n.match.end), said, q);
        assert.ok(n.match.text.length < 260, 'only what stands around it');
      }
      assert.equal((await find('μυθος')).length, 0);
    });

    await check('a note whose letters are in pieces is found by the whole word, and a whole one by its pieces', async () => {
      const pieces = (s) => s.normalize('NFD');
      for (const [title, said] of [['Gulls', 'Старая чайка вернулась.'], ['Port', '夜が明けた。'], ['Tide', '한국의 바다.'], ['Road', '\u0938\u095c\u0915 बंद है।']]) {
        await apiJson(base, 'POST', '/api/notes/file', { folder: 'Pieces', title, content: pieces(said) });
        await apiJson(base, 'POST', '/api/notes/file', { folder: 'Pieces', title: title + ' whole', content: said });
      }
      const find = async (q) => (await apiJson(base, 'GET', `/api/notes/list?folder=Pieces&q=${encodeURIComponent(q)}`)).json.notes;
      for (const [word, title] of [['чайка', 'Gulls'], ['夜が', 'Port'], ['한국', 'Tide'], ['\u0938\u095c\u0915', 'Road']]) for (const typed of [word, pieces(word)]) {
        const got = await find(typed);
        assert.deepEqual(got.map((n) => n.title).sort(), [title, title + ' whole'], `${word}, typed in ${typed.length} signs`);
        for (const n of got) assert.equal(n.match.text.slice(n.match.start, n.match.end), n.title === title ? pieces(word) : word, 'as it was written');
      }
      assert.equal((await find('чаика')).length, 0, 'another letter is another word');
    });

    await check('notes that say it as typed come before the others, and are quoted where they say it', async () => {
      const filler = 'A lamp, and a bridge far from it: café, “signs” – and more of them. '.repeat(30);
      for (const [title, content] of [['One', `lamp ${filler}`.repeat(3)], ['Two', `${filler}The lamp on the bridge was out. ${filler}`], ['Three', `${filler.replaceAll('lamp', 'light')}Here is a lamp. ${'x '.repeat(80)} on and on. ${'x '.repeat(80)} the lamp, on that bridge.`]])
        await apiJson(base, 'POST', '/api/notes/file', { folder: 'Lamps', title, content });
      const find = async (q) => (await apiJson(base, 'GET', `/api/notes/list?folder=Lamps&q=${encodeURIComponent(q)}`)).json.notes;
      const quoted = (n) => n.match.text.slice(n.match.start, n.match.end);
      for (const q of ['lamp on the bridge', 'lamp on the br', '"lamp" "on" "the" bridge']) {
        const [n] = await find(q);
        assert.equal(n.title, 'Two', q);
        assert.match(quoted(n), /^lamp on the br/, q);
      }
      const three = (await find('lamp on bridge')).find((n) => n.title === 'Three');
      assert.match(three.match.text, /the lamp, on that bridge/, 'where most of the words are together');
      const accent = (await find('cafe')).find((n) => n.title === 'One');
      assert.equal(quoted(accent), 'café', 'as it was written');
      for (const n of await find('l b')) assert.ok(n.match.text.length < 260, 'only what stands around it');
      await apiJson(base, 'POST', '/api/notes/file', { folder: 'Lamps', title: 'Four', content: 'In one language.\n\nثم بيتان من الشعر هنا.' });
      await apiJson(base, 'POST', '/api/notes/file', { folder: 'Lamps', title: 'Five', content: '灯'.repeat(4500) + '\n' + '火'.repeat(4500) + ' and the harbour.' });
      await apiJson(base, 'POST', '/api/notes/file', { folder: 'Lamps', title: 'Six', content: 'the sea and '.repeat(400) + 'then the white whale. ' + 'the sea and '.repeat(400) });
      assert.match((await find('the whale'))[0].match.text, /the white whale/, 'a word that is everywhere does not hide the other');
      assert.equal(quoted((await find('harbour'))[0]), 'harbour', 'after two long runs without a space');
      assert.equal((await find('بيتان'))[0].match.text, 'ثم بيتان من الشعر هنا.', 'from its own paragraph, not from the one before');
    });

    await check('a word is found however its hyphen or apostrophe is written, and quoted as it stands', async () => {
      const put = (name, content) => apiJson(base, 'POST', '/api/notes/file', { folder: 'Hyphens', title: name, content });
      await put('Post', '# Post\n\nSend an e-mail to-day to Mr O\u2019Brannock.\n');
      await put('Wire', "# Wire\n\nAn email came today. I don't know why.\n");
      await put('Sweet', '# Sweet\n\nFrom day to day, ice cream.\n');
      const quoted = async (q, near = '') => {
        const { notes } = (await apiJson(base, 'GET', `/api/notes/list?folder=Hyphens&q=${encodeURIComponent(q)}${near}`)).json;
        return notes.map((n) => { assert.ok(!n.match?.text.includes('\ue000'), 'only what was written is shown'); return `${n.path.replace(/^Hyphens\/|\.md$/g, '')}: ${n.match ? n.match.text.slice(n.match.start, n.match.end) : ''}`; }).sort();
      };
      for (const q of ['email', 'e-mail', '"e-mail"']) assert.deepEqual(await quoted(q), ['Post: e-mail', 'Wire: email'], q);
      assert.deepEqual(await quoted('today'), ['Post: to-day', 'Wire: today']);
      assert.deepEqual(await quoted('obrannock'), ['Post: O\u2019Brannock']);
      assert.deepEqual(await quoted('dont'), ["Wire: don't"]);
      assert.deepEqual(await quoted('ice-cream'), ['Sweet: ice cream']);
      await put('Wish', "# Wish\n\nI'd well go.\n"); assert.deepEqual(await quoted('dwell'), []);
      assert.equal((await apiJson(base, 'GET', '/api/notes/search?folder=Hyphens&q=obrannock')).json.results.length, 1);
      for (const { snippet } of (await apiJson(base, 'GET', '/api/notes/search?folder=Hyphens&q=day')).json.results) assert.ok(!snippet.includes('\ue000'), snippet);
    });

    await check('a question finds the note that writes wifi as Wi-Fi, and a short note though a few very long ones have its words', async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-questions-')), notes = path.join(dir, 'memory', 'notes');
      await fsp.mkdir(notes, { recursive: true });
      const long = Array.from({ length: 3000 }, (_, i) => `The ${i % 2 ? 'gannet' : 'whimbrel'} was seen on day ${i}, a long way out over the water.`).join('\n\n');
      for (let i = 0; i < 5; i++) await fsp.writeFile(path.join(notes, `Log ${i}.md`), long);
      await fsp.writeFile(path.join(notes, 'Birds.md'), 'One gannet chased a whimbrel over the pier.\n');
      await fsp.writeFile(path.join(notes, 'Cottage.md'), 'The Wi-Fi password is on the back of the clock.\n');
      try {
        const asked = async (q) => (await listNotes(dir, { q, near: true })).notes;
        assert.equal((await asked('wifi password'))[0]?.title, 'Cottage');
        assert.ok((await asked('which gannets chase whimbrels')).some((n) => n.title === 'Birds'), 'the short one is not found');
        assert.deepEqual((await listNotes(dir, { q: 'wifi password' })).notes.map((n) => n.title), ['Cottage'], 'it is the same word, not only a guess');
        assert.deepEqual((await listNotes(dir, { q: 'gannets chase' })).notes, [], 'not asked as a question, it is guessed at');
      } finally { closeNoteIndex(dir); await fsp.rm(dir, { recursive: true, force: true }); }
    });
    await check('what a note says is quoted from the note, and its front matter only where the words stand nowhere else', async () => {
      const front = '---\ncreated: 2025-01-04\ntags: [january, water]\nsource: https://example.org/pond\n---\n';
      await apiJson(base, 'POST', '/api/notes/file', { folder: 'Fronted', title: 'Pond', content: front + 'The pond froze in January.\n' });
      await apiJson(base, 'POST', '/api/notes/file', { folder: 'Fronted', title: 'Étang', content: front + 'L’étang a gelé en January.\n' });
      for (const [q, title, text, said] of [
        ['january', 'Pond', 'The pond froze in January.', 'January'],
        ['froze', 'Pond', 'The pond froze in January.', 'froze'],
        ['gele', 'Étang', 'L’étang a gelé en January.', 'gelé'],
        ['example.org', 'Pond', 'source: https://example.org/pond', 'example.org'],
      ]) {
        const { notes } = (await apiJson(base, 'GET', `/api/notes/list?folder=Fronted&q=${encodeURIComponent(q)}`)).json;
        const { match } = notes.find((n) => n.title === title);
        assert.equal(match.text.trim(), text, q);
        assert.equal(match.text.slice(match.start, match.end), said, q);
        const { results } = (await apiJson(base, 'GET', `/api/notes/search?folder=Fronted&q=${encodeURIComponent(q)}`)).json;
        assert.equal(results.find((n) => n.title === title).snippet.trim(), text.replace(said, `[[${said}]]`), q);
      }
    });

    await check('in a long note the words are found as quickly as in a short one, also where two pieces of it meet', async () => {
      const filler = 'Παλιὰ χαρτιὰ καὶ ὄνειρα. ';
      const add = (title, content) => apiJson(base, 'POST', '/api/notes/file', { folder: 'Long', title, content });
      await add('Near', 'Ἐν ἀρχῇ ἦν ὁ λόγος. ' + filler.repeat(7000));
      await add('Deep', filler.repeat(5000) + 'Ἐν ἀρχῇ ἦν ὁ μῦθος. ' + filler.repeat(1000));
      // Each of these stands across another place, so one of them stands on a cut.
      for (let i = 0; i < 4; i++) await add(`Cut ${i}`, 'ἄλφα '.repeat(797 + i) + 'ὁ καλὸς κἀγαθὸς ' + filler.repeat(20));
      const find = async (q) => (await apiJson(base, 'GET', `/api/notes/list?folder=Long&q=${encodeURIComponent(q)}`)).json.notes;
      const said = (n) => n.match.text.slice(n.match.start, n.match.end);
      assert.deepEqual((await find('λογος')).map(said), ['λόγος']);
      assert.deepEqual((await find('μυθος')).map(said), ['μῦθος']);
      assert.deepEqual((await find('"ο καλος καγαθος"')).map(said), Array(4).fill('ὁ καλὸς κἀγαθὸς'));
    });

    await check('issue #38 fix: moving note into existing C#/ or Papers [2024]/ folder never writes broken wiki-links', async () => {
      const notesDir = path.join(tmpArchive, 'memory', 'notes');
      await fsp.mkdir(path.join(notesDir, 'C#'), { recursive: true });
      await fsp.mkdir(path.join(notesDir, 'Papers [2024]'), { recursive: true });

      await apiJson(base, 'POST', '/api/notes/file', { path: 'Work/Plan.md', content: '## Goals\np\n' });
      await apiJson(base, 'POST', '/api/notes/file', {
        path: 'ref-plan.md',
        content: 'See [[Work/Plan|the plan]] and ![[Work/Plan#Goals]].\n',
      });

      const mv1 = await apiJson(base, 'POST', '/api/notes/move', { from: 'Work/Plan.md', to: 'C#/Plan.md' });
      assert.equal(mv1.status, 200);

      const ref1 = await apiJson(base, 'GET', '/api/notes/file?path=ref-plan.md');
      assert.equal(ref1.json.note.content, 'See [[Plan|the plan]] and ![[Plan#Goals]].\n');
      assert.equal(ref1.json.note.outgoingLinks.length, 2);
      assert.ok(ref1.json.note.outgoingLinks.every((l) => l.resolvedPath === 'C#/Plan.md' && l.status === 'resolved'));

      // Moving it back still tracks and updates cleanly
      const mvBack = await apiJson(base, 'POST', '/api/notes/move', { from: 'C#/Plan.md', to: 'Work/Plan.md' });
      assert.equal(mvBack.status, 200);
      const refBack = await apiJson(base, 'GET', '/api/notes/file?path=ref-plan.md');
      assert.ok(refBack.json.note.outgoingLinks.every((l) => l.resolvedPath === 'Work/Plan.md' && l.status === 'resolved'));

      // Collision case: another `Other/Plan.md` exists, so bare `[[Plan]]` is ambiguous and `[[Papers [2024]/Plan]]` is invalid
      await apiJson(base, 'POST', '/api/notes/file', { path: 'Other/Plan.md', content: 'other\n' });
      await apiJson(base, 'PUT', '/api/notes/file', {
        path: 'ref-plan.md',
        content: 'See [[Work/Plan|the plan]].\n',
      });
      const mvCol = await apiJson(base, 'POST', '/api/notes/move', { from: 'Work/Plan.md', to: 'Papers [2024]/Plan.md' });
      assert.equal(mvCol.status, 200);
      assert.ok(mvCol.json.skippedFiles?.some((s) => s.path === 'ref-plan.md' && s.reason === 'unrepresentable-wikilink-target'));
      const refCol = await apiJson(base, 'GET', '/api/notes/file?path=ref-plan.md');
      assert.equal(refCol.json.note.content, 'See [[Work/Plan|the plan]].\n', 'Must not write broken [[Papers [2024]/Plan]]');
    });

    // 5. Attachments, SVG sandboxing, trash & restore, privacy, and HTTP error codes
    await check('attachments (nosniff + sandboxed SVG), privacy, trash restore, and error handling', async () => {
      const svgBody = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      const up = await fetch(`${base}/api/notes/attachment?path=${encodeURIComponent('Media/chart.svg')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/svg+xml', 'X-Alexandria-Token': activeToken },
        body: svgBody,
      });
      assert.equal(up.status, 201);

      const raw = await fetch(`${base}/api/notes/raw?path=${encodeURIComponent('Media/chart.svg')}`, {
        headers: { 'X-Alexandria-Token': activeToken },
      });
      assert.equal(raw.status, 200);
      assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
      assert.match(raw.headers.get('content-security-policy') || '', /sandbox/i);

      // Privacy toggle via PUT /api/notes/privacy
      const priv = await apiJson(base, 'PUT', '/api/notes/privacy', { folder: 'Work', allowAgents: false });
      assert.equal(priv.status, 200);
      const noteCheck = await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent('Work/Sea Charts.md'));
      assert.equal(noteCheck.json.note.allowAgents, false);

      // Trash and restore round-trip
      const tr = await apiJson(base, 'POST', '/api/notes/trash', { path: 'Work/Sea Charts.md' });
      assert.equal(tr.status, 200);
      const trId = tr.json.trashed.id;
      const gone = await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent('Work/Sea Charts.md'));
      assert.equal(gone.status, 404);

      const rest = await apiJson(base, 'POST', '/api/notes/trash/restore', { id: trId });
      assert.equal(rest.status, 200);
      const back = await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent('Work/Sea Charts.md'));
      assert.equal(back.status, 200);

      // Another note has the name by now: the old one comes back beside it, as private as it was, and nothing is lost.
      const notesDir = path.join(tmpArchive, 'memory', 'notes');
      const has = (rel) => fs.readFileSync(path.join(notesDir, ...rel.split('/')), 'utf8');
      const open = async (rel) => (await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent(rel))).json.note.allowAgents;
      const write = async (rel, content) => assert.equal((await apiJson(base, 'POST', '/api/notes/file', { path: rel, content })).status, 201);
      const drop = async (rel) => (await apiJson(base, 'POST', '/api/notes/trash', { path: rel })).json.trashed.id;
      const putBack = (id) => apiJson(base, 'POST', '/api/notes/trash/restore', { id });
      await write('Plans/Ideas.md', 'The first ideas.\n');
      await apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:Plans/Ideas.md', excluded: true });
      const first = await drop('Plans/Ideas.md');
      await write('Plans/Ideas.md', 'Other ideas.\n');
      const beside = await putBack(first);
      assert.deepEqual([beside.status, beside.json.restored?.path], [200, 'Plans/Ideas 2.md']);
      assert.deepEqual([has('Plans/Ideas.md'), has('Plans/Ideas 2.md')], ['Other ideas.\n', 'The first ideas.\n']);
      assert.equal(await open('Plans/Ideas 2.md'), false, 'a private note came back open to agents');
      // The same words twice are not wanted.
      const second = await drop('Plans/Ideas 2.md');
      await write('Plans/Ideas 2.md', 'The first ideas.\n');
      const same = await putBack(second);
      assert.equal(same.status, 409);
      assert.match(same.json.error, /“Ideas 2” is there already, word for word\./);
      // A folder, with what is private in it.
      await write('Barn 1.0/Shut/Key.md', 'Under the stone.\n');
      await write('Barn 1.0/Tools.md', 'Spade.\n');
      await apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note-folder:Barn 1.0/Shut', excluded: true });
      const barn = await drop('Barn 1.0');
      await write('Barn 1.0/New.md', 'Rake.\n');
      assert.equal((await putBack(barn)).json.restored?.path, 'Barn 1.0 2');
      assert.equal(has('Barn 1.0 2/Shut/Key.md'), 'Under the stone.\n');
      assert.deepEqual([await open('Barn 1.0 2/Tools.md'), await open('Barn 1.0 2/Shut/Key.md')], [true, false]);
      // A permission left by something that had the new name before is not for what comes back under it.
      const access = async (folder, allowAgents) => assert.equal((await apiJson(base, 'PUT', '/api/notes/privacy', { folder, allowAgents })).status, 200);
      const allowed = async () => (await apiJson(base, 'GET', '/api/notes/privacy')).json.allow || [];
      await write('Shed 2/Shut/Old.md', 'Anybody may read this.\n');
      await access('Shed 2', false);
      await access('Shed 2/Shut', true);
      await drop('Shed 2');
      await write('Shed/Shut/Secret.md', 'Nobody else.\n');
      await access('Shed', false);
      const shed = await drop('Shed');
      await write('Shed/Other.md', 'Another shed.\n');
      assert.equal((await putBack(shed)).json.restored?.path, 'Shed 2');
      assert.equal(await open('Shed 2/Shut/Secret.md'), false, 'an old permission opened a private note that came back');
      assert.ok(!JSON.stringify(await allowed()).includes('Shed 2'), JSON.stringify(await allowed()));
      // Nor is what you allow to the one that has its name now.
      await write('Loft/Diary.md', 'Mine.\n');
      await write('Loft/Box/Letters.md', 'Mine too.\n');
      await apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:Loft/Diary.md', excluded: true });
      await access('Loft/Box', false);
      const diary = await drop('Loft/Diary.md');
      await write('Loft/Diary.md', 'For everybody.\n');
      await apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:Loft/Diary.md', excluded: false });
      assert.equal(await open('Loft/Diary.md'), true);
      assert.equal((await putBack(diary)).json.restored?.path, 'Loft/Diary 2.md');
      assert.deepEqual([await open('Loft/Diary.md'), await open('Loft/Diary 2.md')], [true, false], 'the old diary is as open as the new one');
      const loft = await drop('Loft');
      await write('Loft/Box/New.md', 'A new box.\n');
      await access('Loft/Box', true);
      assert.equal((await putBack(loft)).json.restored?.path, 'Loft 2');
      assert.deepEqual([await open('Loft/Box/New.md'), await open('Loft 2/Box/Letters.md'), await open('Loft 2/Diary 2.md'), await open('Loft 2/Diary.md')], [true, false, false, true]);
      // The same when its own name is free again by then.
      const comes = async (id, to) => assert.equal((await putBack(id)).json.restored?.path, to), only = (rel, excluded) => apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:' + rel, excluded });
      await write('Mill/Diary.md', 'Mine.\n');
      await only('Mill/Diary.md', true);
      const mine = await drop('Mill/Diary.md');
      await write('Mill/Diary.md', 'For everybody.\n');
      await only('Mill/Diary.md', false);
      await drop('Mill/Diary.md');
      await comes(mine, 'Mill/Diary.md');
      assert.equal(await open('Mill/Diary.md'), false, 'what was allowed to another of its name opened it');
      await write('Keep/Shut/Secret.md', 'Nobody else.\n');
      await write('Keep/Shown.md', 'Anybody.\n');
      await access('Keep', false);
      await apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:Keep/Shown.md', allow: true });
      assert.equal(await open('Keep/Shown.md'), true);
      const keep = await drop('Keep');
      await write('Keep/Shut/Public.md', 'Anybody.\n');
      await access('Keep/Shut', true);
      await drop('Keep');
      await comes(keep, 'Keep');
      assert.deepEqual([await open('Keep/Shut/Secret.md'), await open('Keep/Shown.md')], [false, true], 'a folder does not come back as it was');
      // And when the folder it was in has been opened, or it is put elsewhere.
      const secret = await drop('Keep/Shut/Secret.md');
      await access('Keep', true);
      await comes(secret, 'Keep/Shut/Secret.md');
      assert.equal(await open('Keep/Shut/Secret.md'), false, 'its folder was opened while it was away');
      const again = await drop('Keep/Shut/Secret.md');
      assert.equal((await apiJson(base, 'POST', '/api/notes/trash/restore', { id: again, targetPath: 'Mill/Secret.md' })).json.restored?.path, 'Mill/Secret.md');
      assert.equal(await open('Mill/Secret.md'), false, 'put elsewhere, it is open');
      // Agents could read it, and then its folder became private: what is allowed to the next of its name is for that one alone.
      await write('Yard/Plan.md', 'Mine.\n');
      await write('Yard/Shown.md', 'Anybody.\n');
      const plan = await drop('Yard/Plan.md'), allow = (rel) => apiJson(base, 'POST', '/api/privacy/exclusions', { ref: 'note:' + rel, allow: true });
      await access('Yard', false);
      await write('Yard/Plan.md', 'Another.\n');
      await allow('Yard/Plan.md');
      await allow('Yard/Shown.md');
      const shown = await drop('Yard/Shown.md');
      await drop('Yard/Plan.md');
      await comes(plan, 'Yard/Plan.md');
      await comes(shown, 'Yard/Shown.md');
      assert.deepEqual([await open('Yard/Plan.md'), await open('Yard/Shown.md')], [false, true], 'a rule went to another note of the same name');
      // Private by its own rule and by its folder's: opening the folder opens neither of the two.
      await write('Nook/Diary.md', 'Mine.\n');
      await only('Nook/Diary.md', true);
      await access('Nook', false);
      const nook = await drop('Nook/Diary.md');
      await write('Nook/Diary.md', 'Another.\n');
      await comes(nook, 'Nook/Diary 2.md');
      await access('Nook', true);
      assert.deepEqual([await open('Nook/Diary.md'), await open('Nook/Diary 2.md')], [false, false]);

      // Traversal & wrong HTTP method
      const trav = await apiJson(base, 'GET', '/api/notes/file?path=..%2F..%2Fstate.json');
      assert.equal(trav.status, 400);
      const m405 = await apiJson(base, 'DELETE', '/api/notes/tree');
      assert.equal(m405.status, 405);
    });

    // 6. Server restart persistence + regression for background sync racing with createNote
    await check('server restart serves warm notes tree and concurrent create during startup sync never vanishes', async () => {
      // Seed 300 notes across 10 folders so background sync has a measurable walk window
      const notesDir = path.join(tmpArchive, 'memory', 'notes');
      for (let f = 0; f < 10; f++) {
        const fd = path.join(notesDir, `Batch${f}`);
        await fsp.mkdir(fd, { recursive: true });
        await Promise.all(
          Array.from({ length: 30 }, (_, j) =>
            fsp.writeFile(path.join(fd, `n-${j}.md`), `# Note ${f}-${j}\n\nBody text.\n`, 'utf8')
          )
        );
      }
      // Build warm index on disk
      const warmSync = await apiJson(base, 'GET', '/api/notes/tree?sync=1');
      assert.equal(warmSync.status, 200);

      await srv.close();
      closeNoteIndex(tmpArchive);
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      activeToken = srv.token || '';
      const newBase = `http://127.0.0.1:${srv.port}`;

      // First GET triggers background sync; immediately create notes concurrently during the walk
      const [tree, cA, cB] = await Promise.all([
        apiJson(newBase, 'GET', '/api/notes/tree'),
        apiJson(newBase, 'POST', '/api/notes/file', { folder: 'Batch1' }),
        apiJson(newBase, 'POST', '/api/notes/file', { folder: 'Batch2', title: 'Fresh Note', content: 'Brand new note.\n' }),
      ]);
      assert.equal(tree.status, 200);
      assert.equal(cA.status, 201);
      assert.equal(cB.status, 201);

      // Give background sync plenty of time to finish, then confirm both new notes stay indexed
      await new Promise((r) => setTimeout(r, 400));
      const b1Tree = await apiJson(newBase, 'GET', '/api/notes/tree?folder=Batch1');
      assert.ok(b1Tree.json.files.some((f) => f.path === 'Batch1/Untitled.md'), 'New Untitled.md must not vanish after startup bgSync');
      const b2List = await apiJson(newBase, 'GET', '/api/notes/list?folder=Batch2&q=Fresh');
      assert.ok(b2List.json.notes.some((n) => n.path === 'Batch2/Fresh Note.md'), 'New Fresh Note.md must remain searchable after startup bgSync');

      const priv = await apiJson(newBase, 'GET', '/api/notes/privacy');
      assert.ok(priv.json.folders.some((f) => f.folder === 'Work' && f.allowAgents === false));
    });

    // 7. Regression: SQL LIKE wildcards (`_` and `%`) in folder names, bulk privacy validation, non-string title
    await check('regression: _ and % folder names do not match wildcard folders; invalid privacy and non-string title return 400', async () => {
      const curBase = `http://127.0.0.1:${srv.port}`;
      await apiJson(curBase, 'POST', '/api/notes/file', { path: 'a_b/own.md', content: 'one\n' });
      await apiJson(curBase, 'POST', '/api/notes/file', { path: 'a_b/sub/own2.md', content: 'two\n' });
      await apiJson(curBase, 'POST', '/api/notes/file', { path: 'axb/sub/other.md', content: 'three\n' });

      const listAb = await apiJson(curBase, 'GET', '/api/notes/list?folder=a_b');
      assert.equal(listAb.status, 200);
      assert.equal(listAb.json.total, 2, `Expected 2 notes in a_b (not axb), got ${listAb.json.total}`);

      const treeAb = await apiJson(curBase, 'GET', '/api/notes/tree?folder=a_b');
      assert.equal(treeAb.status, 200);
      assert.equal(treeAb.json.counts.notes, 2, `Expected 2 notes in tree(a_b), got ${treeAb.json.counts.notes}`);

      // Bulk privacy rejects string "false" and null entries
      const badPriv1 = await apiJson(curBase, 'PUT', '/api/notes/privacy', {
        folders: [{ folder: 'Work', allowAgents: 'false' }],
      });
      assert.equal(badPriv1.status, 400);
      const badPriv2 = await apiJson(curBase, 'PUT', '/api/notes/privacy', {
        folders: [null],
      });
      assert.equal(badPriv2.status, 400);

      // Non-string title rejected with 400 instead of silently making Untitled.md
      const badTitle = await apiJson(curBase, 'POST', '/api/notes/file', { title: 5 });
      assert.equal(badTitle.status, 400);
    });

    // 8. External edits to memory/notes/ (including subfolders and right after an in-app save)
    // are picked up automatically without ?sync=1 or restart
    await check('external edits to memory/notes/ are picked up automatically by the live watcher', async () => {
      const curBase = `http://127.0.0.1:${srv.port}`;
      const extPath = path.join(tmpArchive, 'memory', 'notes', 'ExternalDrop.md');
      await fsp.writeFile(extPath, '# External Drop\n\nAdded outside Alexandria with rarewordxyz.\n', 'utf8');

      const waitForQuery = async (q, expectedPath) => {
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
          const res = await apiJson(curBase, 'GET', `/api/notes/list?q=${encodeURIComponent(q)}`);
          if (res.status === 200 && res.json.notes.some((n) => n.path === expectedPath)) {
            return true;
          }
          await new Promise((r) => setTimeout(r, 60));
        }
        return false;
      };

      assert.ok(
        await waitForQuery('rarewordxyz', 'ExternalDrop.md'),
        'Externally created note must appear in /api/notes/list without ?sync=1'
      );

      // Immediate external edit to the SAME file right after an in-app save must NOT be swallowed as self-echo
      const saved = await apiJson(curBase, 'PUT', '/api/notes/file', {
        path: 'ExternalDrop.md',
        content: '# External Drop\n\nIn-app save firstword111.\n',
      });
      assert.equal(saved.status, 200);
      await fsp.writeFile(
        extPath,
        '# External Drop\n\nImmediate external follow-up secondword222 added right away.\n',
        'utf8'
      );
      assert.ok(
        await waitForQuery('secondword222', 'ExternalDrop.md'),
        'Immediate external edit right after an in-app save must be picked up by watcher'
      );

      // External file inside a nested subfolder must also be detected
      const subDir = path.join(tmpArchive, 'memory', 'notes', 'WatchSub');
      await fsp.mkdir(subDir, { recursive: true });
      await fsp.writeFile(
        path.join(subDir, 'NestedDrop.md'),
        '# Nested Drop\n\nDeep subfolder token nestedtok999.\n',
        'utf8'
      );
      assert.ok(
        await waitForQuery('nestedtok999', 'WatchSub/NestedDrop.md'),
        'External note inside subfolder must appear automatically'
      );
    });

    await check('another editor writing right after a save is never taken for that save, nor overwritten by the next', async () => {
      const file = path.join(tmpArchive, 'memory', 'notes', 'Race.md'), read = () => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
      const base = `http://127.0.0.1:${srv.port}`;
      let { note } = (await apiJson(base, 'POST', '/api/notes/file', { folder: '', title: 'Race', content: 'Start.\n' })).json, crossed = 0;
      for (let i = 0; i < 12; i++) {
        const mine = `---\ntags: [mine]\n---\nMine ${i}, [[Pond ${i}]].\n`, theirs = `Theirs ${i}, and [[Shore]], and more words than those.\n`;
        const saving = apiJson(base, 'PUT', '/api/notes/file', { path: 'Race.md', content: mine, expectedRev: note.rev });
        let answered = false; saving.then(() => { answered = true; });
        while (read() !== mine && !answered) await new Promise((r) => setImmediate(r));
        crossed += answered ? 0 : 1;
        fs.writeFileSync(file, theirs);
        const saved = (await saving).json.note;
        assert.equal(saved.content, mine, 'The answer is about what was sent');
        assert.deepEqual([saved.outgoingLinks.map((l) => l.target), saved.tags, saved.size, saved.opening.includes('Theirs')], [[`Pond ${i}`], ['mine'], Buffer.byteLength(mine), false], 'and so are its links, its tags and its size');
        const next = await apiJson(base, 'PUT', '/api/notes/file', { path: 'Race.md', content: 'Mine again.\n', expectedRev: saved.rev });
        assert.equal(next.status, 409, 'The other text is a conflict');
        assert.equal(read(), theirs, 'The other text stands');
        note = (await apiJson(base, 'GET', '/api/notes/file?path=Race.md')).json.note;
      }
      assert.ok(crossed, 'The other wrote while a save was being answered');
    });

    await check('another editor writing while a save is being written out is never overwritten by it', async () => {
      const file = path.join(tmpArchive, 'memory', 'notes', 'Race.md'), read = () => fs.readFileSync(file, 'utf8'), base = `http://127.0.0.1:${srv.port}`;
      const { note } = (await apiJson(base, 'GET', '/api/notes/file?path=Race.md')).json;
      // The other editor's save lands when ours stands ready beside the note and has not taken its place.
      const during = async (act, body) => {
        let done = false;
        setAtomicFsHooks({ sync: async (fh) => { await fh.sync(); if (!done) { done = true; act(); } } });
        try { return await apiJson(base, 'PUT', '/api/notes/file', { path: 'Race.md', content: 'Mine.\n', ...body }); } finally { resetAtomicFsHooks(); assert.ok(done, 'The other came in between'); }
      };
      for (const known of [{ expectedRev: note.rev }, { expectedMtimeMs: note.mtimeMs }]) {
        fs.writeFileSync(file, note.content); fs.utimesSync(file, new Date(note.mtimeMs), new Date(note.mtimeMs));
        const saved = await during(() => fs.writeFileSync(file, 'Theirs.\n'), known);
        assert.equal(saved.status, 409, 'The other text is a conflict'); assert.equal(read(), 'Theirs.\n', 'The other text stands');
        assert.equal(saved.json.currentContent, 'Theirs.\n', 'and the answer says what it is');
      }
      const gone = await during(() => fs.unlinkSync(file), { expectedRev: (await apiJson(base, 'GET', '/api/notes/file?path=Race.md')).json.note.rev });
      assert.equal(gone.status, 404, 'A note taken away is not brought back'); assert.equal(fs.existsSync(file), false);
      assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp')), [], 'Nothing is left beside it');
    });

    await check('a new note that another program names a moment later is told from the ones that began with the same name', async () => {
      const base = `http://127.0.0.1:${srv.port}`, at = (n) => path.join(tmpArchive, 'memory', 'notes', 'Begun', n), old = '/api/notes/file?path=' + encodeURIComponent('Begun/Untitled.md');
      const begin = async (content) => assert.equal((await apiJson(base, 'POST', '/api/notes/file', { folder: 'Begun', content })).json.note.path, 'Begun/Untitled.md');
      await begin('Gulls.'); await apiJson(base, 'POST', '/api/notes/move', { from: 'Begun/Untitled.md', to: 'Begun/Gulls.md' });
      for (const n of ['Terns', 'Skuas']) {
        await begin(`${n} went south.`); await fsp.rename(at('Untitled.md'), at(`${n}.md`));
        assert.equal((await apiJson(base, 'GET', old)).json.now, `Begun/${n}.md`);
      }
    });

    await check('guarded DELETE checks revision and emptiness inside the write queue so a concurrent save is never trashed', async () => {
      const base = `http://127.0.0.1:${srv.port}`;
      const made = await apiJson(base, 'POST', '/api/notes/file', { folder: 'Guarded', content: '' });
      assert.equal(made.status, 201);
      const { path: relPath, rev: emptyRev } = made.json.note;
      const diskPath = path.join(tmpArchive, 'memory', 'notes', relPath);

      // Pause PUT inside the archive write queue while a guarded DELETE arrives concurrently.
      let releasePut, putInQueue;
      const putReady = new Promise((r) => { putInQueue = r; });
      const putWait = new Promise((r) => { releasePut = r; });
      let hooked = false;
      setAtomicFsHooks({
        sync: async (fh) => {
          await fh.sync();
          if (!hooked) {
            hooked = true;
            putInQueue();
            await putWait;
          }
        },
      });
      let putRes, delRes;
      try {
        const putP = apiJson(base, 'PUT', '/api/notes/file', { path: relPath, content: 'Keep me\n', expectedRev: emptyRev });
        await putReady;
        const delP = apiJson(base, 'DELETE', `/api/notes/file?path=${encodeURIComponent(relPath)}&expectedRev=${encodeURIComponent(emptyRev)}`);
        await new Promise((r) => setTimeout(r, 40));
        releasePut();
        [putRes, delRes] = await Promise.all([putP, delP]);
      } finally {
        resetAtomicFsHooks();
      }
      assert.equal(hooked, true, 'PUT entered the write queue');
      assert.equal(putRes.status, 200, 'PUT succeeded');
      assert.equal(delRes.status, 409, 'queued guarded DELETE rejected after concurrent save');
      assert.equal(fs.existsSync(diskPath), true, 'saved file remains on disk');
      assert.equal(fs.readFileSync(diskPath, 'utf8'), 'Keep me\n', 'saved words remain intact');

      // Guarded DELETE also rejects a non-empty file even with a matching rev, and accepts an unchanged empty one.
      const nonEmptyDel = await apiJson(base, 'DELETE', `/api/notes/file?path=${encodeURIComponent(relPath)}&expectedRev=${encodeURIComponent(putRes.json.note.rev)}`);
      assert.equal(nonEmptyDel.status, 409, 'guarded DELETE refuses non-empty note');
      const cleared = await apiJson(base, 'PUT', '/api/notes/file', { path: relPath, content: '', expectedRev: putRes.json.note.rev });
      assert.equal(cleared.status, 200);
      const emptyDel = await apiJson(base, 'DELETE', `/api/notes/file?path=${encodeURIComponent(relPath)}&expectedRev=${encodeURIComponent(cleared.json.note.rev)}`);
      assert.equal(emptyDel.status, 200, 'guarded DELETE trashes unchanged empty note');
      assert.equal(fs.existsSync(diskPath), false, 'empty note moved to trash');
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    closeNoteIndex(tmpArchive);
    await fsp.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
