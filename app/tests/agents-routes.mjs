import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter, createMemoryEntry } from '../server/writes.mjs';
import { proposeNote } from '../server/memory/index.mjs';
import { setConversationRunner, resetConversationRunner } from '../server/agents.mjs';
import { startServer } from '../server/index.mjs';
import { enrichMemoryEvidenceTitles } from '../server/agents/read-me.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

function parseSseEvents(rawText) {
  const events = [];
  const blocks = String(rawText || '').split(/\r?\n\r?\n/);
  for (const blk of blocks) {
    if (!blk.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of blk.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      try {
        events.push({ event, data: JSON.parse(dataLines.join('\n')) });
      } catch {
        events.push({ event, data: dataLines.join('\n') });
      }
    }
  }
  return events;
}

async function seedArchive(archiveDir) {
  await ensureArchiveLayout(archiveDir);
  await fs.mkdir(path.join(archiveDir, 'books', 'w-sea-log', 'text'), { recursive: true });
  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-sea-log', 'meta.json'),
    JSON.stringify({ id: 'w-sea-log', title: 'Sea Log', author: 'A. Mariner', year: 1851, anchorTexts: ['t-sea-log-1'] }),
    'utf8'
  );
  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-sea-log', 'text', '001.json'),
    JSON.stringify({
      id: 't-sea-log-1',
      title: 'Chapter 1',
      blocks: [
        { id: 't-sea-log-1:1', n: 1, text: 'The harbor mist rose at dawn over quiet water.' },
        { id: 't-sea-log-1:2', n: 2, text: 'Soundings along the outer reef held steady.' },
      ],
    }),
    'utf8'
  );

  await fs.mkdir(path.join(archiveDir, 'books', 'w-private', 'text'), { recursive: true });
  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-private', 'meta.json'),
    JSON.stringify({ id: 'w-private', title: 'Private Book', author: 'Self', anchorTexts: ['t-private-1'] }),
    'utf8'
  );
  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-private', 'text', '001.json'),
    JSON.stringify({
      id: 't-private-1',
      title: 'Private Chapter',
      blocks: [{ id: 't-private-1:1', n: 1, text: 'SECRET-ROUTE-CANARY-8822' }],
    }),
    'utf8'
  );

  await createAnnotation(archiveDir, {
    workId: 'w-sea-log',
    textId: 't-sea-log-1',
    block: '1',
    quote: 'harbor mist rose at dawn',
    kind: 'note',
    note: 'I return to dawn water scenes whenever drafting an opening.',
  });
  // The checks name it by the id that notes had before.
  const notes = path.join(archiveDir, 'notes', 'w-sea-log.jsonl');
  await fs.writeFile(notes, (await fs.readFile(notes, 'utf8')).replace(/"id":"a-001-[0-9a-f]+"/, '"id":"a-001"'));
  await createManuscript(archiveDir, { title: 'Harbor Essay', kind: 'essay' });
  await saveManuscriptChapter(archiveDir, 'ms-harbor-essay', 1, {
    title: 'Opening',
    text: 'Every voyage starts with quiet soundings in the dark.',
  });
  await createMemoryEntry(archiveDir, {
    title: 'Morning notes',
    body: 'I think clearest in short comparative notes before writing long chapters.',
  });
}

