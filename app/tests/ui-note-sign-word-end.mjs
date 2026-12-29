// A note's sign (◆, ●, ...) must always stand after the whole word and never inside a word,
// even when the chosen passage ends mid-word.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-sign-test');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-sign-test',
  title: 'Margin Signs',
  author: 'Test Author',
  lang: 'en',
}));

const p1 = 'When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, and earned my living by the labor of my hands only. I don’t know why anyone would split a word in half.';
const filler = 'Some people have inquired about my mode of life, which some would call impertinent, though they do not appear to me at all impertinent, but, considering the circumstances, very natural and pertinent. ';

fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-sign-1', workId: 'w-sign-test', title: 'Economy', n: 1,
  blocks: [
    { kind: 'p', id: 't-sign-1:1', n: 1, text: p1 },
    ...Array.from({ length: 12 }, (_, i) => ({
      kind: 'p', id: `t-sign-1:${i + 2}`, n: i + 2, text: filler.repeat(3).trim(),
    })),
  ],
}));
await t.restart();

// Seed three notes on the left page of a facing spread:
// 1) mid-word ending inside "the" ("or rather th|e bulk")
// 2) mid-word ending inside contraction "don’t" ("I don|’t know")
// 3) whole-word ending ("in the woods")
const setup = await t.page('#reader/t-sign-1');
const postAnn = (body) => setup.evaluate(async (b) => {
  const r = await fetch('/api/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error('POST failed: ' + r.status);
  return (await r.json()).annotation;
}, body);

const idxThe = p1.indexOf('or rather the');
const midTheEnd = idxThe + 'or rather th'.length;
const mMid = await postAnn({
  textId: 't-sign-1', block: 't-sign-1:1', start: idxThe, end: midTheEnd,
  quote: p1.slice(idxThe, midTheEnd), kind: 'note', note: 'Mid-word mark inside the.',
});

const idxDont = p1.indexOf('I don’t');
const midDontEnd = idxDont + 'I don'.length;
const mDont = await postAnn({
  textId: 't-sign-1', block: 't-sign-1:1', start: idxDont, end: midDontEnd,
  quote: p1.slice(idxDont, midDontEnd), kind: 'note', note: 'Mid-word mark inside contraction.',
});

const idxWhole = p1.indexOf('in the woods');
const wholeEnd = idxWhole + 'in the woods'.length;
const mWhole = await postAnn({
  textId: 't-sign-1', block: 't-sign-1:1', start: idxWhole, end: wholeEnd,
  quote: p1.slice(idxWhole, wholeEnd), kind: 'note', note: 'Whole-word mark.',
});
await setup.context().close();

await t.runner.check('mid-word note signs stand after the whole word without pushing letters apart', async () => {
  const p = await t.page('#reader/t-sign-1', { w: 1280, h: 800, query: '?theme=proof&light=night' });
  await p.evaluate(() => window.AX.store.set('type', { turned: true }));
  await p.reload();
  await p.waitForSelector('.book.turned.narrow .mark-sign[data-no]');
  await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

  const res = await p.evaluate(([idMid, idDont, idWhole]) => {
    const blk = document.querySelector('[data-block="t-sign-1:1"]');
    const checkMid = (id, wordStartIdx, wordLen) => {
      const mark = blk.querySelector(`mark.hl[data-a~="${id}"]`);
      const sign = blk.querySelector(`.mark-sign[data-sign~="${id}"]`);
      // Measure letter spacing inside the target word: consecutive letters must sit right next to each other (no gap from a sign).
      const { rangeOf } = window.__testOffsets || {};
      const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('[data-x]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      let at = 0; const rects = [];
      const own = blk.dataset.shy === 'own';
      for (let n; (n = walk.nextNode());) {
        for (let i = 0; i < n.data.length; i++) {
          if (!own && n.data[i] === '\u00ad') continue;
          if (at >= wordStartIdx && at < wordStartIdx + wordLen) {
            const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
            rects.push(r.getClientRects()[0]);
          }
          at++;
        }
      }
      let maxInternalGap = 0;
      for (let i = 1; i < rects.length; i++) {
        if (Math.abs(rects[i].top - rects[i - 1].top) < 4) {
          maxInternalGap = Math.max(maxInternalGap, rects[i].left - rects[i - 1].right);
        }
      }
      const signRect = sign?.getBoundingClientRect();
      const lastLetter = rects.at(-1);
      // Sign must be on .mark-sign, NOT on mark.hl, and positioned at/after the last letter of the word.
      return {
        markHasNo: !!mark?.dataset.no,
        signHasNo: !!sign?.dataset.no,
        signNo: sign?.dataset.no || '',
        maxInternalGap: Math.round(maxInternalGap * 10) / 10,
        signAfterWord: !!(signRect && lastLetter && signRect.left >= lastLetter.right - 2),
        sameLineAsWordEnd: !!(signRect && lastLetter && Math.abs(signRect.top - lastLetter.top) < lastLetter.height),
      };
    };

    const wholeMark = blk.querySelector(`mark.hl[data-a~="${idWhole}"]`);
    const wholeSign = blk.querySelector(`.mark-sign[data-sign~="${idWhole}"]`);
    return {
      mid: checkMid(idMid, blk._text.indexOf('the bulk'), 3),
      dont: checkMid(idDont, blk._text.indexOf('don’t'), 5),
      wholeMarkHasNo: !!wholeMark?.dataset.no,
      wholeNoExtraSign: !wholeSign,
      textPreserved: blk._text.includes('or rather the bulk of them'),
    };
  }, [mMid.id, mDont.id, mWhole.id]);

  ok(!res.mid.markHasNo, 'mid-word mark.hl does not carry data-no');
  ok(res.mid.signHasNo && res.mid.signNo.length > 0, 'mid-word sign sits on .mark-sign: ' + res.mid.signNo);
  ok(res.mid.maxInternalGap < 2.5, '"the" letters are not pushed apart (gap ' + res.mid.maxInternalGap + 'px)');
  ok(res.mid.signAfterWord && res.mid.sameLineAsWordEnd, 'sign sits right after whole word "the"');

  ok(!res.dont.markHasNo, 'contraction mark.hl does not carry data-no');
  ok(res.dont.signHasNo, 'contraction sign sits on .mark-sign');
  ok(res.dont.maxInternalGap < 2.5, '"don’t" letters are not pushed apart (gap ' + res.dont.maxInternalGap + 'px)');
  ok(res.dont.signAfterWord && res.dont.sameLineAsWordEnd, 'sign sits right after whole contraction "don’t"');

  ok(res.wholeMarkHasNo, 'whole-word mark still carries data-no directly');
  ok(res.wholeNoExtraSign, 'whole-word mark emits no extra .mark-sign node');
  ok(res.textPreserved, 'block text untouched');
});

await t.runner.check('clicking .mark-sign opens the note in narrow facing-pages leaf mode', async () => {
  const p = await t.page('#reader/t-sign-1', { w: 1280, h: 800, query: '?theme=mordant&light=day' });
  await p.evaluate(() => window.AX.store.set('type', { turned: true }));
  await p.reload();
  await p.waitForSelector('.book.turned.narrow .mark-sign[data-no]');
  await p.locator(`.mark-sign[data-sign="${mMid.id}"]`).click();
  await p.waitForSelector('.reference-leaf .note');
  const noteText = await p.locator('.reference-leaf .note .nt').innerText();
  ok(noteText.includes('Mid-word mark inside the'), 'clicking .mark-sign opened the right note: ' + noteText);
});

await t.finish();
