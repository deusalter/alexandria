import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';
import { loadArchive } from '../server/archive.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { validateDirectives } from '../server/vocab/validate.mjs';
import { buildArchiveRefIndex, loadArchiveRefIndex } from '../server/vocab/archive-index.mjs';
import {
  setAgentRunner,
  resetAgentRunner,
  keepArrangement,
  listKeptArrangements,
  getKeptArrangement,
  deleteKeptArrangement,
  listArrangements,
} from '../server/arrange.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'rearrange-replies.json');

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
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const raw = dataLines.join('\n');
    let data = raw;
    try { data = JSON.parse(raw); } catch {}
    events.push({ event, data });
  }
  return events;
}

async function copySeededSubset(destArchive) {
  const devArchive = path.join(APP_DIR, 'dev-archive');
  const wantedWorks = [
    'w-moby-dick',
    'w-phaedrus',
    'w-walden-and-on-the-duty-of-civil-disobedience',
    'w-frankenstein',
    'w-heart-of-darkness',
    'w-essays-by-ralph-waldo-emerson',
    'w-on-the-origin-of-species-by-means-of-natural-selection',
  ];
  await fs.mkdir(path.join(destArchive, 'books'), { recursive: true });
  for (const wid of wantedWorks) {
    const src = path.join(devArchive, 'books', wid);
    const dst = path.join(destArchive, 'books', wid);
    await fs.cp(src, dst, { recursive: true });
  }
  await createManuscript(destArchive, { title: 'Field Notes', kind: 'essay' });
  await saveManuscriptChapter(destArchive, 'ms-field-notes', 1, {
    title: 'Opening',
    text: 'An opening draft paragraph comparing solitude and expeditions.',
  });
  await createAnnotation(destArchive, {
    workId: 'w-walden-and-on-the-duty-of-civil-disobedience',
    textId: 't-walden-and-on-the-duty-of-civil-disobedience-2',
    block: '1',
    quote: 'I lived alone, in the woods',
    kind: 'note',
    note: 'Compare with Walton writing from St. Petersburgh.',
  });
}

