import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { GRAPH_IDS, loadAllVocabs, validateDirectives } from '../server/vocab/validate.mjs';
import { setAgentRunner, resetAgentRunner, buildArrangePrompt } from '../server/arrange.mjs';

const EXPECTED_VOCABS = ['shell', 'atlas', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];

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

function parseSse(text) {
  const events = [];
  const blocks = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n\n')
    .map((b) => b.trim())
    .filter(Boolean);

  for (const block of blocks) {
    let event = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }
    const rawData = dataLines.join('\n');
    let data = rawData;
    try {
      data = JSON.parse(rawData);
    } catch {
      // Keep raw string if not JSON.
    }
    events.push({ event, data });
  }
  return events;
}

async function postArrangeSse(baseUrl, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Alexandria-Token'] = token;
  const res = await fetch(`${baseUrl}/api/arrange`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';
  return {
    status: res.status,
    contentType,
    text,
    events: parseSse(text),
  };
}

async function readArrangementFile(archiveDir, id) {
  const filePath = path.join(archiveDir, 'arrangements', `${id}.json`);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function listArrangementFiles(archiveDir) {
  const dir = path.join(archiveDir, 'arrangements');
  try {
    const entries = await fs.readdir(dir);
    return entries.filter((f) => /^arr-\d+\.json$/.test(f)).sort();
  } catch {
    return [];
  }
}

async function main() {
  // 1. Vocab loading & worked examples
  await check('Vocab loading: all 7 vocabs load with non-empty verbs and >= 2 examples', () => {
    const vocabs = loadAllVocabs();
    assert.deepEqual(Object.keys(vocabs).sort(), [...EXPECTED_VOCABS].sort());
    for (const id of EXPECTED_VOCABS) {
      const vocab = vocabs[id];
      assert.ok(vocab && typeof vocab === 'object', `Vocab "${id}" failed to load`);
      assert.equal(vocab.id, id, `Vocab "${id}" has mismatched id "${vocab.id}"`);
      assert.ok(
        vocab.verbs && typeof vocab.verbs === 'object' && Object.keys(vocab.verbs).length > 0,
        `Vocab "${id}" has empty verbs`
      );
      assert.ok(
        Array.isArray(vocab.examples) && vocab.examples.length >= 2,
        `Vocab "${id}" must have at least 2 examples (found ${vocab.examples?.length ?? 0})`
      );
    }
  });

  await check('Vocab worked examples: every example across all 7 vocabs validates cleanly', () => {
    const vocabs = loadAllVocabs();
    for (const id of EXPECTED_VOCABS) {
      const vocab = vocabs[id];
      const scope = id === 'shell' ? 'shell' : 'graph';
      const graph = id === 'shell' ? null : id;
      for (let i = 0; i < vocab.examples.length; i++) {
        const ex = vocab.examples[i];
        assert.ok(
          Array.isArray(ex.do) && ex.do.length > 0,
          `${id} example #${i} ("${ex.name}") has empty do array`
        );
        const res = validateDirectives(ex.do, { scope, graph, agent: ex.agent });
        assert.equal(
          res.refused.length,
          0,
          `${id} example "${ex.name}" had refusals: ${JSON.stringify(res.refused)}`
        );
        assert.equal(res.ok, true, `${id} example "${ex.name}" returned ok=false`);
        assert.equal(
          res.valid.length,
          ex.do.length,
          `${id} example "${ex.name}" dropped directives (${res.valid.length}/${ex.do.length})`
        );
      }
    }
  });

  // 2. Validator — out-of-range values removed
  await check('Validator: tokens.tune strips out-of-range size and keeps valid warmth', () => {
    const res = validateDirectives(
      [
        {
          verb: 'tokens.tune',
          target: { surface: 'reader' },
          params: { size: 10, warmth: 0.5 },
          reason: 'Adjust text size and warmth.',
        },
      ],
      { scope: 'shell', agent: 'claude' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 1);
    assert.deepEqual(res.valid[0].params, { warmth: 0.5 });
    assert.equal(res.refused.length, 1);
    assert.equal(res.refused[0].verb, 'tokens.tune');
    assert.equal(res.refused[0].param, 'size');
    assert.equal(res.refused[0].value, 10);
    assert.match(res.refused[0].reason, /range/i);
  });

  await check('Validator: tokens.tune with only out-of-range size removes entire directive', () => {
    const res = validateDirectives(
      [
        {
          verb: 'tokens.tune',
          target: {},
          params: { size: 99 },
          reason: 'Huge type.',
        },
      ],
      { scope: 'shell', agent: 'claude' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 0);
    assert.equal(res.refused.length, 1);
    assert.equal(res.refused[0].verb, 'tokens.tune');
    assert.equal(res.refused[0].param, 'size');
    assert.equal(res.refused[0].value, 99);
    assert.match(res.refused[0].reason, /range/i);
  });

  await check('Validator: celestial light strips out-of-range exposure and keeps valid bloom', () => {
    const res = validateDirectives(
      [
        {
          verb: 'light',
          target: null,
          params: { exposure: 9.9, bloom: 0.6 },
          reason: 'Brighter twilight.',
        },
      ],
      { scope: 'graph', graph: 'celestial', agent: 'antigravity' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 1);
    assert.deepEqual(res.valid[0].params, { bloom: 0.6 });
    assert.equal(res.refused.length, 1);
    assert.equal(res.refused[0].verb, 'light');
    assert.equal(res.refused[0].param, 'exposure');
    assert.equal(res.refused[0].value, 9.9);
    assert.match(res.refused[0].reason, /range/i);
  });

  // 3. Validator — unknown verb & forbidden patterns refused
  await check('Validator: unknown shell verb foo.bar is refused', () => {
    const res = validateDirectives(
      [{ verb: 'foo.bar', target: {}, params: {}, reason: 'Nonexistent.' }],
      { scope: 'shell', agent: 'codex' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 0);
    assert.equal(res.refused.length, 1);
    assert.equal(res.refused[0].verb, 'foo.bar');
    assert.match(res.refused[0].reason, /unknown verb/i);
  });

  await check('Validator: forbidden shell verbs and regions refused (text.edit, marks, provenance, notes.left, glosses.hidden)', () => {
    const res = validateDirectives(
      [
        { verb: 'text.edit', target: {}, params: { text: 'rewritten' }, reason: 'Edit prose.' },
        { verb: 'layout.arrange', target: { region: 'marks' }, params: { state: 'folded' }, reason: 'Hide marks.' },
        { verb: 'layout.arrange', target: { region: 'provenance' }, params: { state: 'folded' }, reason: 'Hide provenance.' },
        { verb: 'layout.arrange', target: { region: 'notes' }, params: { place: 'left' }, reason: 'Move notes left.' },
        { verb: 'layout.arrange', target: { region: 'glosses' }, params: { state: 'hidden' }, reason: 'Hide glosses.' },
      ],
      { scope: 'shell', agent: 'claude' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 0);
    assert.equal(res.refused.length, 5);
    assert.match(res.refused[0].reason, /never changed/i);
    assert.match(res.refused[1].reason, /provenance/i);
    assert.match(res.refused[2].reason, /provenance/i);
    assert.match(res.refused[3].reason, /left/i);
    assert.match(res.refused[4].reason, /never hidden/i);
  });

  await check('Validator: unknown and forbidden graph verbs refused (celestial teleport, cloisonne promote, planet raise, hideLabels)', () => {
    const rTeleport = validateDirectives(
      [{ verb: 'teleport', target: null, params: {}, reason: 'Jump.' }],
      { scope: 'graph', graph: 'celestial', agent: 'antigravity' }
    );
    assert.equal(rTeleport.valid.length, 0);
    assert.equal(rTeleport.refused.length, 1);
    assert.match(rTeleport.refused[0].reason, /unknown verb/i);

    const rPromote = validateDirectives(
      [{ verb: 'promote', target: { motif: 'Whiteness' }, params: {}, reason: 'Enlarge pane.' }],
      { scope: 'graph', graph: 'cloisonne', agent: 'codex' }
    );
    assert.equal(rPromote.valid.length, 0);
    assert.equal(rPromote.refused.length, 1);
    assert.ok(rPromote.refused[0].reason.length > 0);

    const rRaise = validateDirectives(
      [{ verb: 'raise', target: { massif: 'Whiteness' }, params: {}, reason: 'Raise landmass.' }],
      { scope: 'graph', graph: 'planet', agent: 'claude' }
    );
    assert.equal(rRaise.valid.length, 0);
    assert.equal(rRaise.refused.length, 1);
    assert.ok(rRaise.refused[0].reason.length > 0);

    const rHideLabels = validateDirectives(
      [{ verb: 'hideLabels', target: null, params: {}, reason: 'Hide labels.' }],
      { scope: 'graph', graph: 'celestial', agent: 'codex' }
    );
    assert.equal(rHideLabels.valid.length, 0);
    assert.equal(rHideLabels.refused.length, 1);
    assert.match(rHideLabels.refused[0].reason, /label/i);
  });

  await check('Validator: theme.switch refuses invalid theme and unsupported light condition', () => {
    const badTheme = validateDirectives(
      [{ verb: 'theme.switch', target: {}, params: { theme: 'nonexistent' }, reason: 'Try bogus theme.' }],
      { scope: 'shell', agent: 'claude' }
    );
    assert.equal(badTheme.ok, false);
    assert.equal(badTheme.valid.length, 0);
    assert.ok(badTheme.refused.some((r) => r.param === 'theme' && /unknown theme/i.test(r.reason)));

    const badLight = validateDirectives(
      [{ verb: 'theme.switch', target: {}, params: { theme: 'mordant', light: 'twilight' }, reason: 'Try bogus light.' }],
      { scope: 'shell', agent: 'claude' }
    );
    assert.equal(badLight.ok, false);
    assert.ok(badLight.refused.some((r) => r.param === 'light' && /twilight/i.test(r.reason)));
    assert.equal(badLight.valid.length, 1);
    assert.deepEqual(badLight.valid[0].params, { theme: 'mordant' });
  });

  await check('Validator: recursive graph.direct keeps valid inner directives and refuses invalid ones', () => {
    const res = validateDirectives(
      [
        {
          verb: 'graph.direct',
          target: { graph: 'celestial' },
          params: {
            lookName: 'Twilight folio',
            list: [
              {
                verb: 'ink',
                target: null,
                params: { condition: 'night', tint: 'boreal', depth: 0.7 },
                reason: 'Set boreal night sky.',
              },
              {
                verb: 'light',
                target: null,
                params: { exposure: 4.5, bloom: 0.8 },
                reason: 'Bloom with out-of-range exposure.',
              },
              {
                verb: 'teleport',
                target: null,
                params: {},
                reason: 'Unknown verb.',
              },
              {
                verb: 'hideLabels',
                target: null,
                params: {},
                reason: 'Forbidden verb.',
              },
            ],
          },
          reason: 'Direct celestial atlas.',
        },
      ],
      { scope: 'shell', agent: 'antigravity' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.valid.length, 1);
    assert.equal(res.valid[0].verb, 'graph.direct');
    assert.deepEqual(res.valid[0].target, { graph: 'celestial' });
    assert.equal(res.valid[0].params.lookName, 'Twilight folio');
    assert.equal(res.valid[0].params.list.length, 2);
    assert.equal(res.valid[0].params.list[0].verb, 'ink');
    assert.equal(res.valid[0].params.list[1].verb, 'light');
    assert.deepEqual(res.valid[0].params.list[1].params, { bloom: 0.8 });

    assert.equal(res.refused.length, 3);
    assert.ok(res.refused.some((r) => /exposure/i.test(r.reason) && /range/i.test(r.reason)));
    assert.ok(res.refused.some((r) => /teleport/i.test(r.reason)));
    assert.ok(res.refused.some((r) => /label/i.test(r.reason)));
  });

  // Endpoint tests against a live server on a fresh temp archive with port: 0
  const tempArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-arrange-test-'));
  let started = null;

  try {
    started = await startServer({ archiveDir: tempArchive, port: 0, host: '127.0.0.1' });
    const baseUrl = `http://${started.host}:${started.port}`;

    // 4. Endpoint POST /api/arrange — valid reply
    await check('POST /api/arrange: valid reply streams SSE progress + done and saves arr-01.json', async () => {
      const replyObj = {
        say: 'Warmed the page and quieted the chrome for evening reading.',
        do: [
          {
            verb: 'tokens.tune',
            target: { surface: 'reader' },
            params: { warmth: 0.6, leading: 1.7 },
            reason: 'Warmer page with generous leading.',
          },
          {
            verb: 'layout.arrange',
            target: { region: 'chrome' },
            params: { state: 'quiet' },
            reason: 'Quiet top navigation.',
          },
        ],
      };
      const rawReply = JSON.stringify(replyObj);
      setAgentRunner(async ({ agent, attempt }) => {
        assert.equal(agent, 'claude');
        assert.equal(attempt, 1);
        return rawReply;
      });

      const res = await postArrangeSse(baseUrl, {
        agent: 'claude',
        request: 'Make this comfortable for late night reading.',
        place: 'reader',
        state: { theme: 'mordant', light: 'night' },
      }, started.token);

      assert.equal(res.status, 200);
      assert.match(res.contentType, /text\/event-stream/i);

      const progressEvents = res.events.filter((e) => e.event === 'progress');
      const doneEvents = res.events.filter((e) => e.event === 'done');
      assert.ok(progressEvents.length >= 2, `Expected >= 2 progress events, got ${progressEvents.length}`);
      assert.equal(doneEvents.length, 1, `Expected 1 done event, got ${doneEvents.length}`);

      const done = doneEvents[0].data;
      assert.equal(done.id, 'arr-01');
      assert.equal(done.say, replyObj.say);
      assert.equal(done.do.length, 2);
      assert.deepEqual(done.refused, []);
      assert.equal(done.agent, 'claude');
      assert.equal(typeof done.ms, 'number');
      assert.ok(done.ms >= 0);

      const saved = await readArrangementFile(tempArchive, 'arr-01');
      assert.equal(saved.id, 'arr-01');
      assert.equal(saved.request, 'Make this comfortable for late night reading.');
      assert.equal(saved.agent, 'claude');
      assert.equal(saved.raw, rawReply);
      assert.equal(saved.say, replyObj.say);
      assert.equal(saved.do.length, 2);
      assert.deepEqual(saved.refused, []);
    });

    // 5. Endpoint POST /api/arrange — invalid JSON then valid (1 retry)
    await check('POST /api/arrange: invalid JSON triggers 1 retry with error in prompt and succeeds', async () => {
      const seenAttempts = [];
      const seenPrompts = [];
      const validReply = JSON.stringify({
        say: 'Ordered the shelves by most marked.',
        do: [
          {
            verb: 'library.order',
            target: { surface: 'library' },
            params: { by: 'marked' },
            reason: 'Bring the most annotated books first.',
          },
        ],
      });

      setAgentRunner(async ({ attempt, prompt }) => {
        seenAttempts.push(attempt);
        seenPrompts.push(prompt);
        if (attempt === 1) {
          return 'I would gladly order your library shelves by most marked works.';
        }
        return validReply;
      });

      const res = await postArrangeSse(baseUrl, {
        agent: 'codex',
        request: 'Order the shelves by most marked.',
        place: 'library',
      }, started.token);

      assert.equal(res.status, 200);
      assert.deepEqual(seenAttempts, [1, 2]);
      assert.equal(seenPrompts.length, 2);
      assert.match(seenPrompts[1], /Previous Reply Failed/i);
      assert.match(seenPrompts[1], /not valid JSON/i);

      const progressStages = res.events
        .filter((e) => e.event === 'progress')
        .map((e) => e.data?.stage);
      assert.ok(progressStages.includes('retrying'), `Expected retrying stage in ${JSON.stringify(progressStages)}`);

      const doneEvents = res.events.filter((e) => e.event === 'done');
      assert.equal(doneEvents.length, 1);
      const done = doneEvents[0].data;
      assert.equal(done.do.length, 1);
      assert.equal(done.do[0].verb, 'library.order');
      assert.deepEqual(done.refused, []);

      const saved = await readArrangementFile(tempArchive, done.id);
      assert.equal(saved.attempts, 2);
      assert.equal(saved.agent, 'codex');
      assert.equal(saved.do.length, 1);
    });

    // 6. Endpoint POST /api/arrange — out-of-range values removed & unknown verb refused in reply
    await check('POST /api/arrange: strips out-of-range params and refuses unknown verbs in done and saved record', async () => {
      const mixedReply = JSON.stringify({
        say: 'Quieted the chrome and warmed the page.',
        do: [
          {
            verb: 'layout.arrange',
            target: { region: 'chrome' },
            params: { state: 'quiet' },
            reason: 'Quiet navigation.',
          },
          {
            verb: 'tokens.tune',
            target: { surface: 'reader' },
            params: { size: 10, warmth: 0.4 },
            reason: 'Smaller type and warmer paper.',
          },
          {
            verb: 'foo.bar',
            target: {},
            params: {},
            reason: 'Invented verb.',
          },
        ],
      });

      setAgentRunner(async () => mixedReply);

      const res = await postArrangeSse(baseUrl, {
        agent: 'claude',
        request: 'Warm the page and quiet the chrome.',
        place: 'reader',
      }, started.token);

      assert.equal(res.status, 200);
      const doneEvents = res.events.filter((e) => e.event === 'done');
      assert.equal(doneEvents.length, 1);
      const done = doneEvents[0].data;

      assert.equal(done.do.length, 2);
      assert.equal(done.do[0].verb, 'layout.arrange');
      assert.equal(done.do[1].verb, 'tokens.tune');
      assert.deepEqual(done.do[1].params, { warmth: 0.4 });

      assert.equal(done.refused.length, 2);
      assert.ok(done.refused.some((r) => r.verb === 'tokens.tune' && r.param === 'size' && /range/i.test(r.reason)));
      assert.ok(done.refused.some((r) => r.verb === 'foo.bar' && /unknown verb/i.test(r.reason)));

      const saved = await readArrangementFile(tempArchive, done.id);
      assert.equal(saved.do.length, 2);
      assert.deepEqual(saved.do[1].params, { warmth: 0.4 });
      assert.deepEqual(saved.refused, done.refused);
    });

    // 7. Endpoint POST /api/arrange — graph place (celestial)
    await check('POST /api/arrange: graph place includes celestial vocab, returns scope=graph, strips invalid graph verb/param', async () => {
      let capturedPrompt = '';
      const graphReply = JSON.stringify({
        say: 'Shifted the atlas to nocturnal boreal ink with gentle bloom.',
        do: [
          {
            verb: 'ink',
            target: null,
            params: { condition: 'night', tint: 'boreal', depth: 0.75 },
            reason: 'Boreal twilight plate.',
          },
          {
            verb: 'light',
            target: null,
            params: { exposure: 9.9, bloom: 0.65 },
            reason: 'Over-bright exposure with soft bloom.',
          },
          {
            verb: 'teleport',
            target: null,
            params: {},
            reason: 'Invalid graph verb.',
          },
        ],
      });

      setAgentRunner(async ({ prompt }) => {
        capturedPrompt = prompt;
        return graphReply;
      });

      const res = await postArrangeSse(baseUrl, {
        agent: 'antigravity',
        request: 'Make the sky a boreal twilight plate with soft bloom.',
        place: 'graph',
        graph: 'celestial',
        state: { condition: 'night', motifs: ['Whiteness', 'Salt'] },
      }, started.token);

      assert.equal(res.status, 200);
      assert.match(capturedPrompt, /Graph Vocabulary \(celestial\)/);
      assert.match(capturedPrompt, /Uranographia/);

      const doneEvents = res.events.filter((e) => e.event === 'done');
      assert.equal(doneEvents.length, 1);
      const done = doneEvents[0].data;

      assert.equal(done.scope, 'graph');
      assert.equal(done.graph, 'celestial');
      assert.equal(done.do.length, 2);
      assert.equal(done.do[0].verb, 'ink');
      assert.equal(done.do[1].verb, 'light');
      assert.deepEqual(done.do[1].params, { bloom: 0.65 });

      assert.equal(done.refused.length, 2);
      assert.ok(done.refused.some((r) => r.verb === 'light' && r.param === 'exposure' && /range/i.test(r.reason)));
      assert.ok(done.refused.some((r) => r.verb === 'teleport' && /unknown verb/i.test(r.reason)));

      const saved = await readArrangementFile(tempArchive, done.id);
      assert.equal(saved.scope, 'graph');
      assert.equal(saved.graph, 'celestial');
      assert.deepEqual(saved.refused, done.refused);
    });

    await check('Vocab files contain no sample persona, place, or sample motif leaks', async () => {
      const vocabs = loadAllVocabs();
      const forbiddenRe = /\b(ines|varley|leith|fife|forth|scottish|tobias|wanda|kirsty|fifteen\s+years|unlit\s+coast|whiteness|m-whiteness|blank\s+on\s+the\s+map)\b/i;
      for (const [id, vocab] of Object.entries(vocabs)) {
        const serialized = JSON.stringify(vocab);
        const m = serialized.match(forbiddenRe);
        assert.equal(m, null, `Vocab "${id}" still contains sample reference "${m?.[0]}"`);
      }
    });

    await check('buildArrangePrompt substitutes real state motifs, includes placeholder rule, and stays under 20 KB', async () => {
      const vocabs = loadAllVocabs();
      const liveState = {
        theme: 'mordant',
        light: 'day',
        motifs: ['Leaves of Grass', 'Moby-Dick', 'The Divine Comedy', 'Frankenstein', 'Walden'],
      };
      for (const gid of GRAPH_IDS) {
        const prompt = buildArrangePrompt({
          agent: 'antigravity',
          request: 'make this look like a winter night',
          place: 'graph',
          graph: gid,
          state: liveState,
          vocab: vocabs[gid],
          shellVocab: vocabs.shell,
        });
        assert.ok(prompt.length < 20_000, `Prompt for ${gid} exceeded 20 KB (${prompt.length})`);
        assert.match(prompt, /Names in the vocabulary examples are placeholders/i);
        assert.ok(!prompt.includes('Cluster A'), `Placeholder "Cluster A" was not substituted for ${gid}`);
        assert.ok(prompt.includes('Leaves of Grass'), `Real motif not substituted in ${gid} prompt`);
      }
    });

    await check('Validator refuses target motif not in live state.motifs and accepts real motifs', async () => {
      const state = { motifs: ['Leaves of Grass', 'Moby-Dick', 'Frankenstein'] };
      const res = validateDirectives(
        [
          { verb: 'promote', target: { motif: 'Frankenstein' }, params: { others: 0.4 }, reason: 'Real book.' },
          { verb: 'promote', target: { motif: 'Whiteness' }, params: { others: 0.4 }, reason: 'Invented motif.' },
          { verb: 'fold', target: { motifs: ['Moby-Dick', 'Nonexistent Cluster'] }, params: { to: 0.15 }, reason: 'Mixed list.' },
        ],
        { scope: 'graph', graph: 'celestial', agent: 'claude', state }
      );
      assert.equal(res.valid.length, 1, `Expected 1 valid directive, got ${res.valid.length}`);
      assert.equal(res.valid[0].target.motif, 'Frankenstein');
      assert.equal(res.refused.length, 2, `Expected 2 refused directives, got ${res.refused.length}`);
      assert.ok(res.refused.some((r) => r.verb === 'promote' && /live graph state/i.test(r.reason)));
      assert.ok(res.refused.some((r) => r.verb === 'fold' && /Nonexistent Cluster/i.test(r.reason)));
    });

    // 8. Double invalid JSON emits SSE error + saves failed record; invalid body returns HTTP 400
    await check('POST /api/arrange: double invalid JSON emits SSE error and saves failed record', async () => {
      const beforeFiles = new Set(await listArrangementFiles(tempArchive));
      let calls = 0;

      setAgentRunner(async ({ attempt }) => {
        calls += 1;
        return `Still not JSON on attempt ${attempt}.`;
      });

      const res = await postArrangeSse(baseUrl, {
        agent: 'claude',
        request: 'Tidy the reading view.',
        place: 'reader',
      }, started.token);

      assert.equal(res.status, 200);
      assert.equal(calls, 2);

      const errorEvents = res.events.filter((e) => e.event === 'error');
      const doneEvents = res.events.filter((e) => e.event === 'done');
      assert.equal(doneEvents.length, 0, 'Should not emit done event on double invalid JSON');
      assert.equal(errorEvents.length, 1, `Expected 1 error event, got ${errorEvents.length}`);
      assert.equal(errorEvents[0].data?.message, 'Claude Code gave no answer that can be read. Try again.');

      const afterFiles = await listArrangementFiles(tempArchive);
      const newFiles = afterFiles.filter((f) => !beforeFiles.has(f));
      assert.equal(newFiles.length, 1, `Expected 1 new saved record, got ${JSON.stringify(newFiles)}`);

      const failedId = newFiles[0].replace(/\.json$/, '');
      const saved = await readArrangementFile(tempArchive, failedId);
      assert.equal(saved.attempts, 2);
      assert.deepEqual(saved.do, []);
      assert.ok(typeof saved.error === 'string' && saved.error.length > 0, 'Saved failed record should include error');
    });

    await check('POST /api/arrange: invalid request bodies return HTTP 400', async () => {
      const auth = { 'X-Alexandria-Token': started.token };
      // Unknown agent
      const badAgent = await fetch(`${baseUrl}/api/arrange`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'mystery-bot', request: 'Hello' }),
      });
      assert.equal(badAgent.status, 400);
      const badAgentJson = await badAgent.json();
      assert.match(badAgentJson.error || '', /agent/i);

      // Empty request
      const emptyReq = await fetch(`${baseUrl}/api/arrange`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: 'claude', request: '   ' }),
      });
      assert.equal(emptyReq.status, 400);
      const emptyReqJson = await emptyReq.json();
      assert.match(emptyReqJson.error || '', /request/i);

      // Malformed JSON
      const malformed = await fetch(`${baseUrl}/api/arrange`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: '{not valid json',
      });
      assert.equal(malformed.status, 400);
      const malformedJson = await malformed.json();
      assert.match(malformedJson.error || '', /json/i);
    });
  } finally {
    resetAgentRunner();
    if (started && typeof started.close === 'function') {
      await started.close().catch(() => {});
    }
    await fs.rm(tempArchive, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  resetAgentRunner();
  console.log(`failed: ${Math.max(1, failed)}`);
  process.exit(1);
});
