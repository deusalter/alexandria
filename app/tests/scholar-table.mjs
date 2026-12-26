import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';

import { startServer as startAppServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { createSource } from '../server/scholar/sources.mjs';
import { createProject, createResearchNote, listResearchNotes } from '../server/scholar/notes.mjs';
import {
  exportReadingTableCsv,
  exportReadingTableDocx,
  guardCsvCell,
  resetTableProposalRunner,
  setTableProposalRunner,
} from '../server/scholar/table.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

async function withTempArchive(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-table-'));
  try {
    // Seed two real books with chapter blocks and page labels
    const seedBook = async (workId, meta, chapters) => {
      await fs.mkdir(path.join(dir, 'books', workId, 'text'), { recursive: true });
      await fs.writeFile(path.join(dir, 'books', workId, 'meta.json'), JSON.stringify(meta, null, 2));
      for (const ch of chapters) {
        await fs.writeFile(path.join(dir, 'books', workId, 'text', `${ch.id}.json`), JSON.stringify(ch, null, 2));
      }
    };

    await seedBook(
      'w-phaedrus',
      { id: 'w-phaedrus', title: 'Phaedrus', author: 'Plato', translator: 'Benjamin Jowett', year: 2011, publisher: 'Cambridge University Press', publisherPlace: 'Cambridge', edition: 'PDF' },
      [
        {
          id: 't-phaedrus-1',
          workId: 'w-phaedrus',
          title: 'Part I',
          blocks: [
            { id: 't-phaedrus-1:0', n: 0, type: 'para', pageLabel: '274e', text: 'For this discovery of yours will create forgetfulness in the learners’ souls, because they will not use their memories.' },
            { id: 't-phaedrus-1:1', n: 1, type: 'para', pageLabel: '275a', text: 'You have invented an elixir not of memory, but of reminding; and you offer your pupils the appearance of wisdom, not true wisdom.' },
          ],
        },
      ]
    );

    await seedBook(
      'w-charts',
      { id: 'w-charts', title: 'Northern Sea Charts', author: 'Eleanor Vance', year: 2024, publisher: 'Archival Press', publisherPlace: 'Oxford' },
      [
        {
          id: 't-charts-1',
          workId: 'w-charts',
          title: 'Soundings',
          blocks: [
            { id: 't-charts-1:0', n: 0, type: 'para', page: 42, text: 'Surveyors kept blank paper beside every coastline so later voyages could verify depth soundings before printing.' },
            { id: 't-charts-1:1', n: 1, type: 'para', page: 43, text: 'Copperplates were corrected by hammering the plate from behind whenever a shoal shifted in winter.' },
          ],
        },
      ]
    );

    return await fn(dir);
  } finally {
    resetTableProposalRunner();
    resetConversationRunner();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function startServer(archiveDir) {
  const srv = await startAppServer({ archiveDir, port: 0, host: '127.0.0.1' });
  const baseUrl = srv.url || `http://127.0.0.1:${srv.port}`;
  const token = srv.token || '';
  const reqJson = async (method, urlPath, body, extraHeaders = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'X-Alexandria-Token': token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, json };
  };
  return {
    baseUrl,
    token,
    reqJson,
    server: srv.server,
    close: () => srv.close(),
  };
}

/** Minimal ZIP reader to inspect every entry of a real .docx buffer. */
function readZipEntries(buf) {
  const entries = new Map();
  // Locate EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'Valid ZIP EOCD found');
  const cdCount = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < cdCount; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50, 'Central directory signature');
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? raw : zlib.inflateRawSync(raw);
    entries.set(name, data);
  }
  return entries;
}