async function postArrange(baseUrl, body) {
  const res = await fetch(`${baseUrl}/api/arrange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, events: parseSse(text) };
}

async function main() {
  const fixtures = JSON.parse(await fs.readFile(FIXTURE_PATH, 'utf8'));
  const tempArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-rearrange-verbs-'));
  let started = null;

  try {
    await copySeededSubset(tempArchive);
    const archiveIndex = await loadArchiveRefIndex(tempArchive);

    await check('All 5 recorded rearrange replies validate cleanly against real archive refs and quotes', () => {
      for (const [verbName, fx] of Object.entries(fixtures)) {
        const res = validateDirectives(fx.reply.do, {
          scope: 'shell',
          agent: fx.agent,
          archiveIndex,
        });
        assert.equal(res.refused.length, 0, `${verbName} had refusals: ${JSON.stringify(res.refused)}`);
        assert.equal(res.ok, true, `${verbName} returned ok=false`);
        assert.equal(res.valid.length, 1);
        assert.equal(res.valid[0].verb, verbName);
        assert.ok(res.valid[0].why.length > 0, `${verbName} must carry why`);
        assert.equal(res.valid[0].why, res.valid[0].reason);
      }
    });

    await check('passages.gather refuses nonexistent ref, misquoted substring, bad span, and < 2 surviving passages', () => {
      const badQuote = validateDirectives(
        [
          {
            verb: 'passages.gather',
            target: { surface: 'reader' },
            params: {
              title: 'Bad spread',
              passages: [
                {
                  ref: 't-walden-and-on-the-duty-of-civil-disobedience-2:1',
                  quote: 'this sentence does not exist in Walden',
                },
                {
                  ref: 't-frankenstein-1:4',
                  start: 10,
                  end: 5,
                },
                {
                  ref: 't-nonexistent-99:1',
                },
              ],
            },
            why: 'Try fabricated passages.',
          },
        ],
        { scope: 'shell', agent: 'claude', archiveIndex }
      );
      assert.equal(badQuote.valid.length, 0);
      assert.ok(badQuote.refused.some((r) => /exact substring/i.test(r.reason)));
      assert.ok(badQuote.refused.some((r) => /greater than start/i.test(r.reason)));
      assert.ok(badQuote.refused.some((r) => /does not exist/i.test(r.reason)));
    });

    await check('thread.follow enforces 3..24 stops and strips fabricated stop refs', () => {
      const tooFew = validateDirectives(
        [
          {
            verb: 'thread.follow',
            target: {},
            params: {
              title: 'Short thread',
              stops: [
                { ref: 't-moby-dick-pre-2:1', why: 'First stop.' },
                { ref: 't-frankenstein-1:3', why: 'Second stop.' },
              ],
            },
            why: 'Only two stops.',
          },
        ],
        { scope: 'shell', agent: 'antigravity', archiveIndex }
      );
      assert.equal(tooFew.valid.length, 0);
      assert.ok(tooFew.refused.length >= 1);

      const partialBad = validateDirectives(
        [
          {
            verb: 'thread.follow',
            target: {},
            params: {
              title: 'Four with one fake',
              stops: [
                { ref: 't-moby-dick-pre-2:1', why: 'One.' },
                { ref: 't-walden-and-on-the-duty-of-civil-disobedience-2:1', why: 'Two.' },
                { ref: 't-frankenstein-1:3', why: 'Three.' },
                { ref: 't-invented-book-1:1', why: 'Fake.' },
              ],
            },
            why: 'Keep the three real stops.',
          },
        ],
        { scope: 'shell', agent: 'antigravity', archiveIndex }
      );
      assert.equal(partialBad.valid.length, 1);
      assert.equal(partialBad.valid[0].params.stops.length, 3);
      assert.ok(partialBad.refused.some((r) => /does not exist/i.test(r.reason)));
    });

    await check('page.fold refuses unknown text and blocks belonging to another chapter', () => {
      const badText = validateDirectives(
        [
          {
            verb: 'page.fold',
            target: { surface: 'reader' },
            params: { text: 't-missing-1', keep: ['t-missing-1:1'] },
            why: 'Fold missing chapter.',
          },
        ],
        { scope: 'shell', agent: 'codex', archiveIndex }
      );
      assert.equal(badText.valid.length, 0);
      assert.ok(badText.refused.some((r) => /does not exist/i.test(r.reason)));

      const foreignBlock = validateDirectives(
        [
          {
            verb: 'page.fold',
            target: { surface: 'reader' },
            params: {
              text: 't-walden-and-on-the-duty-of-civil-disobedience-2',
              keep: [
                't-walden-and-on-the-duty-of-civil-disobedience-2:1',
                't-frankenstein-1:1',
              ],
            },
            why: 'Fold Walden with one foreign block.',
          },
        ],
        { scope: 'shell', agent: 'codex', archiveIndex }
      );
      assert.equal(foreignBlock.valid.length, 1);
      assert.deepEqual(foreignBlock.valid[0].params.keep, ['t-walden-and-on-the-duty-of-civil-disobedience-2:1']);
      assert.ok(foreignBlock.refused.some((r) => /t-frankenstein-1:1/.test(r.reason)));
    });

    await check('library.group refuses duplicate work ids across groups and nonexistent works', () => {
      const res = validateDirectives(
        [
          {
            verb: 'library.group',
            target: { surface: 'library' },
            params: {
              title: 'Mixed shelf',
              groups: [
                { name: 'Group A', ids: ['w-moby-dick', 'w-nonexistent'] },
                { name: 'Group B', ids: ['w-moby-dick', 'w-frankenstein'] },
              ],
            },
            why: 'Group shelf.',
          },
        ],
        { scope: 'shell', agent: 'codex', archiveIndex }
      );
      assert.equal(res.valid.length, 1);
      assert.deepEqual(res.valid[0].params.groups, [
        { name: 'Group A', ids: ['w-moby-dick'] },
        { name: 'Group B', ids: ['w-frankenstein'] },
      ]);
      assert.ok(res.refused.some((r) => /does not exist/i.test(r.reason)));
      assert.ok(res.refused.some((r) => /more than one group/i.test(r.reason)));
    });

    await check('desk.set refuses nonexistent chapter and strips nonexistent beside refs', () => {
      const badChapter = validateDirectives(
        [
          {
            verb: 'desk.set',
            target: { surface: 'studio' },
            params: { chapter: 'ms-ghost/01', beside: ['t-phaedrus-1:1'] },
            why: 'Open missing draft.',
          },
        ],
        { scope: 'shell', agent: 'claude', archiveIndex }
      );
      assert.equal(badChapter.valid.length, 0);
      assert.ok(badChapter.refused.some((r) => /does not exist/i.test(r.reason)));

      const mixedBeside = validateDirectives(
        [
          {
            verb: 'desk.set',
            target: { surface: 'studio' },
            params: { chapter: 'ms-field-notes/01', beside: ['a-001', 'a-999'] },
            why: 'Set desk with one real note and one fake.',
          },
        ],
        { scope: 'shell', agent: 'claude', archiveIndex }
      );
      assert.equal(mixedBeside.valid.length, 1);
      assert.deepEqual(mixedBeside.valid[0].params.beside, ['a-001']);
      assert.ok(mixedBeside.refused.some((r) => /a-999/.test(r.reason)));
    });

    // Live endpoint test with recorded replies and kept arrangement persistence.
    started = await startServer({ archiveDir: tempArchive, port: 0, host: '127.0.0.1' });
    const baseUrl = `http://${started.host}:${started.port}`;

    await check('POST /api/arrange verifies archive refs, retries on fabricated ref, and saves plain files', async () => {
      const fx = fixtures['passages.gather'];
      let attempts = 0;
      setAgentRunner(async ({ attempt, prompt }) => {
        attempts = attempt;
        if (attempt === 1) {
          return JSON.stringify({
            say: 'Gathering two passages.',
            do: [
              {
                verb: 'passages.gather',
                target: { surface: 'reader' },
                params: {
                  title: 'Invented',
                  passages: [{ ref: 't-fake-1:1' }, { ref: 't-fake-2:1' }],
                },
                why: 'Bad refs.',
              },
            ],
          });
        }
        assert.match(prompt, /does not exist/i);
        return JSON.stringify(fx.reply);
      });

      const res = await postArrange(baseUrl, {
        agent: fx.agent,
        request: fx.request,
        place: fx.place,
      });
      assert.equal(res.status, 200);
      assert.equal(attempts, 2);
      const done = res.events.find((e) => e.event === 'done')?.data;
      assert.ok(done, 'Expected done SSE event');
      assert.equal(done.do.length, 1);
      assert.equal(done.do[0].verb, 'passages.gather');
      assert.equal(done.do[0].why, fx.reply.do[0].why);

      const history = await listArrangements(tempArchive);
      assert.equal(history.length, 1);
      assert.equal(history[0].id, done.id);

      // Keep arrangement by name, read back, and delete to trash.
      const kept = await keepArrangement(tempArchive, {
        name: 'Solitude and Departure',
        agent: fx.agent,
        say: done.say,
        do: done.do,
        arrangementId: done.id,
        place: fx.place,
      });
      assert.equal(kept.slug, 'solitude-and-departure');
      const loaded = await getKeptArrangement(tempArchive, 'Solitude and Departure');
      assert.equal(loaded.do[0].verb, 'passages.gather');

      const allKept = await listKeptArrangements(tempArchive);
      assert.equal(allKept.length, 1);

      const del = await deleteKeptArrangement(tempArchive, 'Solitude and Departure');
      assert.equal(del.ok, true);
      const trashed = JSON.parse(await fs.readFile(del.trashPath, 'utf8'));
      assert.equal(trashed.arrangement.name, 'Solitude and Departure');
      assert.equal((await listKeptArrangements(tempArchive)).length, 0);
    });

    await check('buildArchiveRefIndex handles an empty archive cleanly', () => {
      const idx = buildArchiveRefIndex({ works: [], texts: [], manuscripts: [], annotations: [], memories: [] });
      assert.equal(idx.has('w-anything'), false);
      assert.equal(idx.checkSpan('t-anything:1').ok, false);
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
