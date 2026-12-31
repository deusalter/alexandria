#!/usr/bin/env node
// Walks every way of asking an agent (Studio Ask, Studio Quick Ask, Notes Ask, Work Asked for
// chapters/notes/people, Suggestions, People Disagreements, Ask Two, Reader Ask & Explain) with
// one chapter and one note left out for the book, then puts both back and verifies each again.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-book-left-out-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);

const MS = 'ms-estuary';
const FOLDER = 'The Glass Estuary';
const chapters = [
  { n: 1, title: 'Low Water', text: 'CH1_OPEN_MARKER Maren Voss and Tomas Lind stood on the quay watching the tide.' },
  { n: 2, title: 'The Sluice', text: 'CH2_LEFT_OUT_MARKER Tomas Lind inspected the North Sluice bolts alone at midnight.' },
  { n: 3, title: 'The Hearing', text: 'CH3_OPEN_MARKER Tomas Lind answered Maren Voss before the harbour board.' },
];
for (const c of chapters) {
  put(`manuscripts/${MS}/${String(c.n).padStart(2, '0')}-ch.md`, c.text + '\n');
}
put(`manuscripts/${MS}/manuscript.json`, {
  id: MS,
  title: 'The Glass Estuary',
  kind: 'novel',
  chapters: chapters.map((c) => ({
    id: `${MS}/${String(c.n).padStart(2, '0')}`,
    n: c.n,
    title: c.title,
    file: `${String(c.n).padStart(2, '0')}-ch.md`,
    words: c.text.split(/\s+/).length,
  })),
});
put(`manuscripts/${MS}/belongs.json`, { folders: [FOLDER], showFirst: false });

const marenPath = `${FOLDER}/Characters/Maren Voss.md`;
const tomasPath = `${FOLDER}/Characters/Tomas Lind.md`;
const marenRef = `note:${marenPath}`;
const tomasRef = `note:${tomasPath}`;
const ch2Ref = `${MS}/02`;

put(`memory/notes/${marenPath}`, '---\ntitle: Maren Voss\n---\nMAREN_OPEN_MARKER Hydrographer at Port Orlov. Sister of [[Tomas Lind]].\n');
put(`memory/notes/${tomasPath}`, '---\ntitle: Tomas Lind\n---\nTOMAS_LEFT_OUT_MARKER Carries the brass gatehouse key.\n');
put('memory/note-privacy.json', { version: 1, defaultPolicy: 'deny', folders: { [FOLDER]: 'allow' }, notes: {} });

// Also create a small book for Reader Ask & Explain
put('books/w-quay/meta.json', {
  id: 'w-quay',
  title: 'The Salt Quay',
  author: 'E. R. Lindholm',
  year: 1928,
  textIds: ['t-quay-1', 't-quay-2'],
  anchorTexts: ['t-quay-1', 't-quay-2'],
});
put('books/w-quay/text/001.json', {
  id: 't-quay-1', workId: 'w-quay', n: 1, title: 'Harbour Fog', form: 'prose', footnotes: [],
  blocks: [{ id: 't-quay-1:1', n: 1, kind: 'p', text: 'BOOK_CH1_OPEN The harbour bell rang three times.' }],
});
put('books/w-quay/text/002.json', {
  id: 't-quay-2', workId: 'w-quay', n: 2, title: 'The Sluice Watch', form: 'prose', footnotes: [],
  blocks: [{ id: 't-quay-2:1', n: 1, kind: 'p', text: 'BOOK_CH2_LEFT_OUT Halvorsen locked the gate.' }],
});
put('state.json', {
  'place.w-quay': { textId: 't-quay-2', block: 't-quay-2:1', at: 0 },
  'furthest.w-quay': { textId: 't-quay-2', block: 't-quay-2:1', at: 0 },
});
put('notes/w-quay.jsonl', JSON.stringify({
  id: 'a-quay-1', date: '2026-12-20', kind: 'note', workId: 'w-quay', textId: 't-quay-1',
  target: 't-quay-1:1', block: 't-quay-1:1', quote: 'harbour bell', note: 'BOOK_NOTE_OPEN Note on bell.',
}) + '\n');

