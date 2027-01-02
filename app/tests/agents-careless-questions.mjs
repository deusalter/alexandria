#!/usr/bin/env node
// Tests natural, short, careless questions across Reader, Studio, Notes, and Quick Ask.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { asksForAction, routeQuestion } from '../server/agents/route-model.mjs';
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

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-careless-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);

// Invented 3-chapter book (chapter 3 is beyond the reader's horizon)
put('books/w-quay/meta.json', {
  id: 'w-quay',
  title: 'The Salt Quay',
  author: 'E. R. Lindholm',
  year: 1928,
  textIds: ['t-quay-1', 't-quay-2', 't-quay-3'],
  anchorTexts: ['t-quay-1', 't-quay-2', 't-quay-3'],
});
put('books/w-quay/text/001.json', {
  id: 't-quay-1',
  workId: 'w-quay',
  n: 1,
  title: 'Harbour Fog',
  form: 'prose',
  footnotes: [],
  blocks: [
    { id: 't-quay-1:1', n: 1, kind: 'p', text: 'The harbour bell rang three times while the customs launch moored beside the outer jetty.' },
    { id: 't-quay-1:2', n: 2, kind: 'p', text: 'Captain Halvorsen signed the salt manifest in black ink and refused to open the third crate (CH1_HALVORSEN_EARLY).' },
    { id: 't-quay-1:3', n: 3, kind: 'p', text: 'The harbour bell echoed across the grey water as the tide turned.' },
  ],
});
put('books/w-quay/text/002.json', {
  id: 't-quay-2',
  workId: 'w-quay',
  n: 2,
  title: 'The Sluice Watch',
  form: 'prose',
  footnotes: [],
  blocks: [
    { id: 't-quay-2:1', n: 1, kind: 'p', text: 'The harbour bell sounded again at dusk while fog covered the pier.' },
    { id: 't-quay-2:2', n: 2, kind: 'p', text: 'Mira watched Halvorsen slip through the sluice gate without speaking.' },
    { id: 't-quay-2:3', n: 3, kind: 'p', text: 'She crossed the bridge alone toward the dry dock.' },
  ],
});
put('books/w-quay/text/003.json', {
  id: 't-quay-3',
  workId: 'w-quay',
  n: 3,
  title: 'SPOILER_CH3_TITLE',
  form: 'prose',
  footnotes: [],
  blocks: [
    { id: 't-quay-3:1', n: 1, kind: 'p', text: 'SPOILER_CH3_BODY Halvorsen confessed that he forged the manifest.' },
  ],
});
put('state.json', {
  'place.w-quay': { textId: 't-quay-2', block: 't-quay-2:3', at: 0 },
  'furthest.w-quay': { textId: 't-quay-2', block: 't-quay-2:3', at: 0 },
});
put('notes/w-quay.jsonl', [
  JSON.stringify({
    id: 'a-quay-1',
    date: '2026-12-20',
    kind: 'note',
    workId: 'w-quay',
    textId: 't-quay-1',
    target: 't-quay-1:2',
    block: 't-quay-1:2',
    quote: 'refused to open the third crate',
    note: 'USER_NOTE_HALVORSEN Watch what is inside the third crate.',
  }),
  JSON.stringify({
    id: 'a-quay-private',
    date: '2026-12-20',
    kind: 'note',
    workId: 'w-quay',
    textId: 't-quay-1',
    target: 't-quay-1:1',
    block: 't-quay-1:1',
    quote: 'harbour bell',
    note: 'SECRET_PRIVATE_MARK_99 never send this.',
  }),
].join('\n') + '\n');
put('privacy/exclusions.json', {
  version: 1,
  items: [{ ref: 'a-quay-private', label: 'Private mark', excluded: true }],
});

// Earlier Q&A about Halvorsen in Chapter 1
put('summons/s-quay-1.json', {
  id: 's-quay-1',
  date: '2026-12-20',
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-20T10:00:00Z',
  surface: 'reader',
  place: 'reader',
  agent: 'claude',
  participants: ['claude'],
  anchor: { ref: 't-quay-1:2', workId: 'w-quay', textId: 't-quay-1', block: 't-quay-1:2', quote: 'Captain Halvorsen' },
  prompt: 'Who is Halvorsen?',
  response: ['PRIOR_QA_HALVORSEN Captain Halvorsen is the harbour master who signed the manifest.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'Who is Halvorsen?', sources: [{ ref: 't-quay-1:2', kind: 'block', workId: 'w-quay', textId: 't-quay-1' }], status: 'done', at: '2026-12-20T10:00:00Z' },
    { id: 'turn-2', by: 'claude', text: 'PRIOR_QA_HALVORSEN Captain Halvorsen is the harbour master who signed the manifest.', sources: [{ ref: 't-quay-1:2', kind: 'block', workId: 'w-quay', textId: 't-quay-1' }, { ref: 'w-quay', kind: 'work', workId: 'w-quay' }], status: 'done', at: '2026-12-20T10:00:05Z' },
  ],
});

