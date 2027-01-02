#!/usr/bin/env node
// UI test: what you do not touch in a note stays to the letter. Made-up notes with every kind of Markdown and mixed line
// ends (helpers/odd-notes.mjs) are opened block by block, a sign is written in, taken out again, and every box is ticked.
import fs from 'node:fs';
import path from 'node:path';
import { oddNote } from './helpers/odd-notes.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const MANY = +process.env.ALEX_ODD_NOTES || 160;
let srv = null,
  browser = null;

/** In the page: what goes wrong with these notes, [[number, text]]. */
async function tryAll(notes) {
  const { sheet } = await import('/ui/js/mind/sheet.js'),
    { h } = await import('/ui/js/dom.js'),
    ctx = { link: (t, s) => h('a', { href: '#' }, s), tag: t => h('button', null, t), address: (x, k) => h('a', null, k), embed: t => h('span', null, t) },
    host = h('div', { class: 'scroller' }),
    wrong = [];
  document.body.append(host);
  let s = null;
  for (const [n, text] of notes) {
    const err = what => wrong.push(`note ${n}: ${what}`),
      fresh = () => {
        s?.destroy();
        s = sheet({ text, ctx, onChange() {} });
        host.replaceChildren(s.el);
        return [...s.el.querySelectorAll(':scope > .md-block')];
      },
      write = (box, v) => {
        box.value = v;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      };
    const blocks = fresh().length;
    if (s.text() !== text) err('opened, it is not what it was');
    for (let i = 0; i < blocks; i++) {
      const table = fresh()[i].classList.contains('md-table'),
        cells = table ? fresh()[i].querySelectorAll('th, td').length : 1;
      for (let c = 0; c < cells; c++) {
        const d = fresh()[i];
        // Properties open one value at a time. Source edits the whole block, including comments and line ends.
        const target = table ? d.querySelectorAll('th, td')[c] : d.querySelector('.md-props-raw') || d;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1, clientY: 1 }));
        const box = s.el.querySelector('.md-edit');
        if (!box) return [...wrong, `note ${n}: block ${i} does not open`];
        const v = box.value,
          half = v.length >> 1;
        write(box, v.slice(0, half) + 'Ω' + v.slice(half));
        const now = s.text();
        if (table) {
          // the columns may be put in line again, in this row and in no other
          const [a, b] = [now, text].map(t => t.split(/(?<=\n)/));
          if (a.length !== b.length || a.filter((l, k) => l !== b[k]).length !== 1) err(`block ${i}, cell ${c}: other rows changed`);
        } else if (now.replace('Ω', '') !== text) err(`block ${i}: more changed than one sign`);
        write(box, v);
        s.close();
        if (s.text() !== text) err(`block ${i}: taken out again, it is not what it was`);
      }
    }
    fresh();
    const boxes = s.el.querySelectorAll('.md-box').length;
    for (let i = 0; i < boxes; i++) {
      fresh();
      const box = s.el.querySelectorAll('.md-box')[i],
        name = /task\d+/.exec(box.closest('li').textContent)[0],
        at = text.indexOf(`] ${name} `) - 1,
        sign = box.getAttribute('aria-checked') === 'true' ? ' ' : 'x';
      box.click();
      if (s.text() !== text.slice(0, at) + sign + text.slice(at + 1)) err(`${name}: more changed than its box`);
      s.undo();
      if (s.text() !== text) err(`${name}: one step back is not what it was`);
    }
  }
  s?.destroy();
  host.remove();
  return wrong;
}

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes'),
    file = path.join(root, 'Odd.md'),
    odd = '\uFEFF---\r\ntitle: Tide  # yours\ntags: [a,  b]\r\n---\n\r\nThe tide\r\nis  \nout.\r\n\n- [ ] Dig \r\n\t* [x] Sow\n\r\nOld\rlines\r\n';
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(file, odd);
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Odd.md`);
  await page.waitForSelector('.sheet .md-box');
  let now = odd;
  /** Waits until these words are in the file, and sees that nothing else in it is another than it was. */
  const saved = async (words, without) => {
    await waitForCondition(() => fs.readFileSync(file, 'utf8').includes(words), `“${words}” was not saved`);
    const was = now;
    now = fs.readFileSync(file, 'utf8');
    must(without(now) === was, JSON.stringify(now));
  };

  await runner.check('a word typed into a note with mixed line ends is all that changes in its file', async () => {
    await page.locator('.sheet p', { hasText: 'The tide' }).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Now');
    await saved(' Now', t => t.replace(' Now', ''));
  });

  await runner.check('a new line leaves the ends of the others alone, and a ticked box changes one sign', async () => {
    await page.keyboard.type('\nthen');
    await saved('then', t => t.replace(/then\r?\n/, ''));
    await page.locator('.sheet .md-box').first().click();
    await saved('[x] Dig', t => t.replace('[x] Dig', '[ ] Dig'));
  });

  await runner.check('Ctrl+Z brings lines back with the ends they had, and an empty line stays a line', async () => {
    fs.writeFileSync(path.join(root, 'Two.md'), '# One\r\rone\r\ntwo\nthree\r\nfour\n\n# Two\r\rword\n\r\nlast\n');
    const two = path.join(root, 'Two.md'), was = fs.readFileSync(two, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Two.md`);
    await page.locator('.sheet p', { hasText: 'three' }).click();
    await page.keyboard.press('Control+Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Delete');
    await waitForCondition(() => !fs.readFileSync(two, 'utf8').includes('three'), 'the lines are still in the file');
    await page.keyboard.press('Control+z');
    await waitForCondition(() => fs.readFileSync(two, 'utf8').includes('three'), 'the lines did not come back');
    must(fs.readFileSync(two, 'utf8') === was, JSON.stringify(fs.readFileSync(two, 'utf8')));
    const said = await page.evaluate(async () => {
      const { withEnds, endsOf, plain, carry } = await import('/ui/js/mind/line-ends.js'), { blocksOf } = await import('/ui/js/mind/markdown.js');
      const text = 'a\rword\nb\r\n', less = 'a\n\nb\n', out = withEnds(less, carry(endsOf(text), plain(text), less));
      const old = '# One\r\rwords\r\n# Two\r';
      return [plain(out) === less, JSON.stringify(blocksOf(old).map(b => old.slice(b.start, b.end)))];
    });
    must(said[0], 'an empty line went away');
    must(said[1] === '["# One","words","# Two"]', said[1]);
  });

  await runner.check(`${MANY} made-up notes: one sign written, one box ticked, and every other byte is the same`, async () => {
    const notes = Array.from({ length: MANY }, (_, i) => [i, oddNote(i)]),
      wrong = [];
    for (let i = 0; i < notes.length; i += 20) wrong.push(...(await page.evaluate(tryAll, notes.slice(i, i + 20))));
    must(!wrong.length, `${wrong.length}: ${wrong.slice(0, 5).join('; ')}`);
  });

  await runner.check('no page errors', () => must(!errors.length, errors.join('\n')));
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);