await ensureNoteIndexReady(dir, { force: true });

const seen = [];
setConversationRunner(async (call) => {
  seen.push(call);
  const p = call.prompt;
  const nonce = /@@([a-f0-9]{12})\s+/.exec(p)?.[1];
  let out = 'Stand-in reply.';
  if (p.includes('"instead":"<those same words as they should be>"') || p.includes('If there is none: {"none":true}')) {
    out = '{"none":true}';
  } else if (p.includes('Reply with JSON only: {"claims":[{"id":"c1"')) {
    out = JSON.stringify({ claims: [{ id: 'c1', say: 'cannot say', why: 'Stand-in review.', evidence: [] }] });
  } else if (p.includes('Reply with JSON only: {"claims":[{"text":"..."')) {
    const ch2Hit = p.includes('t-quay-2:1');
    out = JSON.stringify({
      claims: [{
        text: ch2Hit ? 'Halvorsen locked the gate in chapter two.' : 'The harbour bell rang three times.',
        evidence: [ch2Hit
          ? { ref: 't-quay-2:1', quote: 'Halvorsen locked the gate.' }
          : { ref: 't-quay-1:1', quote: 'The harbour bell rang three times.' }],
      }],
    });
  } else if (nonce) {
    out = `@@${nonce} say\nStand-in team reply.\n@@${nonce} end`;
  }
  call.onDelta?.(out);
  return out;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const apiRaw = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text, json: /^\s*[[{]/.test(text) ? JSON.parse(text) : null };
};
const api = async (method, url, body) => {
  const r = await apiRaw(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status}: ${r.text.slice(0, 300)}`);
  return r.json ?? r.text;
};
const waitAsked = async (id) => {
  for (let i = 0; i < 200; i++) {
    const r = (await api('GET', `/api/manuscripts/${MS}/asked/${id}`)).asked;
    if (r.state !== 'running') return r;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error(`asked ${id} timed out`);
};

try {
  await check('Every way of asking honours a left-out chapter and a left-out note, and restores them on Put back', async () => {
    // Leave out Chapter 2 and Tomas Lind's note for this manuscript
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: ch2Ref, kind: 'chapter', label: 'The Sluice', leaveOut: true });
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: tomasRef, kind: 'note', label: 'Tomas Lind', leaveOut: true });

    // 1. Studio Ask (open ch1 naming ch2 & Tomas) + direct anchor on ch2
    const iStudio = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude', model: 'sonnet', place: 'studio',
      prompt: 'Compare chapter 2 and Tomas Lind with this opening.',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.ok(!seen[iStudio].prompt.includes('CH2_LEFT_OUT_MARKER'), 'Studio Ask omits left-out chapter');
    assert.ok(!seen[iStudio].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Studio Ask omits left-out note');

    const beforeStudioSelf = seen.length;
    const rStudioSelf = await apiRaw('POST', '/api/conversations', {
      agent: 'claude', model: 'sonnet', place: 'studio',
      prompt: 'Tighten this line.',
      anchor: { ref: ch2Ref, textId: ch2Ref, quote: 'CH2_LEFT_OUT_MARKER' },
    });
    assert.equal(rStudioSelf.status, 409);
    assert.equal(rStudioSelf.json?.code, 'left_out');
    assert.equal(seen.length, beforeStudioSelf, 'Studio Ask does not call agent on left-out anchor chapter');

    // 2. Studio Quick Ask on left-out ch2
    const beforeQuickSelf = seen.length;
    const rQuickSelf = await apiRaw('POST', '/api/conversations', {
      agent: 'claude', model: 'auto', place: 'studio', quick: true, ephemeral: true,
      prompt: 'Is this clear?',
      anchor: { ref: ch2Ref, textId: ch2Ref, quote: 'CH2_LEFT_OUT_MARKER' },
    });
    assert.equal(rQuickSelf.status, 409);
    assert.equal(rQuickSelf.json?.code, 'left_out');
    assert.equal(seen.length, beforeQuickSelf, 'Studio Quick Ask does not call agent on left-out anchor chapter');

    // 3. Notes Ask (open Maren note naming ch2 & Tomas) + direct anchor on Tomas note
    const iNotes = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude', model: 'sonnet', place: 'notes',
      prompt: 'How does Maren fit chapter 2 and Tomas Lind?',
      anchor: { ref: marenRef },
    });
    assert.ok(!seen[iNotes].prompt.includes('CH2_LEFT_OUT_MARKER'), 'Notes Ask omits left-out chapter');
    assert.ok(!seen[iNotes].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Notes Ask omits left-out note');

    const beforeNotesSelf = seen.length;
    const rNotesSelf = await apiRaw('POST', '/api/conversations', {
      agent: 'claude', model: 'sonnet', place: 'notes',
      prompt: 'Tighten this note.',
      anchor: { ref: tomasRef },
    });
    assert.equal(rNotesSelf.status, 409);
    assert.equal(rNotesSelf.json?.code, 'left_out');
    assert.equal(seen.length, beforeNotesSelf, 'Notes Ask does not call agent on left-out anchor note');

    // 4. Work Asked — chapter, note, and person
    const iWorkCh = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude', ask: 'Check chapter 2 and Tomas Lind.', about: { n: 1 },
    })).asked.id);
    assert.ok(!seen[iWorkCh].prompt.includes('CH2_LEFT_OUT_MARKER'), 'Work Asked (chapter) omits left-out chapter');
    assert.ok(!seen[iWorkCh].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Work Asked (chapter) omits left-out note');

    const beforeWorkChSelf = seen.length;
    const rWorkChSelf = await apiRaw('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude', ask: 'Tighten this chapter.', about: { n: 2 },
    });
    assert.equal(rWorkChSelf.status, 409);
    assert.equal(rWorkChSelf.json?.code, 'left_out');
    assert.equal(seen.length, beforeWorkChSelf, 'Work Asked does not call agent on left-out chapter');

    const beforeWorkNoteSelf = seen.length;
    const rWorkNoteSelf = await apiRaw('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude', ask: 'Tighten this note.', about: { path: tomasPath },
    });
    assert.equal(rWorkNoteSelf.status, 409);
    assert.equal(rWorkNoteSelf.json?.code, 'left_out');
    assert.equal(seen.length, beforeWorkNoteSelf, 'Work Asked does not call agent on left-out note');

    const iWorkPerson = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude', ask: 'Review Tomas Lind across the draft.', about: { name: 'Tomas Lind' },
    })).asked.id);
    assert.ok(seen[iWorkPerson].prompt.includes('CH1_OPEN_MARKER'), 'Work Asked (person) keeps open chapters');
    assert.ok(!seen[iWorkPerson].prompt.includes('CH2_LEFT_OUT_MARKER'), 'Work Asked (person) omits left-out chapter');
    assert.ok(!seen[iWorkPerson].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Work Asked (person) omits left-out character note');

    // 5. Suggestions (whole draft + direct target on ch2)
    const iSugAll = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude', ask: 'Tighten the prose.',
    });
    const sugPrompts = seen.slice(iSugAll).map((c) => c.prompt).join('\n');
    assert.ok(sugPrompts.includes('CH1_OPEN_MARKER') && sugPrompts.includes('CH3_OPEN_MARKER'), 'Suggestions still reads open chapters');
    assert.ok(!sugPrompts.includes('CH2_LEFT_OUT_MARKER'), 'Suggestions omits left-out chapter from whole-draft run');

    const beforeSugCh2 = seen.length;
    const rSugCh2 = await apiRaw('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude', ask: 'Tighten the prose.', where: [{ n: 2 }],
    });
    assert.equal(rSugCh2.status, 409);
    assert.equal(rSugCh2.json?.code, 'left_out');
    assert.equal(seen.length, beforeSugCh2, 'Suggestions does not call agent on left-out chapter');

    // 6. People Disagreements (Tomas Lind appears in ch1, ch2, ch3)
    const iDis = seen.length;
    await api('POST', `/api/manuscripts/${MS}/disagreements/ask`, {
      agent: 'claude', name: 'Tomas Lind',
    });
    const disPrompts = seen.slice(iDis).map((c) => c.prompt).join('\n');
    assert.ok(disPrompts.includes('CH1_OPEN_MARKER') && disPrompts.includes('CH3_OPEN_MARKER'), 'Disagreements reads open chapters');
    assert.ok(!disPrompts.includes('CH2_LEFT_OUT_MARKER'), 'Disagreements omits left-out chapter');

    // 7. Ask Two (on ch1 and directly on ch2)
    const iTwo = seen.length;
    const rTwoCh2 = await apiRaw('POST', '/api/two', {
      agents: ['claude', 'codex'],
      prompt: 'How is this?',
      place: 'studio',
      anchor: { ref: ch2Ref, textId: ch2Ref, quote: 'CH2_LEFT_OUT_MARKER' },
    });
    assert.equal(rTwoCh2.status, 409);
    assert.equal(rTwoCh2.json?.code, 'left_out');
    assert.equal(seen.length, iTwo, 'Ask Two does not call agents on left-out chapter');

    const beforeTwoNote = seen.length;
    const rTwoNote = await apiRaw('POST', '/api/two', {
      agents: ['claude', 'codex'],
      prompt: 'How is this note?',
      place: 'notes',
      anchor: { ref: tomasRef },
    });
    assert.equal(rTwoNote.status, 409);
    assert.equal(rTwoNote.json?.code, 'left_out');
    assert.equal(seen.length, beforeTwoNote, 'Ask Two does not call agents on left-out note');

    // 8. Reader Ask & Explain with a left-out book chapter
    await api('POST', '/api/works/w-quay/knows/leave-out', { ref: 't-quay-2', kind: 'chapter', label: 'The Sluice Watch', leaveOut: true });
    const beforeExp = seen.length;
    const rExp = await apiRaw('POST', '/api/conversations', {
      agent: 'claude', place: 'reader', explain: { depth: 'brief' },
      anchor: { workId: 'w-quay', textId: 't-quay-2', block: 't-quay-2:1', quote: 'BOOK_CH2_LEFT_OUT' },
      horizonHint: { pageEnd: { textId: 't-quay-2', block: 't-quay-2:1' } },
    });
    assert.equal(rExp.status, 409);
    assert.equal(rExp.json?.code, 'left_out');
    assert.equal(seen.length, beforeExp, 'Explain does not call agent on left-out chapter');

    const iReaderAsk = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude', place: 'reader', prompt: 'What do my notes say?',
      anchor: { workId: 'w-quay', textId: 't-quay-2', block: 't-quay-2:1', quote: 'BOOK_CH2_LEFT_OUT' },
      horizonHint: { pageEnd: { textId: 't-quay-2', block: 't-quay-2:1' } },
    });
    assert.ok(!seen[iReaderAsk].prompt.includes('BOOK_CH2_LEFT_OUT'), 'Reader Ask omits left-out chapter and quote');

    // 8b. Ask Two in Reader: leaving out another chapter omits it from /api/two/plan, /api/two, and follow-up /api/two/:id/go-on
    const waitTwoDone = async (id) => {
      for (let i = 0; i < 200; i++) {
        const res = await api('GET', `/api/two/${id}`);
        const t = res?.conversation || res;
        if (!t.running) return t;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      throw new Error(`two ${id} timed out`);
    };
    const quayAnchor = { workId: 'w-quay', textId: 't-quay-1', block: 't-quay-1:1', quote: 'harbour bell' };
    const planLeft = await api('POST', '/api/two/plan', {
      agents: ['claude', 'codex'],
      prompt: 'Halvorsen locked the gate?',
      anchor: quayAnchor,
    });
    assert.ok(!planLeft.passages.some((p) => String(p.ref || '').startsWith('t-quay-2')), 'Ask Two plan omits left-out chapter');

    const iTwoLeft = seen.length;
    const twoLeft = await api('POST', '/api/two', {
      agents: ['claude', 'codex'],
      place: 'reader',
      prompt: 'Halvorsen locked the gate?',
      anchor: quayAnchor,
    });
    await waitTwoDone((twoLeft.conversation || twoLeft).id);
    const twoLeftPrompts = seen.slice(iTwoLeft).map((c) => c.prompt).join('\n');
    assert.ok(twoLeftPrompts.includes('BOOK_CH1_OPEN'), 'Ask Two still reads open chapter');
    assert.ok(!twoLeftPrompts.includes('BOOK_CH2_LEFT_OUT'), 'Ask Two omits left-out chapter from search and passages');

    // Start an Ask Two conversation BEFORE leaving out chapter 2, then leave out chapter 2 and follow up
    await api('POST', '/api/works/w-quay/knows/leave-out', { ref: 't-quay-2', leaveOut: false });
    const twoBefore = await api('POST', '/api/two', {
      agents: ['claude', 'codex'],
      place: 'reader',
      prompt: 'Halvorsen locked the gate?',
      anchor: quayAnchor,
    });
    const twoBeforeId = (twoBefore.conversation || twoBefore).id;
    await waitTwoDone(twoBeforeId);
    await api('POST', '/api/works/w-quay/knows/leave-out', { ref: 't-quay-2', kind: 'chapter', label: 'The Sluice Watch', leaveOut: true });
    const iTwoGoOn = seen.length;
    await api('POST', `/api/two/${twoBeforeId}/go-on`, { prompt: 'Did anyone else lock the gate?' });
    await waitTwoDone(twoBeforeId);
    const goOnPrompts = seen.slice(iTwoGoOn).map((c) => c.prompt).join('\n');
    assert.ok(!goOnPrompts.includes('BOOK_CH2_LEFT_OUT') && !goOnPrompts.includes('Halvorsen locked the gate in chapter two'), 'Ask Two follow-up omits chapter left out after start');

    await api('POST', '/api/works/w-quay/knows/leave-out', { ref: 't-quay-2', leaveOut: false });
    const planRestored = await api('POST', '/api/two/plan', {
      agents: ['claude', 'codex'],
      prompt: 'Halvorsen locked the gate?',
      anchor: quayAnchor,
    });
    assert.ok(planRestored.passages.some((p) => String(p.ref || '').startsWith('t-quay-2')), 'Ask Two plan includes chapter again after Put back');

    // Put back BOTH chapter 2 and Tomas Lind, and verify every path includes them again
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: ch2Ref, leaveOut: false });
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: tomasRef, leaveOut: false });

    const iStudioBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude', model: 'sonnet', place: 'studio',
      prompt: 'Compare chapter 2 and Tomas Lind with this opening.',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.ok(seen[iStudioBack].prompt.includes('CH2_LEFT_OUT_MARKER') && seen[iStudioBack].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Studio Ask restores both after Put back');

    const iWorkPersonBack = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude', ask: 'Review Tomas Lind across the draft.', about: { name: 'Tomas Lind' },
    })).asked.id);
    assert.ok(seen[iWorkPersonBack].prompt.includes('CH2_LEFT_OUT_MARKER') && seen[iWorkPersonBack].prompt.includes('TOMAS_LEFT_OUT_MARKER'), 'Work Asked (person) restores both after Put back');

    const iSugBack = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude', ask: 'Tighten the prose.', where: [{ n: 2 }],
    });
    assert.ok(seen[iSugBack].prompt.includes('CH2_LEFT_OUT_MARKER'), 'Suggestions restores chapter after Put back');

    const iDisBack = seen.length;
    await api('POST', `/api/manuscripts/${MS}/disagreements/ask`, {
      agent: 'claude', name: 'Tomas Lind',
    });
    assert.ok(seen.slice(iDisBack).map((c) => c.prompt).join('\n').includes('CH2_LEFT_OUT_MARKER'), 'Disagreements restores chapter after Put back');
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeArchiveIndex(dir);
  closeAllNoteIndexes();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
