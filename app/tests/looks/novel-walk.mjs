// Private test archives, one per walk. Only the in-process stand-in answers.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { winter } from './quiet-margin.mjs';
import { held, stepOf, within } from '../helpers/team.mjs';
import { authenticateContext } from '../ui-harness.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';
import { chooseRule } from '../../server/agents/project-rules.mjs';
import { startServer } from '../../server/index.mjs';
import { chapterFileName } from '../../server/manuscripts/paths.mjs';

const title = 'The Winter Post';
const law = 'Keep every scene in Alma’s point of view.';
const locked = 'The brass key opened the ferry office on the town side.';
const truth = 'The brass key with the scarlet wool opens the ferry office on the far bank.';
const witness = 'Emil had never been across the river.';
const other = 'Emil made the trip in May.';
const want = 'A crossing before the ice comes.';
const motive = 'Alma must reach Emil before the ice traps him.';
const plan = 'Alma walks onto the ice with the letter.';
const question = 'Plan the next chapter from the notes. Save the plan as a note in Plot.';
const privateLine = ' She kept the receipt.';
const read = f => fs.readFileSync(f, 'utf8');
const save = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

async function novel(dir) {
  const { root, id, rel } = await winter(dir);
  const draft = path.join(root, 'manuscripts', id), notes = path.join(root, 'memory/notes', title);
  const meta = path.join(draft, 'manuscript.json'), book = JSON.parse(read(meta));
  book.chapters[0].file = chapterFileName(1, 'The letter');
  fs.renameSync(path.join(draft, '01.md'), path.join(draft, book.chapters[0].file));
  book.chapters.push({ id: id + '/02', n: 2, title: 'The far bank', file: chapterFileName(2, 'The far bank') });
  save(meta, JSON.stringify(book));
  save(path.join(draft, book.chapters[1].file), [
    locked, 'Alma let herself in. The river had risen to the bottom step.',
    witness, 'On his desk she found the letter, still sealed. Outside, a chain rattled against the landing.'
  ].join('\n\n') + '\n');
  const note = (name, text) => save(path.join(notes, name + '.md'), text);
  note('People/Alma', read(path.join(notes, 'People/Alma.md')) + '\n\n[[Emil]] · [[The crossing]]');
  note('The crossing', truth + '\n\nThere is no lock on the town side. See [[Alma]].');
  note('Constitution', law + '\n\n[[Alma]]');
  note('People/Emil', 'He expects Alma at dusk.\n\n[[Alma]] · [[The crossing]]');
  note('Plot/First sailing', other + ' See [[Emil]].');
  const groups = {
    People: 'Ada Basil Celia Dov Edith Fern Grace Hugo Ida Jakob Kit Leo May Nora Olive Petra Quin Rose Soren',
    Places: 'Orchard Mill Canal Station Wharf Church Hill Library School Bakery Market Bridge Tavern Farm Island Lock Pier Chapel Well',
    Plot: 'Thaw Farewell Icefall Wake Quarrel Watch Search Flood Delay Rescue Promise Return Storm Delivery Funeral Vigil',
  };
  for (const [group, names] of Object.entries(groups)) {
    const list = names.split(' ');
    list.forEach((name, i) => note(group + '/' + name, [
      group === 'People' ? name + ' signed the letter on the day of the flood.' :
      group === 'Places' ? 'The ' + name.toLowerCase() + ' stands just above the waterline.' : name + ' follows the first frost.',
      '[[First sailing]] · [[' + list[(i + 1) % list.length] + ']]',
    ].join('\n\n')));
  }
  await chooseRule(root, { work: id, path: title + '/Constitution.md', mode: 'always' });
  const texts = () => Object.fromEntries([notes, draft].flatMap(folder =>
    fs.readdirSync(folder, { recursive: true }).filter(f => f.endsWith('.md') && (folder === notes || !f.includes('/')))
      .map(f => [folder === draft ? f.slice(0, 2) + '.md' : f, read(path.join(folder, f))])));
  assert.equal(Object.keys(texts()).length, 61);
  return { root, id, rel, texts };
}