await check('One-store projection, source pinning/unpinning, verbatim human fill, and refusal of invented quotes', async () => {
  await withTempArchive(async (archiveDir) => {
    const srv = await startServer(archiveDir);
    try {
      await createSource(archiveDir, {
        id: 'plato-phaedrus',
        type: 'book',
        title: 'Phaedrus',
        author: [{ literal: 'Plato' }],
        translator: [{ family: 'Jowett', given: 'Benjamin' }],
        issued: { 'date-parts': [[2011]] },
        publisher: 'Cambridge University Press',
        'publisher-place': 'Cambridge',
        workId: 'w-phaedrus',
      });
      const proj = await createProject(archiveDir, { title: 'On Memory' });
      const q1 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'Does writing weaken memory?' });
      const q2 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'How were charts revised?' });

      // Evidence laid via regular notes API appears automatically in the reading table (one store, no copy)
      await createResearchNote(archiveDir, proj.id, {
        kind: 'evidence',
        title: 'Thamus warns Theuth',
        parentId: q1.id,
        links: [{
          ref: q1.id,
          relation: 'supports',
          workId: 'w-phaedrus',
          textId: 't-phaedrus-1',
          blockId: 't-phaedrus-1:0',
          start: 4,
          end: 57,
          page: '274e',
          quote: 'this discovery of yours will create forgetfulness in ',
        }],
      });

      // Pin second Library book (no scholar source yet)
      const pinRes = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/sources`, { workId: 'w-charts' });
      assert.equal(pinRes.status, 200);
      assert.equal(pinRes.json.row.rowKey, 'w-charts');
      assert.equal(pinRes.json.row.readable, true);

      // Pinning w-phaedrus resolves to existing linked source plato-phaedrus (never duplicates row)
      const pinDup = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/sources`, { workId: 'w-phaedrus' });
      assert.equal(pinDup.status, 200);
      assert.equal(pinDup.json.row.rowKey, 'plato-phaedrus');

      const t1 = await srv.reqJson('GET', `/api/scholar/projects/${proj.id}/table`);
      assert.equal(t1.status, 200);
      assert.equal(t1.json.rows.length, 2, 'Two unified rows without duplicating w-phaedrus');
      assert.equal(t1.json.columns.length, 2);
      const c1 = t1.json.cells[`plato-phaedrus::${q1.id}`];
      assert.equal(c1.entries.length, 1);
      assert.equal(c1.entries[0].shortCitation, 'Plato, Phaedrus, 274e');
      assert.equal(t1.json.bibliography.length, 2);

      // In a book without pages the place is the chapter, as the Studio cites it
      await fs.mkdir(path.join(archiveDir, 'books', 'w-pond', 'text'), { recursive: true });
      await fs.writeFile(path.join(archiveDir, 'books', 'w-pond', 'meta.json'), JSON.stringify({ id: 'w-pond', title: 'The Pond', author: 'Ida Marsh', year: 1901 }));
      await fs.writeFile(path.join(archiveDir, 'books', 'w-pond', 'text', '001.json'), JSON.stringify({ id: 't-pond-1', workId: 'w-pond', n: 1, title: 'THE ICE IN WINTER', blocks: [{ id: 't-pond-1:0', n: 0, type: 'para', text: 'The ice was a foot thick by the new year.' }] }));
      const ponds = await createProject(archiveDir, { title: 'Ponds' });
      const deep = await createResearchNote(archiveDir, ponds.id, { kind: 'question', title: 'How thick?' });
      const laid = await srv.reqJson('POST', `/api/scholar/projects/${ponds.id}/table/cells`, { rowKey: 'w-pond', questionId: deep.id, textId: 't-pond-1', blockId: 't-pond-1:0', quote: 'a foot thick' });
      assert.equal(laid.json.entry.shortCitation, 'Marsh, The Pond, “The Ice in Winter”');
      const { json: pondTable } = await srv.reqJson('GET', `/api/scholar/projects/${ponds.id}/table`);
      assert.equal(pondTable.cells[`w-pond::${deep.id}`].entries[0].shortCitation, 'Marsh, The Pond, “The Ice in Winter”');
      assert.equal(pondTable.cells[`w-pond::${deep.id}`].entries[0].page, '', 'and no page is claimed');

      // Whom nobody named is not named, before the book is a source and after
      await fs.mkdir(path.join(archiveDir, 'books', 'w-hall'), { recursive: true });
      await fs.writeFile(path.join(archiveDir, 'books', 'w-hall', 'meta.json'), JSON.stringify({ id: 'w-hall', title: 'The Hall', author: 'Unknown', year: 1900 }));
      const saga = await createProject(archiveDir, { title: 'Halls' });
      await srv.reqJson('POST', `/api/scholar/projects/${saga.id}/table/sources`, { workId: 'w-hall' });
      for (const linked of [false, true]) {
        if (linked) await createSource(archiveDir, { id: 'hall', type: 'book', title: 'The Hall', issued: { 'date-parts': [[1900]] }, workId: 'w-hall' });
        const { json } = await srv.reqJson('GET', `/api/scholar/projects/${saga.id}/table`);
        assert.equal(json.rows[0].author, '');
        assert.equal(json.rows.length, 1);
        assert.ok(json.bibliography[0].text.startsWith('The Hall'), json.bibliography[0].text);
      }

      // Human cell fill rejects invented quotes not in block
      const badFill = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, {
        rowKey: 'w-charts',
        questionId: q2.id,
        textId: 't-charts-1',
        blockId: 't-charts-1:1',
        quote: 'This sentence was never written in the book.',
      });
      assert.equal(badFill.status, 400);

      // Human cell fill succeeds for verbatim quote, auto-populates offsets & page, and writes a plain .md note
      const okFill = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, {
        rowKey: 'w-charts',
        questionId: q2.id,
        textId: 't-charts-1',
        blockId: 't-charts-1:1',
        quote: 'Copperplates were corrected by hammering the plate from behind',
        relation: 'answers',
      });
      assert.equal(okFill.status, 201);
      assert.equal(okFill.json.entry.page, 'p. 43');
      assert.equal(okFill.json.entry.start, 0);
      assert.equal(okFill.json.entry.end, 62);
      const notesOnDisk = await listResearchNotes(archiveDir, proj.id);
      assert.ok(notesOnDisk.some((n) => n.id === okFill.json.note.id && n.kind === 'evidence'));

      // Unpinning a source never deletes evidence notes
      const unpin = await srv.reqJson('DELETE', `/api/scholar/projects/${proj.id}/table/sources/plato-phaedrus`);
      assert.equal(unpin.status, 200);
      assert.equal((await listResearchNotes(archiveDir, proj.id)).length, notesOnDisk.length);
    } finally {
      await srv.close();
    }
  });
});

