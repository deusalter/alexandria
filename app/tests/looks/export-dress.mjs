// export/ms-shore empty do=tests/looks/export-dress.mjs
import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts', 'ms-shore');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({
    id: 'ms-shore', title: 'The Sound', kind: 'novel',
    chapters: [{ n: 1, title: 'Landfall', file: '01.md' }],
  }));
  fs.writeFileSync(path.join(at, '01.md'), [
    'The first light was a <mark>faint glimmer</mark> on the water. I could read the name of the boat, <span class="smallcaps">Sea Swallow</span>, in the glass.',
    '*Windward, the salt in our eyes,  \nLeeward, the shore.*',
    'She had written <u>due west</u> over ~~east~~ in the margin, and underlined it twice. **Wait** for the tide.',
    '*I should have known.',
    'A bell sounded. We were home.',
  ].join('\n\n'));
}
export default async ({ page, shot }) => {
  await page.click('.press-kinds [data-id=pdf]');
  await page.waitForFunction(() => {
    const frame = document.querySelector('.press-frame:not(.coming)');
    return frame?.src.includes('format=pdf') && !document.querySelector('.press-frame.coming') && AX.state.place.press.info;
  });
  await page.focus('.press-hold'); await page.keyboard.press('End');
  await page.evaluate(() => {
    const doc = document.querySelector('.press-frame').contentDocument;
    const mark = doc.querySelector('mark'), lead = doc.querySelector('span.lead-in');
    if (!mark || doc.defaultView.getComputedStyle(mark).backgroundColor !== 'rgb(255, 255, 0)') throw Error('Missing highlight');
    if (lead && doc.defaultView.getComputedStyle(lead).backgroundColor === 'rgb(255, 255, 0)') throw Error('Yellow lead-in');
  });
  await shot('print');
  await page.click('.press-kinds [data-id=docx]');
  await page.waitForFunction(() => {
    const frame = document.querySelector('.press-frame:not(.coming)');
    return frame?.src.includes('format=docx') && !document.querySelector('.press-frame.coming') && AX.state.place.press.info;
  });
  await page.focus('.press-hold');
  await page.keyboard.press('End');
  await page.evaluate(() => document.querySelector('.press-frame').contentDocument.fonts.ready);
};