const visits = new Map();
setConversationRunner(async call => {
  const state = visits.get(path.resolve(call.archiveDir));
  const { kind, rel, gate, seen } = state, step = stepOf(call), { agent, prompt } = call;
  seen.push(call);
  if (!state.second && (kind !== 'motive' || step === 'works')) await gate.wait();
  if (kind === 'ask') {
    if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
    return agent === 'claude' ? plan : 'Begin with the sound of the chain at the landing.';
  }
  if (kind === 'compare' && !state.second) {
    if (prompt.includes('<pair-')) return JSON.stringify({ replacement: 'The brass key opened the ferry office on the far bank.' });
    const rows = [];
    for (const [name, sentence, words] of [['The crossing', locked, truth], ['First sailing', witness, other]]) {
      const index = Number(new RegExp('\\[Note (\\d+)\\] ' + name).exec(prompt)?.[1]);
      if (index && prompt.includes(words)) rows.push({ note: index, sentence, words });
    }
    return [...rows, { end: true }].map(x => JSON.stringify(x)).join('\n');
  }
  const sign = /@@[0-9a-f]+/.exec(prompt)?.[0];
  const answer = state.second ? ['say', 'Keep the letter sealed.', 'end']
    : kind === 'plan' ? ['page Plot/The third chapter', plan + '\n\nShe sees the red thread on the other bank.', 'say', 'The crossing comes first.', 'end']
    : step === 'divides' ? ['share Claude Code', 'Clarify why Alma must cross in her own note.', 'share Codex', 'Give the reason for the deadline in Emil’s note.', 'end']
    : step === 'works' ? agent === 'claude'
      ? ['change note:' + rel, 'words', want, 'instead', motive, 'why', 'Give her a reason to risk the crossing.', 'end']
      : ['change note:' + title + '/People/Emil.md', 'words', 'He expects Alma at dusk.', 'instead', 'He expects Alma to bring his medicine at dusk.', 'why', 'He cannot wait until morning.', 'end']
    : ['end'];
  return answer.map(x => /^(?:change |page |share |words$|instead$|why$|say$|end$)/.test(x) ? sign + ' ' + x : x).join('\n');
});