await check('Agent proposal preview, privacy exclusions, verbatim verification, honest nothing-found, keep, and mid-run stop', async () => {
  await withTempArchive(async (archiveDir) => {
    const srv = await startServer(archiveDir);
    try {
      const proj = await createProject(archiveDir, { title: 'Verification Study' });
      const q1 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'Does writing harm memory?' });
      const q2 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'Are printing presses discussed?' });
      const q3 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'How were copperplates corrected?' });

      // Preview disclosure works with zero agent calls
      const prev = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/preview`, {
        agent: 'claude',
        cells: [
          { rowKey: 'w-phaedrus', questionId: q1.id },
          { rowKey: 'w-phaedrus', questionId: q2.id },
          { rowKey: 'w-charts', questionId: q3.id },
        ],
      });
      assert.equal(prev.status, 200);
      assert.equal(prev.json.allowed, true);
      assert.equal(prev.json.cellCount, 3);
      assert.ok(prev.json.totalChars > 100);
      assert.ok(prev.json.estimatedTokens > 20);
      assert.ok(prev.json.cells[0].willSend.some((w) => w.kind === 'passage' && w.workId === 'w-phaedrus' && w.text.length > 20));

      // Refuses propose without confirm: true
      const noConfirm = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(noConfirm.status, 400);

      // Run 3 cells via deterministic mock runner:
      // 1 -> valid verbatim quote; 2 -> honest found:false; 3 -> hallucinated quote (must be rejected)
      setTableProposalRunner(async ({ cell }) => {
        if (cell.questionId === q1.id) {
          return JSON.stringify({
            found: true,
            textId: 't-phaedrus-1',
            blockId: 't-phaedrus-1:1',
            quote: 'an elixir not of memory, but of reminding',
            relation: 'supports',
            note: 'Writing as reminding, not memory',
          });
        }
        if (cell.questionId === q2.id) {
          return JSON.stringify({
            found: false,
            reason: 'The dialogue never discusses printing presses.',
          });
        }
        return JSON.stringify({
          found: true,
          textId: 't-charts-1',
          blockId: 't-charts-1:1',
          quote: 'This quote was invented by the model.',
          relation: 'answers',
        });
      });

      const runRes = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [
          { rowKey: 'w-phaedrus', questionId: q1.id },
          { rowKey: 'w-phaedrus', questionId: q2.id },
          { rowKey: 'w-charts', questionId: q3.id },
        ],
      });
      assert.equal(runRes.status, 200);
      assert.equal(runRes.json.proposed, 1);
      assert.equal(runRes.json.none, 1);
      assert.equal(runRes.json.rejected, 1);

      // Verify table state: cell 1 has signed proposed entry; cell 2 is EMPTY with signed notFound; cell 3 is EMPTY
      await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/sources`, { workId: 'w-phaedrus' });
      const tbl = await srv.reqJson('GET', `/api/scholar/projects/${proj.id}/table`);
      const cell1 = tbl.json.cells[`w-phaedrus::${q1.id}`];
      assert.equal(cell1.entries.length, 1);
      assert.equal(cell1.entries[0].status, 'proposed');
      assert.equal(cell1.entries[0].proposedBy, 'claude');
      assert.equal(cell1.entries[0].page, '275a');

      const cell2 = tbl.json.cells[`w-phaedrus::${q2.id}`];
      assert.equal(cell2.entries.length, 0, 'Nothing-found cell stays genuinely empty');
      assert.equal(cell2.notFound.agent, 'claude');
      assert.ok(cell2.notFound.reason.includes('printing presses'));

      const cell3 = tbl.json.cells[`w-charts::${q3.id}`];
      assert.equal(cell3, undefined, 'Hallucinated quote was rejected and never saved');

      // Outbound log recorded the calls
      const outboundLog = await fs.readFile(path.join(archiveDir, 'privacy', 'outbound.jsonl'), 'utf8');
      assert.ok(outboundLog.includes('"purpose":"reading-table"'));

      // Keeping cell 1 promotes status: 'proposed' -> 'verified' while keeping proposedBy
      const kept = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells/${cell1.entries[0].noteId}/keep`);
      assert.equal(kept.status, 200);
      assert.equal(kept.json.note.status, 'verified');
      assert.equal(kept.json.note.proposedBy, 'claude');

      // Privacy exclusion blocks excluded book from preview and from runner
      const exclPost = await srv.reqJson('POST', '/api/privacy/exclusions', { ref: 'w-charts', kind: 'book', label: 'Northern Sea Charts' });
      assert.equal(exclPost.status, 200);
      let runnerCalledForExcluded = false;
      setTableProposalRunner(async () => { runnerCalledForExcluded = true; return '{"found":false}'; });
      const exclPrev = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/preview`, {
        agent: 'claude',
        cells: [{ rowKey: 'w-charts', questionId: q3.id }],
      });
      assert.equal(exclPrev.status, 200);
      assert.equal(exclPrev.json.allowed, false);
      assert.equal(exclPrev.json.excluded.length, 1);
      const exclRun = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [{ rowKey: 'w-charts', questionId: q3.id }],
      });
      assert.equal(exclRun.json.excluded, 1);
      assert.equal(runnerCalledForExcluded, false, 'Excluded book is never sent to agent');

      // Whoever asks and goes away at once has asked no agent
      let askedForNobody = 0;
      setTableProposalRunner(async () => { askedForNobody += 1; return '{"found":false}'; });
      srv.server.once('request', (req) => req.once('end', () => req.socket.destroy()));
      await assert.rejects(fetch(`${srv.baseUrl}/api/scholar/projects/${proj.id}/table/propose`, {
        method: 'POST',
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ agent: 'claude', confirm: true, cells: [{ rowKey: 'w-phaedrus', questionId: q2.id }] }),
      }));
      await srv.server._waitForMutations();
      assert.equal(askedForNobody, 0, 'nobody waits for this answer');

      // Stopping mid-run via POST .../stop preserves cell 1 saved before stop and skips remaining cells
      let calls = 0;
      let releaseSecond;
      const secondStarted = new Promise((r) => { releaseSecond = r; });
      setTableProposalRunner(async ({ cell, signal }) => {
        calls += 1;
        if (calls === 1) {
          return JSON.stringify({
            found: true,
            textId: 't-phaedrus-1',
            blockId: 't-phaedrus-1:0',
            quote: 'create forgetfulness in the learners’ souls',
            relation: 'supports',
          });
        }
        releaseSecond();
        await new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          }, { once: true });
        });
        return '{"found":false}';
      });

      const sseRes = await fetch(`${srv.baseUrl}/api/scholar/projects/${proj.id}/table/propose`, {
        method: 'POST',
        headers: {
          'X-Alexandria-Token': srv.token,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          agent: 'claude',
          confirm: true,
          cells: [
            { rowKey: 'w-phaedrus', questionId: q2.id },
            { rowKey: 'w-phaedrus', questionId: q3.id },
          ],
        }),
      });
      assert.equal(sseRes.status, 200);

      const reader = sseRes.body.getReader();
      const dec = new TextDecoder();
      let sseBuf = '';
      let runId = null;
      const readLoop = (async () => {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += dec.decode(value, { stream: true });
          if (!runId) {
            const m = /"runId":"([^"]+)"/.exec(sseBuf);
            if (m) runId = m[1];
          }
        }
      })();

      await secondStarted;
      assert.ok(runId, 'Received runId in started SSE event');
      const stopRes = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/${runId}/stop`);
      assert.equal(stopRes.status, 200);
      assert.equal(stopRes.json.stopped, true);
      await readLoop;

      assert.ok(sseBuf.includes('"stopped":true'), 'SSE done event reports stopped: true');
      assert.equal(calls, 2);
      // Cell 1 saved before stop is still on disk
      const afterStop = await listResearchNotes(archiveDir, proj.id);
      assert.ok(afterStop.some((n) => n.links?.[0]?.quote === 'create forgetfulness in the learners’ souls'), 'First cell saved before stop remains on disk');

      // An agent at its limit is not asked for the other cells; one that answers in other words is, and each says so
      const three = [q1, q2, q3].map((q) => ({ rowKey: 'w-phaedrus', questionId: q.id }));
      const run = async () => (await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, { agent: 'claude', confirm: true, cells: three })).json;
      let asked = 0;
      setTableProposalRunner(async () => { asked += 1; throw Object.assign(new Error('Claude Code has reached the limit of your plan.'), { errorCode: 'quota' }); });
      const limit = await run();
      assert.equal(asked, 1, 'asked once');
      assert.deepEqual(limit.results.map((r) => r.reason), ['Claude Code has reached the limit of your plan.']);
      asked = 0;
      setTableProposalRunner(async () => { asked += 1; return 'What a book!'; });
      const other = await run();
      assert.equal(asked, 3);
      assert.deepEqual([...new Set(other.results.map((r) => r.reason))], ['Claude Code gave no answer that can be read.']);
    } finally {
      await srv.close();
    }
  });
});

await check('Word (.docx) export is landscape, readable at 5 questions wide, repeats heading row, cites page + short citation, includes bibliography beneath, and CSV guards formulas', async () => {
  await withTempArchive(async (archiveDir) => {
    const srv = await startServer(archiveDir);
    try {
      await createSource(archiveDir, {
        id: 'plato-phaedrus',
        type: 'book',
        title: 'Phaedrus',
        author: [{ literal: 'Plato' }],
        issued: { 'date-parts': [[2011]] },
        publisher: 'Cambridge University Press',
        'publisher-place': 'Cambridge',
        workId: 'w-phaedrus',
      });
      const proj = await createProject(archiveDir, { title: 'Memory & Charts' });
      const qs = [];
      for (const title of [
        'Does writing weaken memory?',
        'What counts as reminding?',
        'How are charts verified?',
        'How are plates corrected?',
        '=SUM(1,2) formula heading?',
      ]) {
        qs.push(await createResearchNote(archiveDir, proj.id, { kind: 'question', title }));
      }

      // Kept evidence + formula-injection test cases
      await createResearchNote(archiveDir, proj.id, {
        kind: 'evidence',
        title: '+Leading plus note',
        parentId: qs[0].id,
        links: [{ ref: qs[0].id, relation: 'supports', workId: 'w-phaedrus', textId: 't-phaedrus-1', blockId: 't-phaedrus-1:0', start: 4, end: 50, page: '274e', quote: 'this discovery of yours will create forgetfulness' }],
      });
      await createResearchNote(archiveDir, proj.id, {
        kind: 'evidence',
        title: '-Leading minus note',
        parentId: qs[2].id,
        links: [{ ref: qs[2].id, relation: 'answers', workId: 'w-charts', textId: 't-charts-1', blockId: 't-charts-1:0', start: 0, end: 52, page: 'p. 42', quote: 'Surveyors kept blank paper beside every coastline so' }],
      });
      // Proposed entry (omitted by default, included when includeProposed=1)
      await createResearchNote(archiveDir, proj.id, {
        kind: 'evidence',
        title: '@Proposed note',
        status: 'proposed',
        proposedBy: 'claude',
        parentId: qs[1].id,
        links: [{ ref: qs[1].id, relation: 'supports', workId: 'w-phaedrus', textId: 't-phaedrus-1', blockId: 't-phaedrus-1:1', start: 21, end: 62, page: '275a', quote: 'an elixir not of memory, but of reminding' }],
      });

      // 1. Word (.docx) export via HTTP
      const docxRes = await fetch(`${srv.baseUrl}/api/scholar/projects/${proj.id}/table/export?format=docx`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.equal(docxRes.status, 200);
      assert.ok(docxRes.headers.get('content-type').includes('wordprocessingml.document'));
      const docxBuf = Buffer.from(await docxRes.arrayBuffer());
      const zip = readZipEntries(docxBuf);
      assert.ok(zip.has('[Content_Types].xml') && zip.has('word/document.xml') && zip.has('word/styles.xml') && zip.has('word/footer1.xml'));
      const docXml = zip.get('word/document.xml').toString('utf8');

      // Landscape 11x8.5
      assert.ok(docXml.includes('w:orient="landscape"') && docXml.includes('w:w="15840" w:h="12240"'), 'Landscape page setup');
      // Repeating heading row
      assert.ok(docXml.includes('<w:tblHeader/>'), 'Heading row repeats on every page');
      // 6 grid columns (Source + 5 questions), each question column >= 2200 twips (>1.5 in)
      const colWidths = [...docXml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));
      assert.equal(colWidths.length, 6, '1 source column + 5 question columns');
      for (const w of colWidths.slice(1)) {
        assert.ok(w >= 2200, `Question column width ${w} twips is readable at 5 questions wide`);
      }
      // Passages, page + short citation, and bibliography beneath
      assert.ok(docXml.includes('create forgetfulness'), 'Kept passage included');
      assert.ok(docXml.includes('274e') && docXml.includes('Phaedrus'), 'Page and short citation included');
      assert.ok(docXml.includes('p. 42') && docXml.includes('Northern Sea Charts'), 'Second source page and short citation included');
      assert.ok(docXml.includes('Bibliography') && docXml.includes('Cambridge University Press'), 'Formatted bibliography beneath table');
      assert.ok(!docXml.includes('elixir not of memory'), 'Proposed cell excluded by default');

      // With includeProposed=1, proposed cell appears clearly signed
      const docxProp = await exportReadingTableDocx(archiveDir, proj.id, { includeProposed: true });
      const docXmlProp = readZipEntries(docxProp.buffer).get('word/document.xml').toString('utf8');
      assert.ok(docXmlProp.includes('elixir not of memory') && docXmlProp.includes('Proposed by Claude'));

      // 2. CSV export & formula-injection guard
      assert.equal(guardCsvCell('=1+1'), "'=1+1");
      assert.equal(guardCsvCell('+cmd'), "'+cmd");
      assert.equal(guardCsvCell('-2+3'), "'-2+3");
      assert.equal(guardCsvCell('@SUM(A1)'), "'@SUM(A1)");
      assert.equal(guardCsvCell('  =1+1'), "'  =1+1");
      assert.equal(guardCsvCell('\t=1+1'), "'\t=1+1");
      assert.equal(guardCsvCell('Normal text'), 'Normal text');

      const csvRes = await fetch(`${srv.baseUrl}/api/scholar/projects/${proj.id}/table/export?format=csv`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.equal(csvRes.status, 200);
      const csvBuf = Buffer.from(await csvRes.arrayBuffer());
      assert.equal(csvBuf[0], 0xef, 'UTF-8 BOM byte 0');
      assert.equal(csvBuf[1], 0xbb, 'UTF-8 BOM byte 1');
      assert.equal(csvBuf[2], 0xbf, 'UTF-8 BOM byte 2');
      const csvText = csvBuf.toString('utf8');
      assert.ok(csvText.includes("'=SUM(1,2) formula heading?"), 'Dangerous formula header guarded with leading quote');
      assert.ok(csvText.includes('Plato, Phaedrus, 274e'), 'Short citation and page present in CSV cell');
      assert.ok(!csvText.includes('elixir not of memory'), 'Proposed cell omitted from CSV by default');

      const csvProp = await exportReadingTableCsv(archiveDir, proj.id, { includeProposed: true });
      assert.ok(csvProp.buffer.toString('utf8').includes('Proposed by Claude'));
    } finally {
      await srv.close();
    }
  });
});

await check('Regression: real streamAgentReply path (useMcp=false), chapter & block exclusions, claim disclosure & outbound hashes, concurrent pins, short-quote & mismatched-work rejection', async () => {
  await withTempArchive(async (archiveDir) => {
    const srv = await startServer(archiveDir);
    try {
      const proj = await createProject(archiveDir, { title: 'Deep Audit' });
      const q1 = await createResearchNote(archiveDir, proj.id, { kind: 'question', title: 'Does writing harm memory?' });
      const c1 = await createResearchNote(archiveDir, proj.id, { kind: 'claim', parentId: q1.id, title: 'DISCLOSED_CLAIM_TOKEN' });

      // 1. Preview discloses claim titles AND real streamAgentReply (via setConversationRunner, NOT table override) works with useMcp: false
      const prev = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/preview`, {
        agent: 'claude',
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(prev.status, 200);
      assert.ok(prev.json.cells[0].willSend.some((w) => w.kind === 'claim' && w.ref === c1.id && w.text === 'DISCLOSED_CLAIM_TOKEN'));

      let seenOpts = null;
      resetTableProposalRunner();
      setConversationRunner(async (opts) => {
        seenOpts = opts;
        return JSON.stringify({
          found: true,
          textId: 't-phaedrus-1',
          blockId: 't-phaedrus-1:1',
          quote: 'an elixir not of memory, but of reminding',
          relation: 'supports',
          note: 'Via streamAgentReply',
        });
      });

      const realRun = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(realRun.status, 200);
      assert.equal(realRun.json.proposed, 1, 'Real streamAgentReply path succeeds');
      assert.equal(seenOpts.agent, 'claude');
      assert.equal(seenOpts.useMcp, false, 'Bounded ask disables archive MCP tools');

      // Outbound log records real non-empty ref, text, and non-empty sha256
      const outboundLines = (await fs.readFile(path.join(archiveDir, 'privacy', 'outbound.jsonl'), 'utf8')).trim().split('\n');
      const lastOut = JSON.parse(outboundLines[outboundLines.length - 1]);
      assert.ok(lastOut.items.length >= 3, 'Passages, question, and claim logged');
      const emptySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
      for (const it of lastOut.items) {
        assert.ok(it.ref, 'Outbound item has ref');
        assert.ok(it.text.length > 0, 'Outbound item has non-empty text');
        assert.notEqual(it.sha256, emptySha, 'Outbound item has real content sha256');
      }

      // 2. Rejects 1-character agent quote
      setConversationRunner(async () => JSON.stringify({
        found: true,
        textId: 't-phaedrus-1',
        blockId: 't-phaedrus-1:1',
        quote: 'a',
        relation: 'supports',
      }));
      const tinyRun = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(tinyRun.json.rejected, 1, 'One-character quote is rejected');

      // 3. Block-level and chapter-level exclusions are stripped from preview and prompt
      await srv.reqJson('POST', '/api/privacy/exclusions', { ref: 't-charts-1:1', kind: 'passage', label: 'Secret block' });
      let seenPrompt = '';
      setConversationRunner(async (opts) => { seenPrompt = opts.prompt; return '{"found":false,"reason":"None"}'; });
      const blockPrev = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/preview`, {
        agent: 'claude',
        cells: [{ rowKey: 'w-charts', questionId: q1.id }],
      });
      assert.equal(blockPrev.json.allowed, true);
      assert.ok(blockPrev.json.excluded.some((e) => e.ref === 't-charts-1:1'), 'Excluded block reported in preview');
      assert.ok(!blockPrev.json.cells[0].willSend.some((w) => w.ref === 't-charts-1:1'), 'Excluded block omitted from willSend');
      await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [{ rowKey: 'w-charts', questionId: q1.id }],
      });
      assert.ok(!seenPrompt.includes('Copperplates were corrected'), 'Excluded block text never reaches prompt');

      // Chapter-level exclusion blocks entire chapter (and whole cell when it is the only chapter)
      await srv.reqJson('POST', '/api/privacy/exclusions', { ref: 't-phaedrus-1', kind: 'chapter', label: 'Secret chapter' });
      let calledForChap = false;
      setConversationRunner(async () => { calledForChap = true; return '{"found":false}'; });
      const chapPrev = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose/preview`, {
        agent: 'claude',
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(chapPrev.json.allowed, false, 'Excluded chapter blocks cell when no other chapters remain');
      assert.ok(chapPrev.json.excluded.some((e) => e.ref === 't-phaedrus-1'));
      await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/propose?stream=0`, {
        agent: 'claude',
        confirm: true,
        cells: [{ rowKey: 'w-phaedrus', questionId: q1.id }],
      });
      assert.equal(calledForChap, false, 'Agent never called when all chapters are excluded');

      // 4. Mismatched rowKey + workId returns 400
      const mismatch = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, {
        rowKey: 'w-charts',
        workId: 'w-phaedrus',
        questionId: q1.id,
        quote: 'Mismatch test',
      });
      assert.equal(mismatch.status, 400);

      // 5. Six concurrent addTableSource calls keep all six pinned sources (atomic mutateProject)
      const createdIds = [];
      for (let i = 0; i < 6; i++) {
        const s = await createSource(archiveDir, { id: `src-conc-${i}`, type: 'book', title: `Concurrent ${i}` });
        createdIds.push(s.id);
      }
      await Promise.all(
        createdIds.map((sourceId) => srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/sources`, { sourceId }))
      );
      const afterConc = await srv.reqJson('GET', `/api/scholar/projects/${proj.id}/table`);
      for (const id of createdIds) {
        assert.ok(afterConc.json.rows.some((r) => r.rowKey === id), `Concurrent pin "${id}" survived`);
      }

      // 6. Follow-up #37 fixes:
      // (a) Book author disclosed in preview willSend
      assert.ok(
        prev.json.cells[0].willSend.some((w) => w.kind === 'book' && w.text.includes('Phaedrus') && w.text.includes('Plato')),
        'Book title and author disclosed in preview willSend'
      );

      // (b) Excluded chapters/blocks carry human-readable titles in preview & outbound log
      assert.ok(blockPrev.json.excluded.some((e) => e.ref === 't-charts-1:1' && e.title.includes('Northern Sea Charts') && e.title.includes('Soundings')));
      const outLogLines = (await fs.readFile(path.join(archiveDir, 'privacy', 'outbound.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      const chartsOut = outLogLines.find((r) => Array.isArray(r.excluded) && r.excluded.some((e) => e.ref === 't-charts-1:1'));
      assert.ok(chartsOut && chartsOut.excluded.some((e) => e.title && e.title.includes('Northern Sea Charts')), 'Human title preserved in outbound excluded log');

      // (c) Manual quote on a Library book without textId/blockId is verified against disk (invented rejected, verbatim auto-located)
      const inventedLib = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, {
        rowKey: 'w-charts',
        questionId: q1.id,
        quote: 'A sentence no book in the archive contains.',
      });
      assert.equal(inventedLib.status, 400, 'Invented quote on Library book without textId/blockId is rejected');

      const autoLoc = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, {
        rowKey: 'w-charts',
        questionId: q1.id,
        quote: 'Surveyors kept blank paper beside every coastline',
      });
      assert.equal(autoLoc.status, 201, 'Verbatim quote on Library book without textId/blockId is auto-located');
      assert.equal(autoLoc.json.entry.textId, 't-charts-1');
      assert.equal(autoLoc.json.entry.blockId, 't-charts-1:0');
      assert.equal(autoLoc.json.entry.page, 'p. 42');

      // A quotation is looked for in the chapter you name, and in the footnotes when the text does not have it
      const tides = path.join(archiveDir, 'books', 'w-tides');
      const chapter = (n, footnote) => ({
        id: `t-tides-${n}`, workId: 'w-tides', n, title: `Part ${n}`,
        blocks: [{ id: `t-tides-${n}:0`, n: 0, type: 'para', page: n * 10, text: 'The harbour master wrote down the hour of every tide.' }],
        footnotes: [{ id: `t-tides-${n}:fn1`, mark: '1', paragraphs: ['See the almanac.', footnote] }],
      });
      await fs.mkdir(path.join(tides, 'text'), { recursive: true });
      await fs.writeFile(path.join(tides, 'meta.json'), JSON.stringify({ id: 'w-tides', title: 'Tide Tables', author: 'Eleanor Vance' }));
      await fs.writeFile(path.join(tides, 'text', '001.json'), JSON.stringify(chapter(1, 'His clock ran four minutes slow.')));
      await fs.writeFile(path.join(tides, 'text', '002.json'), JSON.stringify(chapter(2, 'The hour of every tide is lost for that year.')));
      const cell = async (more) => {
        const { status, json } = await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells`, { rowKey: 'w-tides', questionId: q1.id, ...more });
        return status === 201 ? [json.entry.textId, json.entry.blockId, json.entry.page || ''] : status;
      };
      const twice = 'the hour of every tide';
      assert.deepEqual(await cell({ quote: twice }), ['t-tides-1', 't-tides-1:0', 'p. 10'], 'the first place, in the text');
      assert.deepEqual(await cell({ quote: twice, textId: 't-tides-2' }), ['t-tides-2', 't-tides-2:0', 'p. 20'], 'in the chapter you name');
      assert.deepEqual(await cell({ quote: twice, blockId: 't-tides-2:0' }), ['t-tides-2', 't-tides-2:0', 'p. 20'], 'in the paragraph you name');
      assert.deepEqual(await cell({ quote: 'His clock ran four minutes slow.' }), ['t-tides-1', 't-tides-1:fn1', ''], 'in a footnote');
      assert.equal(await cell({ quote: 'His clock ran four minutes slow.', textId: 't-tides-2' }), 400, 'not in that chapter');
      assert.equal(await cell({ quote: twice, blockId: 't-tides-3:0' }), 404, 'no such paragraph');

      // (d) Kept agent-proposed entry preserves agent provenance & attributes agent's short note in Word and CSV exports
      const keptNote = (await listResearchNotes(archiveDir, proj.id)).find((n) => n.proposedBy === 'claude');
      assert.ok(keptNote, 'Agent-proposed note exists');
      await srv.reqJson('POST', `/api/scholar/projects/${proj.id}/table/cells/${keptNote.id}/keep`);
      const keptDocx = await exportReadingTableDocx(archiveDir, proj.id, { includeProposed: false });
      const keptXml = readZipEntries(keptDocx.buffer).get('word/document.xml').toString('utf8');
      assert.ok(keptXml.includes('Proposed by Claude Code, kept'), 'Word export preserves agent provenance after Keep');
      assert.ok(keptXml.includes('Claude Code: Via streamAgentReply'), 'Word export attributes agent short note');
      const keptCsv = (await exportReadingTableCsv(archiveDir, proj.id, { includeProposed: false })).buffer.toString('utf8');
      assert.ok(keptCsv.includes('Proposed by Claude Code, kept'), 'CSV export preserves agent provenance after Keep');
      assert.ok(keptCsv.includes('Claude Code: Via streamAgentReply'), 'CSV export attributes agent short note');

      // (e) The agent's note written anew is yours: the passage is still the agent's find, the words beside it are not
      const noteUrl = `/api/scholar/projects/${proj.id}/notes`, noteFile = path.join(archiveDir, 'scholar', 'projects', proj.id, 'notes', `${keptNote.id}.md`);
      const exported = async () => [(await exportReadingTableCsv(archiveDir, proj.id)).buffer.toString('utf8'), readZipEntries((await exportReadingTableDocx(archiveDir, proj.id)).buffer).get('word/document.xml').toString('utf8')];
      const yours = async (words, how) => { for (const text of await exported()) { assert.ok(text.includes(words), `${how}: your words are there`); assert.ok(!text.includes(`Claude Code: ${words}`), `${how}: and not under the agent's name`); assert.ok(text.includes('Proposed by Claude Code, kept'), `${how}: whose find it was is still said`); } };
      await srv.reqJson('PATCH', `${noteUrl}/${keptNote.id}`, { title: 'What I make of it' });
      await yours('What I make of it', 'edited in the app');
      const { note: was } = (await srv.reqJson('GET', `${noteUrl}/${keptNote.id}`)).json;
      await srv.reqJson('DELETE', `${noteUrl}/${keptNote.id}`);
      const { id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds } = was;
      assert.equal((await srv.reqJson('POST', noteUrl, { id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds })).status, 201);
      await yours('What I make of it', 'taken away and brought back');
      await srv.reqJson('PATCH', `${noteUrl}/${keptNote.id}`, { title: keptNote.title });
      assert.ok((await exported())[0].includes(`Claude Code: ${keptNote.title}`), 'the agent\'s own words again are the agent\'s');
      await fs.writeFile(noteFile, (await fs.readFile(noteFile, 'utf8')).replace(/^title: .*$/m, 'title: Written in the file'));
      await yours('Written in the file', 'edited in the file');
      // A note kept before proposedTitle was written down
      await fs.writeFile(noteFile, (await fs.readFile(noteFile, 'utf8')).replace(/^title: .*$/m, 'title: As the agent put it').replace(/^proposedTitle: .*\r?\n/m, ''));
      assert.ok((await exported())[0].includes('Claude Code: As the agent put it'), 'an older note is the agent\'s until you change it');
      await srv.reqJson('PATCH', `${noteUrl}/${keptNote.id}`, { title: 'As I put it' });
      await yours('As I put it', 'an older note, edited');
    } finally {
      await srv.close();
    }
  });
});

if (failed > 0) {
  console.log(`scholar-table: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-table: all passed');