// Invented manuscript + earlier Q&A in Studio
const MS = 'ms-estuary';
put(`manuscripts/${MS}/01-ch.md`, 'Maren Voss stood on the quay.\n\nTomas Lind hid the ledger key inside his coat.\n');
put(`manuscripts/${MS}/manuscript.json`, {
  id: MS,
  title: 'The Glass Estuary',
  kind: 'novel',
  chapters: [{ id: `${MS}/01`, n: 1, title: 'Low Water', file: '01-ch.md', words: 16 }],
});
put('summons/s-ms-1.json', {
  id: 's-ms-1',
  date: '2026-12-21',
  createdAt: '2026-12-21T10:00:00Z',
  updatedAt: '2026-12-21T10:00:00Z',
  surface: 'studio',
  place: 'studio',
  agent: 'claude',
  participants: ['claude'],
  anchor: { ref: `${MS}/01:2`, textId: `${MS}/01`, block: `${MS}/01:2`, quote: 'Tomas Lind hid the ledger key' },
  prompt: 'Is Tomas trustworthy here?',
  response: ['PRIOR_STUDIO_TOMAS Tomas Lind is concealing the ledger key from the inquiry.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'Is Tomas trustworthy here?', sources: [{ ref: `${MS}/01:2`, kind: 'chapter', workId: MS }], status: 'done', at: '2026-12-21T10:00:00Z' },
    { id: 'turn-2', by: 'claude', text: 'PRIOR_STUDIO_TOMAS Tomas Lind is concealing the ledger key from the inquiry.', sources: [{ ref: `${MS}/01:2`, kind: 'chapter', workId: MS }, { ref: `${MS}/01`, kind: 'chapter', workId: MS }], status: 'done', at: '2026-12-21T10:00:05Z' },
  ],
});

await ensureNoteIndexReady(dir, { force: true });

const seen = [];
setConversationRunner(async (call) => {
  seen.push(call);
  const out = 'Stand-in answer.';
  call.onDelta?.(out);
  return out;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const api = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  assert.ok(res.status < 300, `${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
  return /^\s*[[{]/.test(text) ? JSON.parse(text) : text;
};

try {
  await check('Careless recall and motivation questions stay on full context and bare "clear" does not trigger asksForAction', () => {
    for (const q of [
      'who is this again',
      'did this come up before',
      'what happened earlier',
      'is he lying',
      'check my note on this',
      'does this fit with what i said before',
      'who else is tied to her',
      'does this match the draft',
    ]) {
      const r = routeQuestion({ trigger: 'normal', prompt: q, place: 'reader', agent: 'claude' });
      assert.equal(r.quickContext, false, `Careless question should stay on full context: "${q}" (got ${r.tier}/${r.reason})`);
    }
    assert.equal(asksForAction('is this clear'), false, 'Bare adjective "clear" must not trigger asksForAction');
    assert.equal(asksForAction('clear my memory'), true, 'Imperative "clear my memory" still triggers asksForAction');
    assert.equal(asksForAction('clear the filter'), true, 'Imperative "clear the filter" still triggers asksForAction');
  });

  await check('Highlighted character name + pronoun question grounds "this", recalls earlier Q&A and earlier passage, and respects horizon & privacy', async () => {
    const idx = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'auto',
      place: 'reader',
      prompt: 'who is this again',
      anchor: { workId: 'w-quay', textId: 't-quay-2', block: 't-quay-2:2', quote: 'Halvorsen' },
      horizonHint: { pageEnd: { textId: 't-quay-2', block: 't-quay-2:3' } },
    });
    const p = seen[idx].prompt;
    assert.ok(p.includes('Chosen words ("this" / "it" refers to these words): "Halvorsen"'), 'Deictic cue explains what "this" refers to');
    assert.ok(p.includes('PRIOR_QA_HALVORSEN'), 'Earlier Q&A about Halvorsen recalled from pronoun question');
    assert.ok(p.includes('CH1_HALVORSEN_EARLY'), 'Earlier chapter passage mentioning Halvorsen surfaced via focused Part E');
    assert.ok(p.includes('USER_NOTE_HALVORSEN'), 'Open user note on Halvorsen included');
    assert.ok(!p.includes('SPOILER_CH3_TITLE') && !p.includes('SPOILER_CH3_BODY'), 'Nothing past reader horizon leaks');
    assert.ok(!p.includes('SECRET_PRIVATE_MARK_99'), 'Private mark never leaks');
  });

  await check('Unselected careless question marks current paragraph and Quick Ask respects wholePage and "is this clear"', async () => {
    const iUnsel = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'auto',
      place: 'reader',
      prompt: 'why does she go there',
      anchor: { workId: 'w-quay', textId: 't-quay-2', block: 't-quay-2:3' },
      horizonHint: { pageEnd: { textId: 't-quay-2', block: 't-quay-2:3' } },
    });
    const pUnsel = seen[iUnsel].prompt;
    assert.ok(pUnsel.includes('current paragraph'), 'Unselected careless question marks current paragraph');
    assert.ok(!pUnsel.includes('SPOILER_CH3_BODY'), 'Horizon enforced on unselected question');

    const iQuickWhole = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'auto',
      place: 'reader',
      quick: true,
      ephemeral: true,
      prompt: 'wait what',
      anchor: { workId: 'w-quay', textId: 't-quay-2', block: 't-quay-2:2' },
      horizonHint: { wholePage: true, pageStart: { textId: 't-quay-2', block: 't-quay-2:1' }, pageEnd: { textId: 't-quay-2', block: 't-quay-2:3' } },
    });
    assert.ok(seen[iQuickWhole].prompt.includes('Page currently in view'), 'Quick Ask carries wholePage heading');

    const iStudioQuick = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'auto',
      place: 'studio',
      quick: true,
      ephemeral: true,
      prompt: 'is this clear',
      anchor: { ref: `${MS}/01:2`, textId: `${MS}/01`, block: `${MS}/01:2`, quote: 'Tomas Lind hid the ledger key inside his coat.' },
    });
    assert.equal(seen[iStudioQuick].quick, true, '"is this clear" in Studio Quick stays in quick mode');

    const iStudioPronoun = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'auto',
      place: 'studio',
      prompt: 'what did i ask about him',
      anchor: { ref: `${MS}/01:2`, textId: `${MS}/01`, block: `${MS}/01:2` },
    });
    assert.ok(seen[iStudioPronoun].prompt.includes('PRIOR_STUDIO_TOMAS'), 'Pronoun-only Studio question recalls earlier Q&A about Tomas');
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
