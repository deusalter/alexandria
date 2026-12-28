// library empty do=tests/looks/reader-reference.mjs
import { createSampleEpub } from '../ui-harness.mjs';
import { select } from '../helpers/reader.mjs';

const ref = n => '<a href="ch2.xhtml#fn-' + n + '" id="fnref-' + n + '" role="doc-noteref"><sup>' + n + '</sup></a>';
const text = (n, words) => '<a id="fn-' + n + '" href="ch1.xhtml#fnref-' + n + '">[' + n + ']</a> ' + words;
export const bells = () => createSampleEpub({ title: 'The Bell Book', author: 'Walter Bell', chapters: [
  { title: 'The watch', body: [
    'The bell lay flat in the mud, half full of rain. A kingfisher flew out from under the bridge' + ref(1) + ' and neither of us spoke.' + ref(2),
    'A line of <em>green paint</em> ran the length of the boat. At dusk we pushed away from the bank and the sound of the river changed.',
    'All winter the ferryman kept a blue saucer on the windowsill. Into it he dropped the coins that had crossed the water twice.',
    'The last passenger was a boy carrying a clock under one arm. Nobody could remember having seen him on the outward journey.',
    'There were two villages here before the reservoir. They had shared a school, a common pasture and a small cemetery beside the old road.',
    'In the hour before dawn I woke to the sound of nails being driven into wood, a sound as regular as the swing of the pendulum.',
  ] },
  { title: 'Notes', body: [text(1, 'The chapel bell was recovered in 1896. It is now at the school.'), text(2, 'From a letter dated 17 March.')] },
] });

export async function write(p) {
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned .fnref');
  await p.evaluate(() => document.fonts.ready);
  const block = await p.locator('.column .blk:has(.fnref)').first().getAttribute('data-block');
  await select(p, block, 'kingfisher flew out');
  await p.locator('.selbar:visible').getByRole('button', { name: 'Note', exact: true }).click();
  await p.waitForFunction(() => document.activeElement?.matches('.nt'));
  await p.keyboard.insertText('Is the bell still there?');
}

export default async ({ page: p, shot }) => {
  await p.locator('.lib-picker').first().setInputFiles({ name: 'Bells.epub', mimeType: 'application/epub+zip', buffer: bells() });
  await p.waitForFunction(() => window.ALEXANDRIA?.works?.some(w => w.title === 'The Bell Book'));
  await p.evaluate(() => AX.go('#reader/' + ALEXANDRIA.works.find(w => w.title === 'The Bell Book').id));
  await p.waitForSelector('.book .blk');
  await write(p);
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('mark.hl')?.dataset.a && !document.querySelector('mark.hl').dataset.a.includes('draft-'));
  await p.locator('mark.hl').first().click();
  await shot('own');
  await p.keyboard.press('Escape');
  await p.locator('.column .fnref').first().click();
};