async function main() {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-'));
  const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-empty-'));
  let server = null;
  let emptyServer = null;

  try {
    await seedArchive(archiveDir);
    await ensureArchiveLayout(emptyDir);

    server = await startServer({ archiveDir, port: 0, quiet: true });
    emptyServer = await startServer({ archiveDir: emptyDir, port: 0, quiet: true });
    const base = `http://127.0.0.1:${server.port}`;
    const emptyBase = `http://127.0.0.1:${emptyServer.port}`;
    const rawFetch = globalThis.fetch;
    const fetch = (url, init = {}) => {
      const token = String(url).startsWith(emptyBase) ? emptyServer.token : server.token;
      const headers = new Headers(init.headers || {});
      if (token && !headers.has('X-Alexandria-Token')) headers.set('X-Alexandria-Token', token);
      return rawFetch(url, { ...init, headers });
    };

    await check('Routes: empty archive returns empty lists cleanly and read-me emits none', async () => {
      const [cRes, aRes, mRes, pRes, oRes, propRes] = await Promise.all([
        fetch(`${emptyBase}/api/conversations`),
        fetch(`${emptyBase}/api/arrangements`),
        fetch(`${emptyBase}/api/agent-memory`),
        fetch(`${emptyBase}/api/privacy/exclusions`),
        fetch(`${emptyBase}/api/privacy/outbound`),
        fetch(`${emptyBase}/api/proposals`),
      ]);
      assert.equal(cRes.status, 200);
      assert.deepEqual((await cRes.json()).conversations, []);
      assert.equal(aRes.status, 200);
      assert.deepEqual((await aRes.json()).kept, []);
      assert.equal(mRes.status, 200);
      assert.deepEqual((await mRes.json()).items, []);
      assert.equal(pRes.status, 200);
      assert.deepEqual((await pRes.json()).items, []);
      assert.equal(oRes.status, 200);
      assert.deepEqual((await oRes.json()).records, []);
      assert.equal(propRes.status, 200);
      assert.deepEqual((await propRes.json()).proposals, []);

      const readResp = await fetch(`${emptyBase}/api/agent-memory/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'claude' }),
      });
      assert.equal(readResp.status, 200);
      const events = parseSseEvents(await readResp.text());
      assert.ok(events.some((e) => e.event === 'none' && typeof e.data.reason === 'string'));
    });

    await check('Routes: what an agent quotes is called yours only where you wrote it yourself', async () => {
      const dir = path.join(emptyDir, 'whose-words');
      await ensureArchiveLayout(dir);
      const write = async (rel, text) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), typeof text === 'string' ? text : JSON.stringify(text)); };
      await write('manuscripts/ms-a/manuscript.json', { id: 'ms-a', title: 'Draft', chapters: [{ n: 1, file: '01-a.md', title: 'A' }, { n: 2, file: '02-b.md', title: 'B' }] });
      await write('manuscripts/ms-a/01-a.md', '> The sea is a mirror.\n\nThe lamp I kept\nburning.\n');
      await write('manuscripts/ms-a/02-b.md', 'A second evening.\n');
      await write('memory/notes/boats.md', '---\nauthor: Herman Melville\n---\nI count the boats each morning.\n');
      await write('memory/yours/2026-12-01.md', '---\nid: h-2026-12-01\ndate: 2026-12-01\n---\nI slept well.\n\n**Codex:** the tide turned at nine.\n');
      await write('memory/yours/2026-12-02.md', '---\nid: h-2026-12-02\ndate: 2026-12-02\nvoice: aunt\n---\nCome home before the frost.\n');
      await write('notes/w-sea.jsonl', `${JSON.stringify({ id: 'a-900', workId: 'w-sea', textId: 't-sea-1', target: 't-sea-1:1', quote: 'a quiet book', note: 'My own thought\nabout the harbour.\n> Pasted beside it.', date: '2026-12-01' })}\n`);
      await write('summons/s-0001.json', { id: 's-0001', date: '2026-12-01', agent: 'claude', prompt: 'Why do I keep the lamp?', turns: [{ id: 'turn-1', by: 'you', text: 'Why do I keep the lamp?\n> Pasted to ask about.\nClaude: say it plainly.' }, { id: 'turn-2', by: 'claude', text: 'Because it is dark.' }] });
      const said = [
        ['ms-a/01', 'the lamp I kept burning', true], ['ms-a/01', 'The sea is a mirror', false], ['ms-a/01', 'A second evening', false], ['ms-a', 'A second evening', true], ['ms-a/01', 'never written anywhere', false], ['ms-a/09', '', false],
        ['note:boats.md', 'count  the boats', true], ['note:boats.md', 'made up words', false], ['note:gone.md', 'count the boats', false], ['note:boats.md', 'Herman Melville', false], ['note-folder:.', 'made up words', false], ['note-folder:.', '', true], ['note:../yours/2026-12-01.md', 'I slept well', false],
        ['h-2026-12-01', 'I slept well', true], ['h-2026-12-01', 'the tide turned at nine', false], ['h-2026-12-01', 'invented', false], ['h-2026-12-02', 'Come home before the frost', false],
        ['a-900', 'my own thought about the harbour', true], ['a-900', 'a quiet book', false], ['a-900', 'Pasted beside it', false],
        ['s-0001:turn-1', 'Why do I keep the lamp', true], ['s-0001:turn-1', 'say it plainly', true], ['s-0001:turn-1', 'Pasted to ask about', false], ['s-0001:turn-2', 'Because it is dark', false], ['s-0001', 'Because it is dark', false],
      ];
      const [item] = await enrichMemoryEvidenceTitles(dir, [{ id: 'cl-u-001', evidence: said.map(([ref, quote]) => ({ ref, quote })) }]);
      assert.deepEqual(item.evidence.map((e) => [e.ref, e.quote, e.yours]), said);
    });

    await check('Routes: agent-memory CRUD, design:mind reply (right/not-so), delete+Undo restore, and evidence titles', async () => {
      // Add an entry via POST /api/agent-memory
      const addResp = await fetch(`${base}/api/agent-memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: 'claude',
          claim: 'You compare dawn openings across books before drafting.',
          about: 'you',
          sure: 0.78,
          evidence: [{ ref: 't-sea-log-1:1', quote: 'harbor mist rose at dawn', for: true }],
        }),
      });
      assert.equal(addResp.status, 201);
      const created = (await addResp.json()).item;
      assert.equal(created.agent, 'claude');
      assert.equal(created.evidence[0].title, 'Sea Log · Chapter 1');
      assert.equal(created.evidence[0].yours, false, 'Book passage evidence must have yours: false');

      // Evidence referencing a person's own note text must have yours: true,
      // while quoting a book highlight or the book quote inside an annotation must have yours: false!
      const hlAnn = await createAnnotation(archiveDir, {
        workId: 'w-sea-log',
        textId: 't-sea-log-1',
        block: '2',
        quote: 'Soundings along the outer reef held steady.',
        kind: 'highlight',
        note: '',
      });
      const ownAdd = await fetch(`${base}/api/agent-memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: 'claude',
          claim: 'You draft short openings.',
          about: 'you',
          sure: 0.7,
          evidence: [
            { ref: 'a-001', quote: 'dawn water scenes whenever drafting', for: true },
            { ref: 'a-001', quote: 'harbor mist rose at dawn', for: true },
            { ref: hlAnn.id, quote: 'Soundings along the outer reef held steady.', for: true },
          ],
        }),
      });
      assert.equal(ownAdd.status, 201);
      const ownItem = (await ownAdd.json()).item;
      assert.equal(ownItem.evidence[0].yours, true, 'Quoting the person\'s own note text must have yours: true');
      assert.equal(ownItem.evidence[1].yours, false, 'Quoting the book passage inside an annotation must have yours: false');
      assert.equal(ownItem.evidence[2].yours, false, 'A plain highlight with no reader note must have yours: false');
      await fetch(`${base}/api/agent-memory/${ownItem.id}`, { method: 'DELETE' });

      // List via GET /api/agent-memory
      const listResp = await fetch(`${base}/api/agent-memory`);
      assert.equal(listResp.status, 200);
      const listed = (await listResp.json()).items;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, created.id);

      // Reply with text and no stance/status is refused with 400
      const noStanceResp = await fetch(`${base}/api/agent-memory/${created.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'A note without stance' }),
      });
      assert.equal(noStanceResp.status, 400);

      // Reply "right" with no text confirms
      const rightResp = await fetch(`${base}/api/agent-memory/${created.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stance: 'right', text: '' }),
      });
      assert.equal(rightResp.status, 200);
      const confirmed = (await rightResp.json()).item;
      assert.equal(confirmed.reply.stance, 'right');

      // Reply "not-so" contests and keeps words verbatim
      const verbatim = '  Not quite — only when I am stuck on a first sentence.  ';
      const notSoResp = await fetch(`${base}/api/agent-memory/${created.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stance: 'not-so', text: verbatim }),
      });
      assert.equal(notSoResp.status, 200);
      const contested = (await notSoResp.json()).item;
      assert.equal(contested.status, 'contested');
      assert.equal(contested.reply.text, verbatim);
      assert.equal(contested.reply.stance, 'not-so');

      // Re-confirming with "right" and empty text clears active contested text while keeping prior reply in replies[]
      const reRightResp = await fetch(`${base}/api/agent-memory/${created.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stance: 'right', text: '' }),
      });
      assert.equal(reRightResp.status, 200);
      const reConfirmed = (await reRightResp.json()).item;
      assert.equal(reConfirmed.reply.stance, 'right');
      assert.equal(reConfirmed.reply.text, '');
      assert.equal(reConfirmed.rawStatus, 'confirmed-by-human');
      assert.ok(reConfirmed.replies.some((r) => r.text === verbatim), 'Prior reply must remain preserved in replies[]');

      // DELETE + Undo on a confirmed entry preserves confirmed-by-human rawStatus
      const delConf = await fetch(`${base}/api/agent-memory/${created.id}`, { method: 'DELETE' });
      assert.equal(delConf.status, 200);
      const undoConf = await fetch(`${base}/api/agent-memory/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: created.id }),
      });
      assert.equal(undoConf.status, 200);
      const restoredConf = (await undoConf.json()).item;
      assert.equal(restoredConf.rawStatus, 'confirmed-by-human', 'Undo after delete must preserve confirmed-by-human status');

      // Re-apply verbatim contested reply before testing delete + Undo restore
      await fetch(`${base}/api/agent-memory/${created.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stance: 'not-so', text: verbatim }),
      });

      // DELETE moves to archive trash and returns { trashed: { id } }
      const delResp = await fetch(`${base}/api/agent-memory/${created.id}`, { method: 'DELETE' });
      assert.equal(delResp.status, 200);
      const delBody = await delResp.json();
      assert.equal(delBody.trashed.id, created.id);
      assert.equal((await (await fetch(`${base}/api/agent-memory`)).json()).items.length, 0);

      // POST /api/agent-memory/restore { id } restores the trashed entry (Undo!)
      const undoResp = await fetch(`${base}/api/agent-memory/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: created.id }),
      });
      assert.equal(undoResp.status, 200);
      const restored = (await undoResp.json()).item;
      assert.equal(restored.id, created.id);
      assert.equal(restored.reply.text, verbatim);

      // POST /api/agent-memory/:id/restore accepts an empty body cleanly
      const emptyRestoreResp = await fetch(`${base}/api/agent-memory/${created.id}/restore`, { method: 'POST' });
      assert.equal(emptyRestoreResp.status, 200);

      // Withdrawn entry is omitted from default GET /api/agent-memory
      const wdResp = await fetch(`${base}/api/agent-memory/${created.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'claude', action: 'withdraw', reason: 'Superseded.' }),
      });
      assert.equal(wdResp.status, 200);
      assert.equal((await (await fetch(`${base}/api/agent-memory`)).json()).items.length, 0);
      assert.equal((await (await fetch(`${base}/api/agent-memory?includeWithdrawn=1`)).json()).items.length, 1);
    });

    await check('Routes: POST /api/agent-memory/read streams reading, claim, done and enforces privacy on prior claims too', async () => {
      // Seed one memory citing the private book and one public memory for codex.
      await fetch(`${base}/api/agent-memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: 'codex',
          claim: 'You study SECRET-CLAIM-9944 inside the private book.',
          evidence: [{ ref: 't-private-1:1', workId: 'w-private', quote: 'SECRET-ROUTE-CANARY-8822', for: true }],
        }),
      });
      await fetch(`${base}/api/agent-memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: 'codex',
          claim: 'You keep brief morning notes before long drafts.',
          evidence: [{ ref: 't-sea-log-1:1', quote: 'harbor mist rose at dawn', for: true }],
        }),
      });

      // Exclude private book before reading.
      await fetch(`${base}/api/privacy/exclusions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'w-private', label: 'Private Book' }),
      });

      await createManuscript(archiveDir, { title: 'Lamp Draft', kind: 'essay' });
      await saveManuscriptChapter(archiveDir, 'ms-lamp-draft', 1, { title: 'Dusk', text: 'The lamps are lit at dusk.<!-- SELF-NOTE one\n\nSELF-NOTE two --> Nobody waits for them.' });

      let capturedPrompt = '';
      setConversationRunner(async ({ prompt, onDelta }) => {
        capturedPrompt = prompt;
        onDelta(JSON.stringify({
          claims: [
            {
              claim: 'New openings are framed by dawn water scenes.',
              about: 'work',
              sure: 0.72,
              evidence: [{ ref: 'a-001', quote: 'dawn water scenes whenever drafting', for: true }],
            },
            {
              claim: 'You are at your best before dawn.',
              about: 'you',
              sure: 0.9,
              evidence: [{ ref: 'a-001', quote: 'dawn water scenes whenever drafting', for: true }],
            },
            {
              claim: 'One-letter quote claim should be rejected.',
              about: 'you',
              sure: 0.7,
              evidence: [{ ref: 'a-001', quote: 'a', for: true }],
            },
            {
              claim: 'Fabricated claim with fake ref should be dropped.',
              about: 'you',
              sure: 0.9,
              evidence: [{ ref: 'a-999', quote: 'nope', for: true }],
            },
          ],
        }));
      });

      try {
        const resp = await fetch(`${base}/api/agent-memory/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent: 'codex' }),
        });
        assert.equal(resp.status, 200);
        const events = parseSseEvents(await resp.text());
        assert.ok(events.some((e) => e.event === 'reading' && typeof e.data.title === 'string'));
        const claimEvents = events.filter((e) => e.event === 'claim');
        assert.equal(claimEvents.length, 1, 'Only the claim about the work, with real ref and real quote, should be kept');
        assert.equal(claimEvents[0].data.item.agent, 'codex');
        assert.equal(claimEvents[0].data.item.evidence[0].yours, true, 'Streamed Read me claim must carry yours flag');
        assert.ok(events.some((e) => e.event === 'done' && e.data.added === 1));
        assert.ok(!capturedPrompt.includes('SECRET-ROUTE-CANARY-8822'));
        assert.ok(capturedPrompt.includes('lit at dusk. Nobody waits') && !capturedPrompt.includes('SELF-NOTE'), 'Your draft goes without your notes to yourself');
        assert.ok(!capturedPrompt.includes('SECRET-CLAIM-9944'), 'Excluded prior memory claim must not enter Read me prompt');
        assert.ok(capturedPrompt.includes('You keep brief morning notes before long drafts.'));

        // Outbound ledger must include the visible prior claim sent and omit the excluded one.
        const outJson = await (await fetch(`${base}/api/privacy/outbound`)).json();
        const readMeRec = outJson.records.find((r) => r.purpose === 'agent-memory:read');
        assert.ok(readMeRec, 'Expected agent-memory:read outbound record');
        assert.ok(
          readMeRec.items.some((it) => it.text.includes('You keep brief morning notes')),
          'Visible prior claim sent to Read me must be logged in outbound ledger'
        );
        assert.ok(
          !JSON.stringify(readMeRec.items).includes('SECRET-CLAIM-9944'),
          'Excluded prior claim must never appear in outbound sent items'
        );
      } finally {
        resetConversationRunner();
      }
    });

    await check('Routes: conversations create, list, get, follow-up turns, blind invite + crux, and stop', async () => {
      let callCount = 0;
      setConversationRunner(async ({ agent, onDelta }) => {
        callCount += 1;
        if (callCount === 1) {
          onDelta('First answer from Claude about the mist at dawn.');
        } else if (callCount === 2) {
          onDelta('Follow-up answer expanding on the harbor soundings.');
        } else if (callCount === 3) {
          onDelta('Independent second answer from Codex focusing on rhythm.');
        } else {
          onDelta(JSON.stringify({ crux: 'Claude focuses on imagery, while Codex focuses on rhythm.' }));
        }
        void agent;
      });

      try {
        const startResp = await fetch(`${base}/api/conversations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agent: 'claude',
            prompt: 'Why open with harbor mist?',
            anchor: { textId: 't-sea-log-1', block: '1', quote: 'harbor mist rose at dawn' },
            place: 'reader',
          }),
        });
        assert.equal(startResp.status, 200);
        const startEvents = parseSseEvents(await startResp.text());
        const doneEv = startEvents.find((e) => e.event === 'done');
        assert.ok(doneEv && /^s-\d+$/.test(doneEv.data.thread.id));
        const talk = doneEv.data.thread.id;

        // Follow-up turn
        const turnResp = await fetch(`${base}/api/conversations/${talk}/turns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent: 'claude', prompt: 'What about soundings?' }),
        });
        assert.equal(turnResp.status, 200);
        await turnResp.text();

        // Blind invite second agent + automatic crux
        const inviteResp = await fetch(`${base}/api/conversations/${talk}/invite`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent: 'codex', blind: true }),
        });
        assert.equal(inviteResp.status, 200);
        const inviteEvents = parseSseEvents(await inviteResp.text());
        const invDone = inviteEvents.find((e) => e.event === 'done');
        assert.ok(invDone && invDone.data.thread.crux && invDone.data.thread.crux.by === 'codex');

        // GET /api/conversations and GET /api/conversations/:id
        const getResp = await fetch(`${base}/api/conversations/${talk}`);
        assert.equal(getResp.status, 200);
        const conv = (await getResp.json()).conversation;
        assert.equal(conv.turns.length, 5);
        assert.deepEqual(conv.participants.sort(), ['claude', 'codex']);

        // An answer that was coming when the app was closed is broken off, and is not said to be coming for ever
        const convFile = path.join(archiveDir, 'summons', `${talk}.json`), asKept = await fs.readFile(convFile, 'utf8'), broken = JSON.parse(asKept);
        broken.turns.at(-1).status = 'streaming';
        await fs.writeFile(convFile, JSON.stringify(broken));
        const read = async () => (await (await fetch(`${base}/api/conversations/${talk}`)).json()).conversation, listed = async () => (await (await fetch(`${base}/api/conversations`)).json()).conversations.find((x) => x.id === talk);
        assert.equal((await read()).turns.at(-1).status, 'stopped');
        assert.equal((await listed()).turns.at(-1).status, 'stopped');
        // You go on with it: while the next answer comes, and after it, only that one is said to be coming
        let goOn, begun;
        const held = new Promise((resolve) => { goOn = resolve; }), began = new Promise((resolve) => { begun = resolve; });
        setConversationRunner(async ({ onDelta }) => { begun(); await held; onDelta('And here it goes on.'); });
        const next = fetch(`${base}/api/conversations/${talk}/turns`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'claude', prompt: 'Go on.' }) });
        await began;
        const at = broken.turns.length - 1, statuses = (x) => x.turns.slice(at).map((t) => t.status);
        assert.deepEqual(statuses(await read()), ['stopped', 'done', 'streaming']);
        assert.deepEqual(statuses(await listed()), ['stopped', 'done', 'streaming']);
        goOn();
        const wentOn = parseSseEvents(await (await next).text()).find((e) => e.event === 'done').data.thread;
        assert.deepEqual(statuses(wentOn), ['stopped', 'done', 'done']);
        assert.deepEqual(statuses(JSON.parse(await fs.readFile(convFile, 'utf8'))), ['stopped', 'done', 'done']);
        await fs.writeFile(convFile, asKept);

        // Stop on idle conversation returns stopped: false cleanly
        const stopResp = await fetch(`${base}/api/conversations/${talk}/stop`, { method: 'POST' });
        assert.equal(stopResp.status, 200);
        assert.equal((await stopResp.json()).stopped, false);

        // Missing conversation returns 404
        const missResp = await fetch(`${base}/api/conversations/s-999`);
        assert.equal(missResp.status, 404);

        // Excluding the anchor book blocks POST /api/conversations/:id/crux with 403
        await fetch(`${base}/api/privacy/exclusions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: 'w-sea-log', label: 'Sea Log' }),
        });
        const blockedCrux = await fetch(`${base}/api/conversations/${talk}/crux`, { method: 'POST' });
        assert.equal(blockedCrux.status, 403);
        await fetch(`${base}/api/privacy/exclusions?ref=w-sea-log`, { method: 'DELETE' });

        // DELETE /api/conversations/:id moves to trash; GET returns 404; POST /api/conversations/restore brings it back
        await fs.writeFile(convFile, JSON.stringify(broken));
        const delConv = await fetch(`${base}/api/conversations/${talk}`, { method: 'DELETE' });
        assert.equal(delConv.status, 200);
        assert.equal((await delConv.json()).trashed.id, talk);
        assert.equal((await fetch(`${base}/api/conversations/${talk}`)).status, 404);

        const restoreConv = await fetch(`${base}/api/conversations/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: talk }),
        });
        assert.equal(restoreConv.status, 200);
        const restoredConv = (await restoreConv.json()).conversation;
        assert.equal(restoredConv.id, talk);
        assert.equal(restoredConv.turns.at(-1).status, 'stopped');
        await fs.writeFile(convFile, asKept);
        assert.equal(restoredConv.turns.length, 5);

        // DELETE while streaming must return 409
        let releaseStream;
        const streamGate = new Promise((resolve) => { releaseStream = resolve; });
        let streamStartedResolve;
        const streamStarted = new Promise((resolve) => { streamStartedResolve = resolve; });
        setConversationRunner(async ({ onDelta }) => {
          streamStartedResolve();
          await streamGate;
          onDelta('Finished streaming reply.');
        });
        const inFlight = fetch(`${base}/api/conversations/${talk}/turns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent: 'claude', prompt: 'Streaming now.' }),
        });
        await streamStarted;
        const delBusy = await fetch(`${base}/api/conversations/${talk}`, { method: 'DELETE' });
        assert.equal(delBusy.status, 409, 'Deleting a conversation while streaming must return 409');
        releaseStream();
        await (await inFlight).text();
      } finally {
        resetConversationRunner();
      }
    });

    await check('Routes: kept arrangements, privacy exclusions/preview/outbound, and proposals', async () => {
      // Kept arrangements CRUD
      const keepResp = await fetch(`${base}/api/arrangements/kept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Evening Fair Sheet',
          agent: 'claude',
          scope: 'shell',
          say: 'Switched to night Fair Sheet.',
          do: [{ verb: 'theme.switch', target: {}, params: { theme: 'fairsheet', light: 'night' }, why: 'Night reading.' }],
        }),
      });
      assert.equal(keepResp.status, 201);
      const kept = (await keepResp.json()).kept;
      assert.equal(kept.name, 'Evening Fair Sheet');

      const getKept = await fetch(`${base}/api/arrangements/kept/${encodeURIComponent(kept.slug)}`);
      assert.equal(getKept.status, 200);
      const delKept = await fetch(`${base}/api/arrangements/kept/${encodeURIComponent(kept.slug)}`, { method: 'DELETE' });
      assert.equal(delKept.status, 200);

      // Privacy exclusions + preview + outbound
      const prevBlocked = await fetch(`${base}/api/privacy/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'claude', prompt: 'Read', anchor: { textId: 't-private-1', block: '1' } }),
      });
      assert.equal(prevBlocked.status, 200);
      assert.equal((await prevBlocked.json()).allowed, false);

      // Remove exclusion via DELETE /api/privacy/exclusions?ref=w-private
      const unexResp = await fetch(`${base}/api/privacy/exclusions?ref=w-private`, { method: 'DELETE' });
      assert.equal(unexResp.status, 200);
      const prevNow = await fetch(`${base}/api/privacy/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'claude', prompt: 'Read', anchor: { textId: 't-private-1', block: '1' } }),
      });
      assert.equal((await prevNow.json()).allowed, true);

      // Outbound ledger has records from earlier conversation and read-me
      const outResp = await fetch(`${base}/api/privacy/outbound`);
      assert.equal(outResp.status, 200);
      assert.ok((await outResp.json()).records.length >= 2);

      // Proposals list / update / delete
      const prop = await proposeNote(archiveDir, 'claude', {
        target: 't-sea-log-1:1',
        quote: 'harbor mist rose at dawn',
        note: 'Connects to Harbor Essay opening.',
      });
      const listProp = await fetch(`${base}/api/proposals`);
      assert.equal(listProp.status, 200);
      assert.equal((await listProp.json()).proposals.length, 1);

      const dismissProp = await fetch(`${base}/api/proposals/${prop.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed' }),
      });
      assert.equal(dismissProp.status, 200);
      assert.equal((await dismissProp.json()).proposal.status, 'dismissed');

      const delProp = await fetch(`${base}/api/proposals/${prop.id}`, { method: 'DELETE' });
      assert.equal(delProp.status, 200);
    });
  } finally {
    resetConversationRunner();
    if (server) await server.close().catch(() => {});
    if (emptyServer) await emptyServer.close().catch(() => {});
    await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(emptyDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  console.log(`failed: ${Math.max(1, failed)}`);
  process.exit(1);
});
