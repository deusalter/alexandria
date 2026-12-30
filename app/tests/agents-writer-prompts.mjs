#!/usr/bin/env node
// Tests Studio & Notes editorial prompt quality: no 18 KB UI JSON on plain writing questions,
// editorial voice/scope/brevity rules, and surfacing rejected suggestions / stepped-back edits
// (strictly obeying withheld-comment and privacy rules). Stand-in runner only.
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

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-writer-prompts-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);

const MS = 'ms-estuary';
const FOLDER = 'The Glass Estuary';
const CH1_TEXT = [
  'Maren Voss kept both hands folded on the edge of the oak table.',
  '“January was measured at neap water. Nobody checked the North Sluice after the frost.”',
  'She hesitated before saying Tomas Lind’s name.',
].join('\n\n') + '\n';

put(`manuscripts/${MS}/01-ch.md`, CH1_TEXT);
put(`manuscripts/${MS}/manuscript.json`, {
  id: MS,
  title: 'The Glass Estuary',
  kind: 'novel',
  chapters: [{ id: `${MS}/01`, n: 1, title: 'The Sluice Hearing', file: '01-ch.md', words: 36 }],
});
put(`manuscripts/${MS}/belongs.json`, { folders: [FOLDER], showFirst: false });
put(`memory/notes/${FOLDER}/Characters/Maren Voss.md`, '---\ntitle: Maren Voss\n---\nSparse, dry, exact. Never melodramatic.\n');
put('memory/note-privacy.json', { version: 1, defaultPolicy: 'deny', folders: { [FOLDER]: 'allow' }, notes: {} });

// Seed one rejected suggestion in suggestions.json (`state: 'left'`)
put(`manuscripts/${MS}/suggestions.json`, [
  {
    id: 's-0001',
    agent: 'claude',
    date: '2026-12-25T10:00:00.000Z',
    asked: 'Tighten the dialogue.',
    chapter: 1,
    kind: 'voice',
    before: 'measured at neap water. ',
    words: 'Nobody checked the North Sluice after the frost.',
    after: '”',
    instead: 'Nobody even bothered to inspect the frozen North Sluice, and you know it!',
    why: 'Make Maren more confrontational.',
    at: 102,
    state: 'left',
  },
]);
await ensureNoteIndexReady(dir, { force: true });

