// The Type panel: its title first, then each group beside its name, in the order they are reached for, and measures that slide.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']), { check } = t.runner;
const book = '#reader/t-moby-dick-1';
const open = async (o) => { const p = await t.page(book, o); await p.keyboard.press('Alt+y'); await p.waitForSelector('.type-sheet .dial-track'); await p.waitForSelector('.type-sheet .face-option'); return p; };
const value = (p, k) => p.locator(`.type-sheet .dial[data-k=${k}]`).getAttribute('aria-valuenow');

for (const [w, h] of [[1280, 800], [1920, 1080]]) {
  await check(`${w}x${h}: title, Page, Letters, a row for each choice, each whole, in that order, nothing of the old controls gone`, async () => {
    const p = await open({ w, h });
    const got = await p.evaluate(() => {
      const el = document.querySelector('.type-sheet'), box = (s) => el.querySelector(s).getBoundingClientRect(), sheet = el.getBoundingClientRect();
      const parts = ['.type-title', '[aria-label=Page]', '.faces', '[aria-label=Pages]', '[aria-label="Right edge"]', '[aria-label=Show]'].map(box);
      return {
        order: parts.every((b, i) => !i || parts[i - 1].bottom <= b.top + 1),
        names: [...el.querySelectorAll('.type-name, .faces-head strong')].filter((x) => x.offsetParent).map((x) => x.textContent),
        outside: [...el.querySelectorAll('button, .dial, input[type=range]')].filter((x) => x.offsetParent && !x.closest('.faces-rows')).filter((x) => { const b = x.getBoundingClientRect(); return b.left < sheet.left - 1 || b.right > sheet.right + 1 || b.bottom > sheet.bottom + 1; }).map((x) => x.textContent || x.className),
        dials: [...el.querySelectorAll('.type-dials .dial')].map((x) => x.dataset.k),
        keys: [...el.querySelectorAll('.type-choices [data-k]')].map((x) => x.dataset.k).filter((k) => k !== 'voice'),
        scrolls: el.scrollHeight - el.clientHeight,
        // Each number ends where the rules end, inside its row.
        numbers: [...el.querySelectorAll('.type-dials .dial-v')].map((x) => Math.round(x.getBoundingClientRect().right - box('[aria-label=Page]').right)),
        air: [box('.type-title').top - sheet.top, box('.type-title').left - sheet.left].map(Math.round),
      };
    });
    ok(got.order, 'one group under another');
    equal(got.names.filter((n) => n !== 'Voice'), ['Page', 'Letters', 'Pages', 'Right edge', 'Show'], 'names');
    ok(got.numbers.every((n) => n <= 1 && n >= -2), `numbers end on the rule: ${got.numbers}`);
    ok(got.air[0] >= got.air[1] * .8, `air over the title as at its left: ${got.air}`);
    equal(await p.locator('.type-sheet .type-title').innerText(), 'Reading', 'its own title');
    equal(got.outside, [], 'nothing outside the panel');
    equal(got.dials, ['size', 'leading', 'chars'], 'the measures');
    equal(got.keys, ['turned', 'edge', 'numbers', 'time'], 'the switches');
    ok(got.scrolls <= 1, `the panel itself does not scroll: ${got.scrolls}`);
  });
}

await check('a measure slides with the mouse, and the keys and the two signs still work it', async () => {
  const p = await open({});
  const track = p.locator('.type-sheet .dial[data-k=size] .dial-track'), b = await track.boundingBox();
  await p.mouse.click(b.x + b.width - 2, b.y + b.height / 2);
  await p.waitForSelector('.type-sheet .dial[data-k=size][aria-valuenow="24"]');
  equal(await p.locator('.type-sheet .dial[data-k=size] .dial-v').innerText(), '24', 'the number beside it');
  await p.mouse.click(b.x + 2, b.y + b.height / 2);
  await p.waitForSelector('.type-sheet .dial[data-k=size][aria-valuenow="17"]');
  await p.locator('.type-sheet .dial[data-k=size]').focus();
  await p.keyboard.press('ArrowRight');
  equal(await value(p, 'size'), '18', 'arrow key');
  await p.locator('.type-sheet .dial[data-k=size] button', { hasText: '+' }).click();
  equal(await value(p, 'size'), '19', 'the plus');
});

await t.finish();
