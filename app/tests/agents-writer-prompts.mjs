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
import { asksForRearrange } from '../server/agents/route-model.mjs';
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

const CH2_TEXT = 'In the cellar behind the wharf, Tomas Lind hid the stamped brass key beneath the coal bin.\n';

put(`manuscripts/${MS}/01-ch.md`, CH1_TEXT);
put(`manuscripts/${MS}/02-ch.md`, CH2_TEXT);
put(`manuscripts/${MS}/manuscript.json`, {
  id: MS,
  title: 'The Glass Estuary',
  kind: 'novel',
  chapters: [
    { id: `${MS}/01`, n: 1, title: 'The Sluice Hearing', file: '01-ch.md', words: 36 },
    { id: `${MS}/02`, n: 2, title: 'The Cellar Key', file: '02-ch.md', words: 17 },
  ],
});
put(`manuscripts/${MS}/belongs.json`, { folders: [FOLDER], showFirst: false });
put(`memory/notes/${FOLDER}/Characters/Maren Voss.md`, '---\ntitle: Maren Voss\n---\nSparse, dry, exact. Never melodramatic.\n');
put(`memory/notes/${FOLDER}/Salt Account.md`, '---\ntitle: Salt Account\n---\nThe surveyor altered the winter gauge for silver.\n');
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
  } else if (mode === 'valid-short-action') {
    out = 'Switched to night.\n\n```alexandria-actions\n{"do":[{"verb":"theme.switch","target":{},"params":{"theme":"mordant","light":"night"},"why":"Switch to night."}],"memory":[],"crux":null}\n```';
  } else if (mode === 'invalid-then-valid') {
    if (p.includes('Previous action was not valid')) {
      out = 'Adjusted text size.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":21},"why":"Larger type."}],"memory":[],"crux":null}\n```';
    } else {
      out = 'Trying to adjust.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":999},"why":"Too large."}],"memory":[],"crux":null}\n```';
    }
  } else if (mode === 'invalid-then-fail') {
    if (p.includes('Previous action was not valid')) {
      throw new Error('Stand-in retry failed');
    }
    out = 'Here is what stands out in the opening.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":999},"why":"Too large."}],"memory":[],"crux":null}\n```';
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
    assert.ok(p1.includes('Available rearrange verbs'), 'Plain Studio Ask includes compact one-line rearrange verbs');
    assert.ok(p1.length < 10000, `Plain Studio Ask stays compact, got ${p1.length}`);
    assert.ok(p1.includes('keep the writer\'s voice, language, tense, and spelling'), 'Studio Ask includes voice rule');
    assert.ok(p1.includes('Address only what was asked'), 'Studio Ask includes scope rule');
    assert.ok(p1.includes('Answer briefly and concretely'), 'Studio Ask includes brevity rule');
    assert.ok(p1.includes('A rewrite of "Nobody checked the North Sluice after the frost." was turned down.'), 'Studio Ask surfaces turned-down writer words');
    assert.ok(!p1.includes('bothered to inspect the frozen North Sluice'), 'Rejected replacement (instead) is never sent');
    assert.ok(!p1.includes('Make Maren more confrontational'), 'Rejected suggestion reason (why) is not sent');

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
    assert.ok(p2.includes('Available rearrange verbs'), 'Plain Notes Ask includes compact one-line rearrange verbs');
    assert.ok(p2.includes('keep the writer\'s voice, language, tense, and spelling'), 'Notes Ask includes editorial rules');

    // 3. Literary questions with UI-like words stay on the compact list (no 18 KB shell JSON)
    for (const lit of [
      'What is the theme of this chapter?',
      'Does the motif of water work here?',
      'Why is the margin of error important to Tomas?',
      'Does the library scene drag?',
    ]) {
      assert.equal(asksForRearrange(lit, { place: 'studio' }), false, `Literary question stays compact: "${lit}"`);
    }

    // 4. Studio Quick Ask uses draft/note wording (not "book text")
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

    // 5. Rearrangement requests (everyday English, follow-up confirmation, and non-English) receive full vocabulary
    const reviewerPhases = [
      'Make it night.',
      'Set my goal to 800 words',
      'Make the type bigger',
      'Make the column narrower',
      'Put these on the desk',
      'Show me chapter 1 alongside this',
      'Use a serif here',
      'Increase the text size',
      'The text is too small for me',
      'Turn on focus mode',
      'Give the page more room',
      'Dim the lights',
      'Only show the Maren chapters',
      'Open chapter 2',
      'Switch the desk to two chapters',
    ];
    const extraPhrases = [
      // 15 English everyday requests
      'Switch to Proof theme.',
      'Go back to day mode.',
      'Make the letters a bit smaller.',
      'Give me wider margins.',
      'Put Maren Voss next to chapter 1.',
      'Fold this chapter to the main beats.',
      'Sort my library by author.',
      'Hide the left bar.',
      'Undo that layout.',
      'Keep this view.',
      'Set a daily target of 500 words.',
      'Too cramped to read.',
      'Warmer paper please.',
      'Bring up the tide notes.',
      'Revert the screen.',
      // 5 non-English requests (Spanish, German, French, Japanese, Italian)
      'Pon el tema oscuro.',
      'Mach die Schrift größer.',
      'Mets en mode nuit.',
      '文字を大きくして。',
      'Rendi la colonna più stretta.',
    ];
    for (const req of [...reviewerPhases, ...extraPhrases]) {
      assert.equal(asksForRearrange(req, { place: 'studio' }), true, `Rearrange phrasing gets full vocab: "${req}"`);
    }
    assert.equal(
      asksForRearrange('Yes, do that.', { place: 'studio', priorTurns: [{ by: 'claude', text: 'Want me to switch to night mode?', status: 'done' }] }),
      true,
      'Follow-up confirmation after agent offer gets full vocab'
    );

    // End-to-end check on representative Studio Ask requests
    for (const req of ['Make it night.', 'Set my goal to 800 words', 'Pon el tema oscuro.']) {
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
      assert.ok(seen[idx].prompt.includes('Shell vocabulary'), `End-to-end request keeps Shell vocabulary: "${req}"`);
    }

    // 6. Agent with ONLY the short verb list can emit a valid action on call 1
    mode = 'valid-short-action';
    const rShortOk = await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      allowRearrange: true,
      state: UI_STATE,
      prompt: 'What is the theme of this chapter?',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.ok(String(rShortOk).includes('"verb":"theme.switch"') && String(rShortOk).includes('"light":"night"'), 'Valid action emitted from short verb list succeeds on first try');

    // 7. When an action emitted from the short verb list is invalid, the server explains why and retries with full vocabulary
    mode = 'invalid-then-valid';
    const iRetryStart = seen.length;
    const rRetry = await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      allowRearrange: true,
      state: UI_STATE,
      prompt: 'What is the theme of this chapter?',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.equal(seen.length - iRetryStart, 2, 'Invalid action from short list triggers one corrective retry');
    assert.ok(seen[iRetryStart + 1].prompt.includes('Previous action was not valid'), 'Retry explains why the action was invalid');
    assert.ok(seen[iRetryStart + 1].prompt.includes('Shell vocabulary'), 'Retry supplies full vocabulary');
    assert.ok(String(rRetry).includes('"verb":"tokens.tune"') && String(rRetry).includes('"size":21'), 'Corrected action from retry is accepted');

    // 8. When the corrective retry fails, keep the first answer and say only that the change could not be made
    mode = 'invalid-then-fail';
    const iRetryFail = seen.length;
    const rRetryFail = await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      allowRearrange: true,
      state: UI_STATE,
      prompt: 'What is the theme of this chapter?',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.equal(seen.length - iRetryFail, 2, 'Retry was attempted once');
    assert.ok(String(rRetryFail).includes('Here is what stands out in the opening.'), 'First answer is kept when retry fails');
    assert.ok(String(rRetryFail).includes('That change could not be made.'), 'Refusal notes only that the change could not be made');
    mode = 'plain';
  });

  await check('Suggestions and Work Asked surface rejected suggestions and stepped-back changes, and never leak withheld words', async () => {
    // 1. Suggestions prompt includes <rejected> with only the writer's open words (never instead or why)
    const iSug = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude',
      ask: 'Tighten the prose.',
      where: [{ n: 1 }],
    });
    assert.ok(seen[iSug].prompt.includes('<rejected>'), 'Suggestions includes <rejected> block');
    assert.ok(seen[iSug].prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost." was turned down.'), 'Suggestions lists turned-down writer words');
    assert.ok(!seen[iSug].prompt.includes('bothered to inspect the frozen North Sluice'), 'Suggestions never sends rejected instead');
    assert.ok(!seen[iSug].prompt.includes('Make Maren more confrontational'), 'Suggestions never sends rejected why');
    assert.ok(seen[iSug].prompt.includes('Do not repeat changes the author already rejected'), 'Suggestions warns not to repeat rejected edits');

    // 2. Work Asked direct edit -> Step back -> follow-up and fresh Ask note the turned-down writer words (never instead)
    mode = 'edit';
    const iWork = seen.length;
    const w1 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Make her hesitation sharper.',
      about: { n: 1 },
    })).asked.id);
    assert.ok(seen[iWork].prompt.includes('already rejected these changes'), 'Work Asked surfaces rejected suggestion');
    assert.ok(seen[iWork].prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost." was turned down.'), 'Work Asked names turned-down writer words');
    assert.ok(!seen[iWork].prompt.includes('bothered to inspect the frozen North Sluice'), 'Work Asked never sends rejected instead');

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
    assert.ok(seen[iFollow].prompt.includes('hesitated before saying'), 'Follow-up names writer words whose rewrite was taken back');
    assert.ok(!seen[iFollow].prompt.includes('held back'), 'Follow-up never sends rejected instead');

    // Fresh Studio Ask on chapter 1 also sees the stepped-back writer words (never instead)
    const iAskBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'How should I pace this beat?',
      anchor: { ref: `${MS}/01:3`, textId: `${MS}/01`, quote: 'She hesitated before saying Tomas Lind’s name.' },
    });
    assert.ok(seen[iAskBack].prompt.includes('A rewrite of "') && seen[iAskBack].prompt.includes('hesitated before saying') && seen[iAskBack].prompt.includes('was turned down (taken back by writer).'), 'Studio Ask surfaces recently stepped-back writer words');
    assert.ok(!seen[iAskBack].prompt.includes('held back'), 'Studio Ask never sends stepped-back instead');

    // 3. Privacy guard: if the original words are later put inside a %%comment%%, rejected notice stays OUT everywhere!
    const draftNow = await api('GET', `/api/manuscripts/${MS}/draft`);
    const commented = draftNow.texts['01'].text.replace(
      'Nobody checked the North Sluice after the frost.',
      '%%Nobody checked the North Sluice after the frost.%%'
    );
    await api('PUT', `/api/manuscripts/${MS}/draft`, {
      base: { '01': draftNow.texts['01'].rev, '02': draftNow.texts['02'].rev },
      order: [{ n: 1, title: 'The Sluice Hearing' }, { n: 2, title: 'The Cellar Key' }],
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
    assert.ok(!seen[iPrivAsk].prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost."'), 'Commented-out rejected suggestion stays out of Studio Ask');

    const iPrivSug = seen.length;
    await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
      agent: 'claude',
      ask: 'Tighten the prose.',
      where: [{ n: 1 }],
    });
    assert.ok(!seen[iPrivSug].prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost."'), 'Commented-out rejected suggestion stays out of Suggestions');

    const iPrivWork = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Tighten the opening.',
      about: { n: 1 },
    })).asked.id);
    assert.ok(!seen[iPrivWork].prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost."'), 'Commented-out rejected suggestion stays out of Work Asked');
  });

  await check('Rejected suggestions follow what you closed or left out', async () => {
    // Restore clean Chapter 1 text and seed three rejected suggestions whose `instead` carries:
    // (1) details from a left-out chapter (Chapter 2),
    // (2) a paraphrase of a closed/left-out note (Salt Account.md) in other words,
    // (3) a very short fact ("1914").
    const draftClean = await api('GET', `/api/manuscripts/${MS}/draft`);
    await api('PUT', `/api/manuscripts/${MS}/draft`, {
      base: { '01': draftClean.texts['01'].rev, '02': draftClean.texts['02'].rev },
      order: [{ n: 1, title: 'The Sluice Hearing' }, { n: 2, title: 'The Cellar Key' }],
      orderRev: draftClean.orderRev,
      texts: { '01': CH1_TEXT },
    });

    const noteRef = `note:${FOLDER}/Salt Account.md`;
    put(`manuscripts/${MS}/suggestions.json`, [
      {
        id: 's-0010',
        agent: 'claude',
        date: '2026-12-26T10:00:00.000Z',
        asked: 'Clarify the stakes.',
        chapter: 1,
        kind: 'clarity',
        before: 'kept both hands folded ',
        words: 'on the edge of the oak table.',
        after: '',
        instead: 'on the oak table while the brass key lay hidden beneath the coal bin in the cellar (CH2_REPL_MARKER).',
        why: 'Links back to the cellar key.',
        at: 35,
        state: 'left',
      },
      {
        id: 's-0011',
        agent: 'claude',
        date: '2026-12-26T10:05:00.000Z',
        asked: 'Add motive.',
        chapter: 1,
        kind: 'voice',
        before: 'measured at neap water. ',
        words: 'Nobody checked the North Sluice after the frost.',
        after: '”',
        instead: 'Nobody checked the North Sluice after the official took coin to bend the cold-month reading.',
        why: 'Paraphrases the bribe.',
        at: 102,
        state: 'left',
      },
      {
        id: 's-0012',
        agent: 'claude',
        date: '2026-12-26T10:10:00.000Z',
        asked: 'Specify year.',
        chapter: 1,
        kind: 'clarity',
        before: '',
        words: 'She hesitated before saying Tomas Lind’s name.',
        after: '',
        instead: 'She hesitated before saying Tomas Lind’s name, remembering 1914.',
        why: 'Year 1914.',
        at: 140,
        state: 'left',
      },
    ]);

    const runAllThreePaths = async (tag) => {
      const iAsk = seen.length;
      await api('POST', '/api/conversations', {
        agent: 'claude',
        model: 'sonnet',
        place: 'studio',
        prompt: 'How is this opening working?',
        anchor: { ref: `${MS}/01:1`, textId: `${MS}/01` },
      });
      const iSug = seen.length;
      await api('POST', `/api/manuscripts/${MS}/suggestions/ask`, {
        agent: 'claude',
        ask: 'Tighten the opening.',
        where: [{ n: 1 }],
      });
      const iWork = seen.length;
      await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
        agent: 'claude',
        ask: 'Tighten the opening.',
        about: { n: 1 },
      })).asked.id);
      return [
        [`${tag} (Studio Ask)`, seen[iAsk].prompt],
        [`${tag} (Suggestions)`, seen[iSug].prompt],
        [`${tag} (Work Asked)`, seen[iWork].prompt],
      ];
    };

    // Case 1: Left-out Chapter 2 — its repeated fact in `instead` never enters any of the three paths
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: `${MS}/02`, kind: 'chapter', label: 'The Cellar Key', leaveOut: true });
    for (const [label, prompt] of await runAllThreePaths('Case 1 left-out chapter')) {
      assert.ok(prompt.includes('A rewrite of "on the edge of the oak table." was turned down.'), `${label}: keeps writer open words`);
      assert.ok(!prompt.includes('CH2_REPL_MARKER'), `${label}: never sends instead repeating left-out chapter`);
      if (!label.includes('Work Asked')) assert.ok(!prompt.includes('coal bin'), `${label}: left-out chapter text stays out`);
      assert.ok(!prompt.includes('cellar key'), `${label}: never sends why`);
    }
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: `${MS}/02`, kind: 'chapter', label: 'The Cellar Key', leaveOut: false });

    // Case 2: Closed or left-out note paraphrased in other words — paraphrase never enters any of the three paths
    await api('POST', '/api/privacy/exclusions', { ref: noteRef, excluded: true });
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: noteRef, kind: 'note', label: 'Salt Account', leaveOut: true });
    for (const [label, prompt] of await runAllThreePaths('Case 2 paraphrased note')) {
      assert.ok(prompt.includes('A rewrite of "Nobody checked the North Sluice after the frost." was turned down.'), `${label}: keeps writer open words`);
      assert.ok(!prompt.includes('bend the cold-month reading'), `${label}: never sends paraphrased note in instead`);
      assert.ok(!prompt.includes('Paraphrases the bribe'), `${label}: never sends why`);
    }
    await api('POST', '/api/privacy/exclusions', { ref: noteRef, excluded: false });
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: noteRef, kind: 'note', label: 'Salt Account', leaveOut: false });

    // Case 3: Very short fact ("1914") in `instead` never enters any of the three paths
    for (const [label, prompt] of await runAllThreePaths('Case 3 short fact')) {
      assert.ok(prompt.includes('A rewrite of "She hesitated before saying Tomas Lind’s name." was turned down.'), `${label}: keeps writer open words`);
      assert.ok(!prompt.includes('1914'), `${label}: never sends short fact from instead or why`);
    }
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