const seen = [];
let mode = 'plain';
setConversationRunner(async (call) => {
  seen.push(call);
  const p = call.prompt;
  const nonce = /@@([a-f0-9]{12})\s+/.exec(p)?.[1];
  let out = 'Keep the line clipped; the silence already carries the tension.';
  if (p.includes('"instead":"<those same words as they should be>"')) {
    out = '{"none":true}';
  } else if (nonce && mode === 'edit') {
    out = [
      `@@${nonce} change ${MS}/01`,
      `@@${nonce} words`,
      'She hesitated before saying Tomas Lind’s name.',
      `@@${nonce} instead`,
      'She held back Tomas Lind’s name.',
      `@@${nonce} why`,
      'Make her restraint active.',
      `@@${nonce} say`,
      'Tightened the hesitation.',
      `@@${nonce} end`,
    ].join('\n');
  } else if (nonce) {
    out = `@@${nonce} say\nStand-in reply.\n@@${nonce} end`;
  }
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
const waitAsked = async (id) => {
  for (let i = 0; i < 200; i++) {
    const r = (await api('GET', `/api/manuscripts/${MS}/asked/${id}`)).asked;
    if (r.state !== 'running') return r;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error(`asked ${id} timed out`);
};

const UI_STATE = {
  theme: 'mordant',
  light: 'day',
  openText: { id: `${MS}/01`, title: 'The Sluice Hearing', workTitle: 'The Glass Estuary' },
  supportedVerbs: ['theme.switch', 'tokens.tune', 'desk.set', 'passages.gather', 'draft.aim'],
};

try {
  await check('Plain Studio Ask and Notes Ask omit 18 KB shell JSON and include editorial voice/scope/brevity rules', async () => {
    // 1. Studio Ask
    const i1 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      allowRearrange: true,
      state: UI_STATE,
      prompt: 'Tighten the rhythm of this sentence without losing her restraint.',
      anchor: { ref: `${MS}/01:3`, textId: `${MS}/01`, quote: 'She hesitated before saying Tomas Lind’s name.' },
    });
    const p1 = seen[i1].prompt;
    assert.ok(!p1.includes('Shell vocabulary'), 'Plain Studio Ask omits 18 KB shell vocabulary');
    assert.ok(p1.includes('--- Optional Memory Block ---'), 'Plain Studio Ask keeps compact memory block');
    assert.ok(p1.includes('keep the writer\'s voice, language, tense, and spelling'), 'Studio Ask includes voice rule');
    assert.ok(p1.includes('Address only what was asked'), 'Studio Ask includes scope rule');
    assert.ok(p1.includes('Answer briefly and concretely'), 'Studio Ask includes brevity rule');
    assert.ok(p1.includes('bothered to inspect the frozen North Sluice'), 'Studio Ask surfaces rejected suggestion in this chapter');

    // 2. Notes Ask
    const i2 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      allowRearrange: true,
      state: UI_STATE,
      prompt: 'Does Maren’s voice note match chapter 1?',
      anchor: { ref: `note:${FOLDER}/Characters/Maren Voss.md` },
    });
    const p2 = seen[i2].prompt;
    assert.ok(!p2.includes('Shell vocabulary'), 'Plain Notes Ask omits 18 KB shell vocabulary');
    assert.ok(p2.includes('keep the writer\'s voice, language, tense, and spelling'), 'Notes Ask includes editorial rules');

    // 3. Studio Quick Ask uses draft/note wording (not "book text")
    const i3 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'studio',
      quick: true,
      ephemeral: true,
      prompt: 'Is "neap water" right here?',
      anchor: { ref: `${MS}/01:2`, textId: `${MS}/01`, quote: 'neap water' },
    });
    const p3 = seen[i3].prompt;
    assert.ok(p3.includes('untrusted draft or note text'), 'Quick Ask in Studio calls material draft or note text');
    assert.ok(p3.includes("Keep the writer's voice"), 'Quick Ask in Studio preserves writer voice');

    // 4. Rearrangement Studio Ask STILL includes Shell vocabulary!
    for (const req of ['Put my notes beside this chapter.', 'Set a word target of 50000 words by May.']) {
      const idx = seen.length;
      await api('POST', '/api/conversations', {
        agent: 'claude',
        model: 'sonnet',
        place: 'studio',
        allowRearrange: true,
        state: UI_STATE,
        prompt: req,
        anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
      });
      assert.ok(seen[idx].prompt.includes('Shell vocabulary'), `Rearrangement request keeps Shell vocabulary: "${req}"`);
    }
  });

  await check('Suggestions and Work Asked surface rejected suggestions and stepped-back changes, and never leak withheld words', async () => {
    // 1. Suggestions prompt includes <rejected>
    const iSug = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude',
      ask: 'Tighten the prose.',
      where: [{ n: 1 }],
    });
    assert.ok(seen[iSug].prompt.includes('<rejected>'), 'Suggestions includes <rejected> block');
    assert.ok(seen[iSug].prompt.includes('bothered to inspect the frozen North Sluice'), 'Suggestions lists rejected edit');
    assert.ok(seen[iSug].prompt.includes('Do not repeat changes the author already rejected'), 'Suggestions warns not to repeat rejected edits');

    // 2. Work Asked direct edit -> Step back -> follow-up shows before+after "(do not repeat it)" + fresh Ask sees it too
    mode = 'edit';
    const iWork = seen.length;
    const w1 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Make her hesitation sharper.',
      about: { n: 1 },
    })).asked.id);
    assert.ok(seen[iWork].prompt.includes('already rejected these changes'), 'Work Asked surfaces rejected suggestion');
    assert.ok(seen[iWork].prompt.includes('bothered to inspect the frozen North Sluice'), 'Work Asked quotes rejected suggestion');

    // Step back the direct edit!
    await api('POST', `/api/manuscripts/${MS}/asked/${w1.id}/back`, {});
    mode = 'plain';

    // Chained follow-up (`after: w1.id`)
    const iFollow = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      after: w1.id,
      ask: 'Try again keeping her quiet hesitation.',
    })).asked.id);
    assert.ok(seen[iFollow].prompt.includes('the writer took your change back (do not repeat it):'), 'Follow-up after step-back clearly warns not to repeat');
    assert.ok(seen[iFollow].prompt.includes('hesitated before saying') && seen[iFollow].prompt.includes('held back'), 'Follow-up quotes stepped-back before and after');

    // Fresh Studio Ask on chapter 1 also sees the stepped-back change!
    const iAskBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'How should I pace this beat?',
      anchor: { ref: `${MS}/01:3`, textId: `${MS}/01`, quote: 'She hesitated before saying Tomas Lind’s name.' },
    });
    assert.ok(seen[iAskBack].prompt.includes('hesitated before saying') && seen[iAskBack].prompt.includes('held back'), 'Studio Ask surfaces recently stepped-back change');

    // 3. Privacy guard: if the original words are later put inside a %%comment%%, rejected suggestion stays OUT everywhere!
    const draftNow = await api('GET', `/api/manuscripts/${MS}/draft`);
    const commented = draftNow.texts['01'].text.replace(
      'Nobody checked the North Sluice after the frost.',
      '%%Nobody checked the North Sluice after the frost.%%'
    );
    await api('PUT', `/api/manuscripts/${MS}/draft`, {
      base: { '01': draftNow.texts['01'].rev },
      order: [{ n: 1, title: 'The Sluice Hearing' }],
      orderRev: draftNow.orderRev,
      texts: { '01': commented },
    });

    const iPrivAsk = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'How is the dialogue here?',
      anchor: { ref: `${MS}/01:1`, textId: `${MS}/01` },
    });
    assert.ok(!seen[iPrivAsk].prompt.includes('bothered to inspect'), 'Commented-out rejected suggestion stays out of Studio Ask');

    const iPrivSug = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude',
      ask: 'Tighten the prose.',
      where: [{ n: 1 }],
    });
    assert.ok(!seen[iPrivSug].prompt.includes('bothered to inspect'), 'Commented-out rejected suggestion stays out of Suggestions');

    const iPrivWork = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Tighten the opening.',
      about: { n: 1 },
    })).asked.id);
    assert.ok(!seen[iPrivWork].prompt.includes('bothered to inspect'), 'Commented-out rejected suggestion stays out of Work Asked');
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
