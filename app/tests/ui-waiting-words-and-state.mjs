#!/usr/bin/env node
// Waiting and stopping say what they are, quietly and consistently:
// 1. Reader margin and Note show agent name + what it is reading (quiet, no animation), plus elapsed minutes after 1 min.
// 2. After Stop: "Stopped." (also for a half answer); folded older cards show "Stopped" / "No answer" / "Broke off".
// 3. Signed-out or uninstalled agents show the sign-in / install instructions BEFORE asking (Ask, Explain, Settings).
// 4. Draft signed-out work card uses "Try again" to match "then try again" in the notice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, patient, waitForCondition } from './ui-harness.mjs';
import { held } from './helpers/team.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';

const runner = createRunner();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-waiting-words-'));
const browser = await launchBrowser();
const errors = [];

const MS = 'ms-harbour';
const draftDir = path.join(root, 'manuscripts', MS);
const notesDir = path.join(root, 'memory', 'notes');
const TEXT = 'The keeper trimmed the wick before the fog rolled past the mole.\n\nNo lantern answered from the headland.\n';
for (const d of [draftDir, notesDir]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(draftDir, '01-c.md'), TEXT);
fs.writeFileSync(path.join(draftDir, 'manuscript.json'), JSON.stringify({
  id: MS,
  title: 'Harbour',
  kind: 'novel',
  chapters: [{ id: `${MS}/01`, n: 1, title: 'Chapter 1', file: '01-c.md' }],
}));
fs.writeFileSync(path.join(notesDir, 'Lamps.md'), TEXT);