export default async function walk({ page: p, dir, theme, light, shot, report = console.log }) {
  p.setDefaultTimeout(6500);
  await p.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
  const key = s => p.keyboard.press(s), wait = s => p.waitForSelector(s), find = s => p.locator(s).first();
  const click = s => find(s).click(), heading = () => find('.thr-asking').innerText();
  const snap = async s => { await p.mouse.move(510, 28); await p.evaluate(() => document.fonts.ready); await shot(s); };
  const send = async s => { await p.fill('.thr-ask', s); await p.press('.thr-ask', 'Enter'); };
  const work = async () => {
    await p.mouse.move(530, p.viewportSize().height - 24);
    await click('.read-foot button:text-is("Work")');
    await wait('.thr-with button');
  };
  const again = async (state, text) => {
    state.second = true;
    const start = state.seen.length;
    const nextReader = find('.thr-act:visible:text-is("Ask another")');
    await nextReader.focus();
    await key('Enter');
    await wait('.thr-who [aria-checked=true]');
    await send('Would you keep this?');
    await wait('.thr:not(.short):has-text("Keep the letter sealed.")');
    const next = state.seen[start];
    assert.equal(next.agent, 'codex');
    assert.ok(next.prompt.includes(state.kind === 'plan' ? 'The third chapter' : text));
    report(state.kind + ' reply ' + next.agent + ' received result=' + next.prompt.includes(text) + ' signature=' + /changed this|wrote this|page \[note:/.test(next.prompt) + ' path=' + next.prompt.includes('The third chapter'));
    const before = '.thr.short .thr-asked' + (state.kind === 'compare' ? ':has-text("Change the chapter")' : '');
    await click(before);
  };
  const errors = [];
  for (const kind of ['ask', 'compare', 'plan', 'motive']) {
    const { root, id, rel, texts } = await novel(path.join(dir, kind));
    const state = { kind, rel, seen: [], gate: held() };
    visits.set(path.resolve(root), state);
    const srv = await startServer({ archiveDir: root, port: 0 });
    const baseUrl = 'http://' + srv.host + ':' + srv.port;
    const go = async suffix => {
      await p.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + '#studio/' + id + '/' + suffix);
      await wait(suffix === 'home' ? '.sh-note-find' : '.writing-page .cm-line');
      await p.evaluate(() => document.fonts.ready);
    };
    const summary = async () => (await p.locator('.thr:visible, .dl-foot:visible').allInnerTexts()).join(' ').replace(/\s+/g, ' ').slice(0, 460);
    try {
      await authenticateContext(p.context(), { token: srv.token, baseUrl });
      await go(kind === 'compare' ? '02' : kind === 'ask' ? '01' : 'home');
      const original = texts();
      let expected = original;
      const updated = () => {
        const now = texts();
        return Object.keys({ ...expected, ...now }).filter(f => expected[f] !== now[f]);
      };
      if (kind === 'motive') {
        await p.fill('.sh-note-find', 'Alma');
        await click('.sh-note-title:text-is("Alma")');
        await wait('.sh-note-full .sh-note-p');
        await find('.sh-note-edit-link').hover();
        await snap('home');
        await click('.sh-note-edit-link');
        await wait('.sheet .md-block');
        await click('.ns-work');
        await wait('.thr-with button');
        await p.getByRole('switch', { name: 'Team', exact: true }).click();
        await wait('.thr-calls');
        report(kind + ' begins ' + await heading());
        await send('Make Alma’s motive clearer across her note and Emil’s note.');
        await within(() => state.seen.length >= 2, 'sharing');
        await wait('.thr[data-state=running]');
        await snap('team');
        await click('.sheet .md-block:has-text("Alma keeps")');
        await wait('.md-edit');
        await key('Control+End');
        await p.keyboard.type(privateLine);
        await key('Escape');
        await within(() => texts()['People/Alma.md'].includes(privateLine), 'author’s words in the note');
        expected = texts();
        state.gate.go();
        await wait('.thr[data-state=done]');
        await within(() => updated().length === 2, 'the two notes changed');
        assert.equal(texts()['People/Alma.md'], expected['People/Alma.md'].replace(want, motive));
        assert.equal(texts()['People/Emil.md'], expected['People/Emil.md'].replace('Alma at dusk', 'Alma to bring his medicine at dusk'));
        await snap('two-notes');
        report('Edited ' + updated().join(', ') + ' ' + await summary());
        await again(state, motive);
      }
      if (kind === 'plan') {
        await click('.sh-continue-btn');
        await wait('.writing-page .cm-line');
        await work();
        report('Plan begins ' + await heading());
        if (!await find('.thr-against').isVisible()) {
          await click('.thr-asking .thr-name');
          await click('.thr-could .is-novel');
          await wait('.thr-against');
        }
        await send(question);
        await wait('.thr[data-state=running]');
        await click('.writing-page .cm-line:has-text("Where did you get this")');
        await key('End');
        await p.keyboard.type(privateLine);
        await within(() => texts()['01.md'].includes(privateLine), 'author’s words in chapter one');
        expected = texts();
        state.gate.go();
        await wait('.thr[data-state=done]');
        await within(() => updated().length === 1, 'new page in Plot');
        assert.ok(texts()['Plot/The third chapter.md'].includes(plan));
        if (!await find('.thr-sheet').isVisible()) await key('Alt+n');
        await wait('.thr-sheet');
        await snap('plan');
        report('Plan made ' + updated() + ' ' + await summary());
        await again(state, plan);
      }
      if (kind === 'compare') {
        await click('.writing-page .cm-line:has-text("The brass key opened")');
        await key('Home');
        await key('Shift+End');
        await work();
        await wait('.thr-check-notes');
        report('Compare begins ' + await heading());
        await snap('selection');
        await click('.thr-check-notes');
        await wait('.thr[data-state=running]');
        await click('.writing-page .cm-line:has-text("On his desk")');
        await key('Control+End');
        await p.keyboard.type(privateLine);
        await within(() => texts()['02.md'].includes(privateLine), 'author’s words in chapter two');
        expected = texts();
        state.gate.go();
        await p.waitForSelector('.thr-pair', { state: 'attached' });
        if (!await find('.thr-pair').isVisible()) await key('Alt+n');
        await wait('.thr-pair');
        assert.deepEqual(updated(), []);
        await snap('compare');
        report('Compare ' + await summary() + ' other fact sent=' + state.seen.some(c => c.prompt.includes(other)));
        await click('.thr-pair .thr-act:text-is("Change the chapter")');
        await within(() => texts()['02.md'].includes('office on the far bank.'), 'correction');
        await wait('.thr-act:text-is("Step back")');
        report('After correction ' + await summary());
        await again(state, 'office on the far bank.');
      }
      if (kind === 'ask') {
        await click('#ask');
        await wait('.dl-who [data-agent]');
        await p.fill('.dl-line', question);
        await p.press('.dl-line', 'Enter');
        await within(() => state.seen.length, 'receiving Ask');
        await click('.writing-page .cm-line:has-text("Inside was")');
        await key('Home');
        await p.keyboard.type('She kept the receipt. ');
        await within(() => texts()['01.md'].includes('She kept the receipt.'), 'writing during Ask');
        expected = texts();
        report('Ask writing=' + (expected !== original) + ' still open=' + await find('.dlg').isVisible());
        state.gate.go();
        await within(() => state.seen[0].prompt.includes('next chapter'), 'plan question');
        if (!await find('.dl-line').count()) await click('#ask');
        await p.waitForSelector('.dl-foot button[data-agent]', { state: 'attached' });
        await find('.dl-foot button[data-agent]').focus();
        report('Ask files ' + JSON.stringify(updated()) + ' ' + await summary());
        await snap('ask');
        await key('Enter');
        await wait('.dl-a[data-agent=codex] .ans-body:has-text("chain")');
        report('Second answer received first plan=' + state.seen.find(c => c.agent === 'codex')?.prompt.includes(plan));
        assert.deepEqual(updated(), []);
      } else {
        await click('.thr-act:visible:text-is("Step back")');
        await within(() => !updated().length, 'all changes undone');
        assert.deepEqual(texts(), expected);
        await p.waitForSelector('.thr[data-state=back]', { state: 'attached' });
        if (kind === 'motive') await wait('.sheet .md-block:has-text("A crossing before the ice comes.")');
        report(kind + ' restored with author’s line');
      }
      assert.ok(state.seen.every(c => c.prompt.includes(law)), 'the project rule reached every reader');
    } catch (e) {
      errors.push(kind + ' ' + e.message.slice(0, 175));
      report(kind + ' ' + e.stack.slice(0, 320) + ' ' + await summary() + ' ' + (await p.locator('body').innerText()).slice(-310));
      await snap('stuck-' + kind);
    } finally {
      report(kind + ' ' + state.seen.map(c => c.agent + (c.prompt.includes(law) ? '+rule' : '-rule')).join(' '));
      state.gate.go();
      await srv.close();
      visits.delete(path.resolve(root));
    }
  }
  if (errors.length) throw new Error(errors.join(' ').replace(/\s+/g, ' '));
}