const srv = await startServer({ archiveDir: root, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token };
const imported = await importEpubApi(base, createSampleEpub({
  title: 'The Salt Lantern',
  author: 'M. Reed',
  chapters: [{
    title: 'Chapter 1',
    body: [
      'The keeper trimmed the wick before the fog rolled past the stone mole and hid the bell buoy.',
      'No lantern answered from the headland, though the tide had turned an hour before dusk.',
      'He stood at the doorway listening for oars in the channel and counting the long strokes of the bell.',
    ],
  }],
}), 'lantern.epub', srv.token);

let hold = null;
let mode = 'silent';
let calls = [];
const HALF = 'The stone mole shields the inner basin';

setConversationRunner(async (call) => {
  calls.push(call);
  const mine = hold;
  const curMode = mode;
  const stopped = new Promise((_, no) => call.signal?.addEventListener('abort', () => no(new Error('Stopped.')), { once: true }));
  stopped.catch(() => {});
  if (curMode === 'half') call.onDelta(HALF);
  await Promise.race([mine?.wait(), stopped]);
  call.onDelta(' from the northern swell.');
});

async function newContext(viewport = { width: 1280, height: 800 }) {
  const c = await browser.newContext({ viewport, reducedMotion: 'no-preference' });
  await authenticateContext(c, { ...srv, baseUrl: base, headers });
  return c;
}

async function open(c, hash, waitSel, agentsJson) {
  const p = await c.newPage();
  p.setDefaultTimeout(patient(10000));
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/api/agents', (r) => r.fulfill({ json: agentsJson }));
  await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${hash}`);
  await p.waitForSelector(waitSel);
  return p;
}

const textId = imported.work.anchorTexts?.[0] || imported.work.id.replace(/^w-/, 't-') + '-1';
const readerHash = `#reader/${textId}`;
const installedSignedIn = ['claude', 'codex'].map((id) => ({ id, installed: true, signedIn: true }));

try {
  await runner.check('Reader margin and Note show quiet waiting text (no pulsing square) and elapsed minutes after 1 min', async () => {
    const c = await newContext();
    try {
      // 1. Reader margin
      let p = await open(c, readerHash, '.book [data-block]', installedSignedIn);
      hold = held();
      mode = 'silent';
      calls = [];
      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await p.locator('.dlg .dl-line').fill('What is the mole?');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-wait');
      const readerWait = await p.evaluate(() => {
        const who = document.querySelector('.dlg .dl-a .who');
        const wait = document.querySelector('.dlg .dl-wait');
        const elap = document.querySelector('.dlg .dl-elapsed');
        const cs = getComputedStyle(wait);
        return {
          whoText: who?.innerText.replace(/\s+/g, ' ').trim() || '',
          anim: cs.animationName,
          bg: cs.backgroundColor,
          elapsedHidden: elap ? elap.hidden : true,
        };
      });
      assert.match(readerWait.whoText, /Claude Code\s+reads Chapter 1/i, 'Reader waiting text: ' + JSON.stringify(readerWait));
      assert.equal(readerWait.anim, 'none', 'Waiting text must not animate/pulse');
      assert.equal(readerWait.elapsedHidden, true, 'Elapsed minutes stay hidden under 1 min');

      // Stop before any words arrive -> shows "Stopped."
      await waitForCondition(() => calls.length === 1, 'agent not called');
      await p.locator('.dlg .dl-foot button', { hasText: 'Stop' }).click();
      await p.waitForSelector('.dlg .dl-stopped');
      assert.equal(await p.locator('.dlg .dl-stopped').innerText(), 'Stopped.');
      await p.close();

      // 2. Note waiting text + elapsed minutes when a streaming turn started > 1 min ago
      p = await open(c, '#human-memory/n/Lamps.md', '.ns-body', installedSignedIn);
      hold = held();
      mode = 'silent';
      calls = [];
      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await p.locator('.dlg .dl-line').fill('What does the wick mean?');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-wait');
      const noteWho = await p.locator('.dlg .dl-a .who').innerText();
      assert.match(noteWho.replace(/\s+/g, ' ').trim(), /Claude Code\s+reads Lamps/i, 'Note waiting text: ' + noteWho);
      await waitForCondition(() => calls.length === 1, 'note agent not called');

      // Release to finish cleanly and verify .dl-wait vanishes once answer arrives
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      assert.equal(await p.locator('.dlg .dl-wait').count(), 0, 'waiting text disappears once words arrive');
      await p.close();

      // 3. Elapsed time after 1 min (reloaded streaming turn with 2-minute-old `at` timestamp)
      p = await open(c, readerHash, '.book [data-block]', installedSignedIn);
      const twoMinAgo = new Date(Date.now() - 130_000).toISOString();
      await p.route('**/api/conversations/s-old-stream', (r) => r.fulfill({
        json: {
          conversation: {
            id: 's-old-stream',
            agent: 'claude',
            place: 'reader',
            anchor: { textId, block: `${textId}:1`, quote: 'stone mole' },
            turns: [
              { id: 't1', by: 'you', text: 'Long question?', status: 'done', at: twoMinAgo },
              { id: 't2', by: 'claude', text: '', status: 'streaming', at: twoMinAgo },
            ],
          },
        },
      }));
      await p.route('**/api/answers/s-old-stream', () => new Promise(() => {}));
      await p.evaluate(async (id) => {
        const { openQuestionHere } = await import('/ui/js/ask.js');
        openQuestionHere({
          id: 's-old-stream',
          agent: 'claude',
          prompt: 'Long question?',
          anchor: { textId: id, block: `${id}:1`, quote: 'stone mole' },
        });
      }, textId);
      await p.waitForSelector('.dlg .dl-elapsed:not([hidden])');
      assert.match(await p.locator('.dlg .dl-elapsed').innerText(), /2 min/, 'shows elapsed minutes after 1 min');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('After Stop on a half answer: "Stopped." stands below it, and folded margin cards show "Stopped" and "No answer"', async () => {
    const c = await newContext();
    try {
      const p = await open(c, readerHash, '.book [data-block]', installedSignedIn);
      hold = held();
      mode = 'half';
      calls = [];
      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await p.locator('.dlg .dl-line').fill('Half answer test?');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('shields'));
      await p.locator('.dlg .dl-foot button', { hasText: 'Stop' }).click();
      await p.waitForSelector('.dlg .dl-stopped');
      const bodyText = await p.locator('.dlg .dl-a .ans-body').innerText();
      assert.ok(bodyText.includes('shields') && bodyText.includes('Stopped.'), 'Half answer must show both text and Stopped.: ' + bodyText);

      // Verify folded gloss cards display Stopped, No answer, and Broke off clearly even when .who is hidden.
      const foldedCheck = await p.evaluate(async (tid) => {
        const { glossOf } = await import('/ui/js/ask.js');
        const margin = document.querySelector('.book .margin.left');
        const cases = [
          { id: 's-f1', agent: 'claude', prompt: 'Stopped half?', anchor: { textId: tid }, turns: [{ id: '1', by: 'you', text: 'Stopped half?', status: 'done' }, { id: '2', by: 'claude', text: 'Partial text here', status: 'stopped' }] },
          { id: 's-f2', agent: 'claude', prompt: 'Failed empty?', anchor: { textId: tid }, turns: [{ id: '1', by: 'you', text: 'Failed empty?', status: 'done' }, { id: '2', by: 'claude', text: '', status: 'failed', error: 'Signed out' }] },
          { id: 's-f3', agent: 'claude', prompt: 'Whole answer?', anchor: { textId: tid }, turns: [{ id: '1', by: 'you', text: 'Whole answer?', status: 'done' }, { id: '2', by: 'claude', text: 'Complete reply.', status: 'done' }] },
        ];
        const out = [];
        for (const s of cases) {
          const el = glossOf(s);
          el.classList.add('folded');
          margin.append(el);
          const stateEl = el.querySelector('.gloss-state');
          out.push({
            prompt: s.prompt,
            whoText: el.querySelector('.who')?.textContent || '',
            stateText: stateEl ? stateEl.textContent : null,
            stateVisible: stateEl ? getComputedStyle(stateEl).display !== 'none' : false,
          });
          el.remove();
        }
        return out;
      }, textId);
      assert.equal(foldedCheck[0].stateText, 'Stopped');
      assert.equal(foldedCheck[0].stateVisible, true, 'Folded stopped card must visibly show Stopped');
      assert.equal(foldedCheck[1].stateText, 'No answer');
      assert.equal(foldedCheck[1].stateVisible, true, 'Folded failed-empty card must visibly show No answer');
      assert.equal(foldedCheck[2].stateText, null, 'Finished whole answer has no failure/stopped state');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Signed-out or uninstalled agents show the sign-in / install instructions BEFORE asking (Ask, Explain, Settings)', async () => {
    const c = await newContext();
    try {
      // 1. All installed agents signed out (both when already chosen and when fresh/unchosen)
      const signedOut = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: false, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      let p = await open(c, readerHash, '.book [data-block]', signedOut);
      await nav.clickHead(p, '#ask');
      await p.waitForSelector('.dlg .no-agent-link');
      const askSignedOutText = await p.locator('.dlg .no-agent-link').innerText();
      assert.match(askSignedOutText, /signed out/i);
      assert.match(askSignedOutText, /"claude"/);
      assert.match(askSignedOutText, /"codex login"/);
      await p.keyboard.press('Escape');

      // Also when agents.yours has not been chosen yet
      await p.evaluate(() => { window.AX?.store?.set('agents.yours', null); });
      await p.reload();
      await p.waitForSelector('.book [data-block]');
      await nav.clickHead(p, '#ask');
      await p.waitForSelector('.dlg .no-agent-link');
      const freshSignedOutText = await p.locator('.dlg .no-agent-link').innerText();
      assert.match(freshSignedOutText, /"claude"/);
      await p.keyboard.press('Escape');

      // Explain also shows the same sign-in hint before asking
      await p.keyboard.press('e');
      await p.waitForSelector('.ex-none .no-agent-link');
      const exSignedOutText = await p.locator('.ex-none .no-agent-link').innerText();
      assert.match(exSignedOutText, /"claude"/);

      // Settings -> Agents shows the terminal sign-in hint on each signed-out row
      await p.evaluate(() => { location.hash = '#settings/agents'; });
      await p.waitForSelector('.set-agent[data-agent="claude"]');
      const settingsRow = await p.locator('.set-agent[data-agent="claude"]').innerText();
      assert.match(settingsRow, /Not signed in/);
      assert.match(settingsRow, /run "claude" in a terminal/i);
      await p.close();

      // 2. None installed
      const noneInstalled = ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: false, signedIn: false, version: null }));
      p = await open(c, readerHash, '.book [data-block]', noneInstalled);
      await nav.clickHead(p, '#ask');
      await p.waitForSelector('.dlg .no-agent-link');
      const noneText = await p.locator('.dlg .no-agent-link').innerText();
      assert.match(noneText, /No agent is installed/i);
      assert.match(noneText, /"claude"/);
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Draft signed-out card uses "Try again" to match "then try again", while manual Stop keeps "Go on"', async () => {
    const c = await newContext();
    try {
      const p = await open(c, `#studio/${MS}/01`, '.cm-content', installedSignedIn);
      const labels = await p.evaluate(async () => {
        const { makeBack } = await import('/ui/team/back.js');
        const body = makeBack({
          agentName: () => 'Claude Code',
          wide: () => 280,
          say() {},
          gloss() { return document.createElement('div'); },
          go() {},
          at() {},
          act() {},
          agentsHere: async () => ['claude', 'codex'],
          answer() {},
          no: (n) => n,
          there() {},
          mend() {},
          point() {},
          grown() {},
        });
        const baseReq = { id: 'a-1', agent: 'claude', ask: 'Tighten this.', about: { n: 1 }, state: 'stopped', changes: [], pages: [], gone: [] };
        const signedOutNodes = body({ ...baseReq, problem: 'Claude Code is signed out. Run "claude" in a terminal to sign in, then try again.' }, null);
        const manualNodes = body({ ...baseReq, problem: '' }, null);
        const firstBtn = (nodes) => {
          const wrap = document.createElement('div');
          wrap.append(...nodes);
          return wrap.querySelector('.thr-acts button')?.textContent || '';
        };
        return { signedOut: firstBtn(signedOutNodes), manual: firstBtn(manualNodes) };
      });
      assert.equal(labels.signedOut, 'Try again', 'Signed-out draft card button must match "then try again"');
      assert.equal(labels.manual, 'Go on', 'Manually stopped draft card keeps "Go on"');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('When last-used agent is signed out but another is signed in, Explain, Ask, Quick, Two, and Draft pick a signed-in one; signed-out notice shows only when nobody can answer', async () => {
    const c = await newContext();
    try {
      const claudeOutCodexIn = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      let p = await open(c, readerHash, '.book [data-block]', claudeOutCodexIn);
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude', 'codex']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.book [data-block]');

      // 1. Explain picks signed-in Codex immediately (never "No agent chosen").
      hold = held();
      mode = 'silent';
      calls = [];
      await p.evaluate(() => {
        const blk = document.querySelector('.book [data-block]');
        const r = document.createRange();
        r.selectNodeContents(blk);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      await p.keyboard.press('e');
      await waitForCondition(() => calls.length === 1, 'Explain did not call signed-in Codex');
      assert.equal(calls[0].agent, 'codex', 'Explain must pick signed-in Codex when lastAgent Claude is signed out');
      assert.equal(await p.locator('.ex-none').count(), 0, 'Explain must not show no-agent notice when Codex is signed in');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.ex-card, .ex-leaf')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');

      // 2. Ask picks signed-in Codex (no signed-out notice, no broken Both).
      hold = held();
      mode = 'silent';
      calls = [];
      await p.evaluate(() => getSelection().removeAllRanges());
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await p.locator('.dlg .no-agent-link').count(), 0, 'Ask must not show signed-out notice when Codex is signed in');
      assert.equal(await p.locator('.dlg .dl-two').count(), 0, 'Two/Both must not be offered when only one agent is signed in');
      await p.locator('.dlg .dl-line').fill('Which agent answers?');
      await p.locator('.dlg .dl-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Ask did not call signed-in Codex');
      assert.equal(calls[0].agent, 'codex', 'Ask must pick signed-in Codex');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');

      // 3. Quick ask picks signed-in Codex.
      hold = held();
      mode = 'silent';
      calls = [];
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      await p.locator('.qk-leaf .qk-line').fill('Quick check');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Quick ask did not call signed-in Codex');
      assert.equal(calls[0].agent, 'codex', 'Quick ask must pick signed-in Codex');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.qk-leaf .qk-ans')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.close();

      // 4. Two/Both with 3 taken where Claude is signed out and Codex + Antigravity are signed in: offers Both for Codex & Antigravity only.
      const twoReady = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: true, signedIn: true, version: '1.2.0' },
      ];
      p = await open(c, readerHash, '.book [data-block]', twoReady);
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude', 'codex', 'antigravity']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.book [data-block]');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-who button');
      const whoIds = await p.locator('.dlg .dl-who button[data-agent]').evaluateAll((els) => els.map((el) => el.dataset.agent));
      assert.deepEqual(whoIds, ['codex', 'antigravity'], 'Ask/Two must exclude signed-out Claude and offer only signed-in agents');
      assert.equal(await p.locator('.dlg .dl-two').textContent(), 'Both', 'Two/Both offered for the two signed-in agents');
      await p.close();

      // 5. Draft Work picks signed-in Codex when lastAgent Claude is signed out.
      p = await open(c, `#studio/${MS}/01`, '.cm-content', claudeOutCodexIn);
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude', 'codex']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.cm-content');
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await p.waitForFunction(() => document.querySelector('.thr-asking')?.dataset.agent === 'codex');
      assert.equal(await p.locator('.thr-asking .no-agent-link').count(), 0, 'Draft Work must not show no-agent notice when Codex is signed in');
      await p.close();

      // 6. Only Claude taken and signed out while untaken Codex is signed in -> says Claude Code is signed out (not "No agent chosen").
      p = await open(c, readerHash, '.book [data-block]', claudeOutCodexIn);
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.book [data-block]');
      await p.keyboard.press('e');
      await p.waitForSelector('.ex-none .no-agent-link');
      const onlyTakenOut = await p.locator('.ex-none .no-agent-link').innerText();
      assert.match(onlyTakenOut, /Claude Code is signed out/i, 'Must name signed-out taken agent: ' + onlyTakenOut);
      assert.match(onlyTakenOut, /"claude"/);
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Addressing a signed-out agent by @name never routes elsewhere, keeps words, offers Ask anyway, and notices sign-in on focus', async () => {
    const c = await newContext();
    try {
      let agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      const p = await c.newPage();
      p.setDefaultTimeout(patient(10000));
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/api/agents', (r) => r.fulfill({ json: agentState }));
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${readerHash}`);
      await p.waitForSelector('.book [data-block]');
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude', 'codex']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.book [data-block]');

      // 1. Reader Ask: @claude while Claude is signed out must NOT send to Codex; keeps words and shows sign-in + Ask anyway.
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('@claude what does this mean?');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-notice .no-agent-link');
      assert.equal(calls.length, 0, '@claude while signed out must never route silently to Codex');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), '@claude what does this mean?', 'Words must stay in the line');
      const noticeText = await p.locator('.dlg .dl-notice').innerText();
      assert.match(noticeText, /Claude Code is signed out/i);
      assert.match(noticeText, /"claude"/);
      assert.ok(await p.locator('.dlg .dl-notice .dl-ask-anyway').isVisible(), 'Ask anyway button must appear in sign-in line');

      // 2. Focus auto-notice even after the 15s cache expires (invalidateAgents -> knownAgentList() === null).
      await p.evaluate(async () => {
        const { invalidateAgents } = await import('/ui/js/yours.js');
        invalidateAgents();
      });
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForFunction(() => document.querySelector('.dlg .dl-notice')?.hidden === true);

      // Switch Claude back to signed out and test Quick Ask + Draft Work + Ask anyway.
      agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(async () => {
        const { fetchAgents } = await import('/ui/js/yours.js');
        await fetchAgents({ force: true });
      });
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // 3. Quick ask: @claude while signed out must NOT send to Codex; keeps words and offers Ask anyway.
      calls = [];
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      await p.locator('.qk-leaf .qk-line').fill('@claude quick meaning');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await p.waitForSelector('.qk-leaf .qk-err .no-agent-link');
      assert.equal(calls.length, 0, 'Quick ask @claude while signed out must never route to Codex');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), '@claude quick meaning', 'Quick ask keeps words');
      await p.locator('.qk-leaf .qk-line').fill('');
      await p.keyboard.press('Escape');

      // 4. Draft Work: @claude while signed out must NOT send to Codex; keeps words and offers Ask anyway.
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/01`);
      await p.waitForSelector('.cm-content');
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await p.locator('.thr-asking .thr-ask').fill('@claude tighten this opening');
      await p.waitForSelector('.thr-asking .thr-notice .no-agent-link');
      assert.match(await p.locator('.thr-asking .thr-notice').innerText(), /Claude Code is signed out/i);
      assert.equal(await p.locator('.thr-asking .thr-ask').inputValue(), '@claude tighten this opening');

      // 5. Clicking "Ask anyway" in Reader Ask sends directly to Claude for THAT ONE question only.
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${readerHash}`);
      await p.waitForSelector('.book [data-block]');
      hold = held();
      mode = 'silent';
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('@claude what does this mean?');
      await p.waitForSelector('.dlg .dl-notice .dl-ask-anyway');
      await p.locator('.dlg .dl-notice .dl-ask-anyway').click();
      await waitForCondition(() => calls.length === 1, 'Ask anyway did not send to Claude');
      assert.equal(calls[0].agent, 'claude', 'Ask anyway must ask Claude Code, not Codex');
      assert.ok(!/@claude/i.test(calls[0].prompt), 'Ask anyway must strip @claude handle: ' + calls[0].prompt);
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));

      // Next plain question goes to signed-in Codex (Ask anyway was one-shot only).
      hold = held();
      calls = [];
      await p.locator('.dlg .dl-line').fill('Plain follow-up after Ask anyway');
      await p.locator('.dlg .dl-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Plain follow-up did not send');
      assert.equal(calls[0].agent, 'codex', 'After one-shot Ask anyway, next plain question must route to signed-in Codex');
      hold.go();
      await p.waitForFunction(() => {
        const hasFold = Boolean(document.querySelector('.dlg .dl-fold'));
        const ans = document.querySelector('.dlg .dl-a .ans-body')?.innerText || '';
        const stop = [...document.querySelectorAll('.dlg .dl-foot button')].some((b) => b.textContent.trim() === 'Stop');
        return hasFold && ans.includes('northern swell') && !stop;
      });

      // Leading spaces before @claude still show Claude sign-in notice and survive focus re-check while signed out.
      calls = [];
      await p.locator('.dlg .dl-line').fill('  @claude leading spaces test');
      await p.waitForSelector('.dlg .dl-notice .no-agent-link');
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForTimeout(250);
      assert.ok(await p.locator('.dlg .dl-notice .no-agent-link').isVisible(), 'Leading-space @claude sign-in notice must stay visible after focus while signed out');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForTimeout(200);
      assert.equal(calls.length, 0, 'Leading-space @claude must not send while signed out');
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Waiting draft never doubles in Quick ask, Ask or Draft after Ask anyway or focus sign-in; Explain never auto-sends on focus', async () => {
    const c = await newContext();
    try {
      let agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      const p = await c.newPage();
      p.setDefaultTimeout(patient(10000));
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/api/agents', (r) => r.fulfill({ json: agentState }));
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${readerHash}`);
      await p.waitForSelector('.book [data-block]');
      await p.evaluate(() => { window.AX?.store?.set('agents.yours', ['claude']); });

      // 1. Save an unsent draft in Ask, sign all agents out, reload.
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('why the whale?');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.reload();
      await p.waitForSelector('.book [data-block]');

      // 1a. Quick ask -> click Ask anyway -> line has draft ONCE (never doubled), and Ask afterwards has it ONCE.
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .dl-ask-anyway');
      await p.locator('.qk-leaf .dl-ask-anyway').click();
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), 'why the whale?', 'Quick ask after Ask anyway must not double draft');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });

      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'why the whale?', 'Ask panel after Quick ask Ask anyway must keep single draft');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // 1b. Quick ask with all signed out -> sign in and regain focus -> line has draft ONCE (never doubled).
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-none');
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), 'why the whale?', 'Quick ask after focus sign-in must not double draft');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });

      // 1c. Ask with waiting draft + signed out -> sign in and regain focus -> draft kept ONCE.
      agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.reload();
      await p.waitForSelector('.book [data-block]');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'why the whale?', 'Ask reloads single draft while signed out');
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForFunction(() => !document.querySelector('.dlg .dl-line')?.disabled);
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'why the whale?', 'Ask after focus sign-in keeps single draft');
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // 2. Explain left open on sign-in notice: regaining focus after sign-in NEVER sends by itself; offers Explain button.
      agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.reload();
      await p.waitForSelector('.book [data-block]');
      calls = [];
      // Move to sentence 2 (sentence 1 already has a saved Explain from an earlier check).
      await p.keyboard.press('j');
      await p.keyboard.press('j');
      await p.keyboard.press('e');
      await p.waitForSelector('.ex-none .no-agent-link');
      assert.equal(calls.length, 0, 'Explain while signed out must not send');
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForSelector('.ex-none .ex-retry-signin');
      await p.waitForTimeout(300);
      assert.equal(calls.length, 0, 'Explain must NEVER auto-send when window regains focus after sign-in');
      await p.keyboard.press('Escape');

      // 3. Draft with waiting text + signed out -> focus sign-in keeps text ONCE without doubling.
      agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/01`);
      await p.waitForSelector('.cm-content');
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await p.locator('.thr-asking .thr-ask').fill('tighten this paragraph');
      await p.waitForSelector('.thr-asking .thr-notice .no-agent-link');
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.evaluate(() => dispatchEvent(new Event('focus')));
      await p.waitForFunction(() => document.querySelector('.thr-asking .thr-notice')?.hidden === true);
      assert.equal(await p.locator('.thr-asking .thr-ask').inputValue(), 'tighten this paragraph', 'Draft after focus sign-in keeps single waiting text');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('A name written with @ always means that agent even after the cache expires across Ask, Quick ask, Explain follow-up, Studio, and Notes', async () => {
    const c = await newContext();
    try {
      let agentState = [
        { id: 'claude', installed: true, signedIn: false, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      let failAgents = false;
      const studioCalls = [];
      const p = await c.newPage();
      p.setDefaultTimeout(patient(10000));
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/api/agents', (r) => {
        if (failAgents) return r.fulfill({ status: 500, json: { error: 'Probe failed' } });
        return r.fulfill({ json: agentState });
      });
      await p.route(`**/api/manuscripts/${MS}/asked`, (r) => {
        if (r.request().method() === 'POST') {
          studioCalls.push(r.request().postDataJSON());
          return r.fulfill({ json: { id: 'w-stub-' + studioCalls.length, state: 'running' } });
        }
        return r.continue();
      });

      const readerPromptOf = (prompt) => {
        const s = String(prompt || '');
        const start = s.lastIndexOf('<reader-prompt>');
        const end = s.lastIndexOf('</reader-prompt>');
        return start >= 0 && end > start ? s.slice(start + '<reader-prompt>'.length, end).trim() : s.trim();
      };
      const expireCache = (dropLast = false) => p.evaluate(async (drop) => {
        const { invalidateAgents } = await import('/ui/js/yours.js');
        invalidateAgents();
        if (drop) window.AX?.store?.set('agents.last', null);
      }, dropLast);

      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${readerHash}`);
      await p.waitForSelector('.book [data-block]');
      await p.evaluate(() => {
        window.AX?.store?.set('agents.yours', ['claude', 'codex']);
        window.AX?.store?.set('lastAgent', 'claude');
      });
      await p.reload();
      await p.waitForSelector('.book [data-block]');

      // --- Part A: Claude signed out, Codex signed in, cache expired ---
      // 1. Reader Ask: expired cache + last-known list -> holds @claude, never sends to Codex.
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await expireCache(false);
      await p.locator('.dlg .dl-line').fill('@claude expired reader ask');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-notice .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(calls.length, 0, 'Reader Ask after TTL expiry must not route signed-out @claude to Codex');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), '@claude expired reader ask');

      // 1b. Reader Ask with NO last-known list at all -> waits for /api/agents and still holds @claude.
      await expireCache(true);
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-notice .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(calls.length, 0, 'Reader Ask with no cached list must await /api/agents and still hold signed-out @claude');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), '@claude expired reader ask');

      // 1c. Reader Ask when /api/agents fails and there is no cached list -> sends nothing, keeps words.
      failAgents = true;
      await expireCache(true);
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForTimeout(200);
      assert.equal(calls.length, 0, 'Reader Ask when agent list cannot be fetched must not send @claude to another agent');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), '@claude expired reader ask');
      failAgents = false;
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // 2. Quick ask: expired cache -> holds @claude, keeps words.
      calls = [];
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      await expireCache(false);
      await p.locator('.qk-leaf .qk-line').fill('@claude expired quick');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await p.waitForSelector('.qk-leaf .qk-err .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(calls.length, 0, 'Quick ask after TTL expiry must not route signed-out @claude to Codex');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), '@claude expired quick');
      await p.locator('.qk-leaf .qk-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });

      // 3. Explain follow-up: expired cache -> holds @claude, keeps words, Ask anyway sends to Claude with handle stripped.
      hold = held();
      mode = 'silent';
      calls = [];
      await p.keyboard.press('j');
      await p.keyboard.press('j');
      await p.keyboard.press('j');
      await p.keyboard.press('e');
      await waitForCondition(() => calls.length === 1, 'Explain brief did not start');
      assert.equal(calls[0].agent, 'codex', 'Initial Explain picks signed-in Codex');
      hold.go();
      await p.waitForSelector('.ex-follow');
      calls = [];
      await expireCache(false);
      await p.locator('.ex-follow').fill('@claude expired explain follow');
      await p.locator('.ex-follow').press('Enter');
      await p.waitForSelector('.ex-follow-notice .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(calls.length, 0, 'Explain follow-up @claude while signed out must not route to Codex');
      assert.equal(await p.locator('.ex-follow').inputValue(), '@claude expired explain follow');
      hold = held();
      await p.locator('.ex-follow-notice .dl-ask-anyway').click();
      await waitForCondition(() => calls.length === 1, 'Explain Ask anyway did not send');
      assert.equal(calls[0].agent, 'claude', 'Explain follow-up Ask anyway must route to Claude');
      assert.equal(readerPromptOf(calls[0].prompt), 'expired explain follow', 'Explain follow-up must strip @claude handle');
      hold.go();
      await p.waitForSelector('.ex-follow');
      await p.keyboard.press('Escape');

      // 4. Studio (Draft): expired cache -> holds @claude for both Work and Answer, keeps words; Ask anyway on a question sends Answer (not Work) to Claude.
      studioCalls.length = 0;
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/01`);
      await p.waitForSelector('.cm-content');
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await expireCache(false);
      await p.locator('.thr-asking .thr-ask').fill('@claude tighten this expired opening');
      await p.locator('.thr-asking .thr-ask').press('Enter');
      await p.waitForSelector('.thr-asking .thr-notice .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(studioCalls.length, 0, 'Studio Work after TTL expiry must not route signed-out @claude to Codex');
      assert.equal(await p.locator('.thr-asking .thr-ask').inputValue(), '@claude tighten this expired opening');

      // Asking a question with signed-out @claude and pressing "Ask anyway" must route as Answer (never Work) to Claude.
      hold = held();
      calls = [];
      await p.locator('.thr-asking .thr-ask').fill('@claude what does this opening mean?');
      await p.waitForSelector('.thr-asking .thr-notice .dl-ask-anyway');
      await p.locator('.thr-asking .thr-notice .dl-ask-anyway').click();
      await waitForCondition(() => calls.length === 1, 'Studio Answer Ask anyway did not send to Claude');
      assert.equal(calls[0].agent, 'claude', 'Studio question Ask anyway must route to Claude');
      assert.equal(readerPromptOf(calls[0].prompt), 'what does this opening mean?', 'Studio question Ask anyway must strip @claude');
      assert.equal(studioCalls.length, 0, 'Studio question Ask anyway must stay read-only Answer, never Work');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // Pressing the Work button explicitly on a question with signed-out @claude, then "Ask anyway",
      // must go on with Work to Claude (one Work call, no Answer).
      studioCalls.length = 0;
      calls = [];
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await p.waitForSelector('.thr-asking .thr-go:not(.thr-answer):not([hidden])');
      await p.locator('.thr-asking .thr-ask').fill('@claude what does this opening mean?');
      await p.locator('.thr-asking .thr-go:not(.thr-answer)').click();
      await p.waitForSelector('.thr-asking .thr-notice .dl-ask-anyway');
      await p.locator('.thr-asking .thr-notice .dl-ask-anyway').click();
      await waitForCondition(() => studioCalls.length === 1, 'Explicit Work button + Ask anyway did not send Work to Claude');
      assert.equal(studioCalls[0].agent, 'claude', 'Explicit Work button + Ask anyway must route to Claude');
      assert.equal(studioCalls[0].ask, 'what does this opening mean?', 'Explicit Work button + Ask anyway must strip @claude');
      assert.equal(calls.length, 0, 'Explicit Work button + Ask anyway must send Work, not Answer');

      // 5. Notes: expired cache -> holds @claude, keeps words.
      calls = [];
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/Lamps.md`);
      await p.waitForSelector('.ns-body');
      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await expireCache(false);
      await p.locator('.dlg .dl-line').fill('@claude expired note ask');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-notice .no-agent-link');
      await p.waitForTimeout(150);
      assert.equal(calls.length, 0, 'Notes Ask after TTL expiry must not route signed-out @claude to Codex');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), '@claude expired note ask');
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');

      // --- Part B: Both Claude and Codex signed in (default = Claude), cache expired -> @codex routes to Codex ---
      agentState = [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.0' },
        { id: 'codex', installed: true, signedIn: true, version: '0.5.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ];
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${readerHash}`);
      await p.waitForSelector('.book [data-block]');
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });

      // 1. Reader Ask: @codex after TTL expiry routes to codex with handle stripped.
      hold = held();
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await expireCache(false);
      await p.locator('.dlg .dl-line').fill('@codex signed-in reader ask');
      await p.locator('.dlg .dl-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Reader Ask @codex did not send');
      assert.equal(calls[0].agent, 'codex', 'Reader Ask @codex after TTL expiry must route to codex');
      assert.equal(readerPromptOf(calls[0].prompt), 'signed-in reader ask', 'Reader Ask must strip @codex');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // Reset lastAgent to claude so Quick ask defaults to Claude.
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });

      // 2. Quick ask: @codex after TTL expiry routes to codex with handle stripped.
      hold = held();
      calls = [];
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      await expireCache(false);
      await p.locator('.qk-leaf .qk-line').fill('@codex signed-in quick ask');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Quick ask @codex did not send');
      assert.equal(calls[0].agent, 'codex', 'Quick ask @codex after TTL expiry must route to codex');
      assert.equal(readerPromptOf(calls[0].prompt), 'signed-in quick ask', 'Quick ask must strip @codex');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.qk-leaf .qk-ans')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });

      // 3. Explain follow-up: @codex after TTL expiry routes to codex with handle stripped.
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });
      hold = held();
      calls = [];
      await p.locator('.ex-sign .ex-sign-btn').first().click();
      await p.waitForSelector('.ex-follow');
      await expireCache(false);
      await p.locator('.ex-follow').fill('@codex signed-in explain follow');
      await p.locator('.ex-follow').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Explain follow-up @codex did not send');
      assert.equal(calls[0].agent, 'codex', 'Explain follow-up @codex after TTL expiry must route to codex');
      assert.equal(readerPromptOf(calls[0].prompt), 'signed-in explain follow', 'Explain follow-up must strip @codex');
      hold.go();
      await p.waitForSelector('.ex-follow');
      await p.keyboard.press('Escape');

      // 4. Studio (Draft): @codex with NO cached list at all awaits /api/agents and routes to codex with handle stripped;
      //    words decide Work vs Answer, never the @name.
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });
      studioCalls.length = 0;
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/01`);
      await p.waitForSelector('.cm-content');
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await expireCache(true);
      await p.locator('.thr-asking .thr-ask').fill('@codex tighten this opening');
      await p.locator('.thr-asking .thr-ask').press('Enter');
      await waitForCondition(() => studioCalls.length === 1, 'Studio Work @codex did not send');
      assert.equal(studioCalls[0].agent, 'codex', 'Studio Work @codex after TTL expiry must route to codex');
      assert.equal(studioCalls[0].ask, 'tighten this opening', 'Studio Work must strip @codex: ' + JSON.stringify(studioCalls[0]));

      // 4b. Studio (Draft) question with @codex and NO cached list at all routes to codex as Answer (never Work).
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });
      hold = held();
      calls = [];
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-asking .thr-ask');
      await expireCache(true);
      await p.locator('.thr-asking .thr-ask').fill('@codex what does this opening mean?');
      await p.locator('.thr-asking .thr-ask').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Studio Answer @codex did not send');
      assert.equal(calls[0].agent, 'codex', 'Studio Answer @codex after TTL expiry must route to codex');
      assert.equal(readerPromptOf(calls[0].prompt), 'what does this opening mean?', 'Studio Answer must strip @codex');
      assert.equal(studioCalls.length, 1, 'Studio question with @codex must go out as Answer, never Work');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // 5. Notes: @codex after TTL expiry routes to codex with handle stripped.
      await p.evaluate(() => { window.AX?.store?.set('lastAgent', 'claude'); });
      hold = held();
      calls = [];
      await p.goto('about:blank');
      await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/Lamps.md`);
      await p.waitForSelector('.ns-body');
      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await expireCache(false);
      await p.locator('.dlg .dl-line').fill('@codex signed-in note ask');
      await p.locator('.dlg .dl-line').press('Enter');
      await waitForCondition(() => calls.length === 1, 'Notes Ask @codex did not send');
      assert.equal(calls[0].agent, 'codex', 'Notes Ask @codex after TTL expiry must route to codex');
      assert.equal(readerPromptOf(calls[0].prompt), 'signed-in note ask', 'Notes Ask must strip @codex');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('northern swell'));
      await p.keyboard.press('Escape');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('No page errors occurred', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
