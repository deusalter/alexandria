// First key to first answer, on 499 generated books and one containing the passage.
import { generateSyntheticArchive } from '../../scripts/seed-generator.mjs';
import { createSampleEpub, importEpubApi } from '../ui-harness.mjs';

export async function prepare(archiveDir) {
  await generateSyntheticArchive({ archiveDir, books: 499, chapters: 4, notes: 25, manuscripts: 1, memories: 12, seed: 7, quiet: true });
}

export async function furnish(base, headers) {
  const quote = 'blue saucer on the windowsill';
  const { texts } = await importEpubApi(base, createSampleEpub({ title: 'Letters from the Coast', author: 'Ada Wick', chapters: [
    { title: 'The lodging', body: ['At six the bells rang.', 'The innkeeper left a blue saucer on the windowsill. I took it for a sign.', 'A ship sailed out of the harbour.'] },
    { title: 'The boat', body: ['Queequeg went aboard at noon. Nobody saw him go.', 'They called after Queequeg, but no one answered.'] },
    { title: 'The signal', body: ['At the foot of the windowsill, a piece of blue china caught the light.'] },
  ] }), 'letters.epub');
  const textId = texts[0];
  const data = await (await fetch(base + '/api/texts/' + textId, { headers })).json();
  const block = (data.text || data).blocks.find(b => b.text.includes(quote)), start = block.text.indexOf(quote);
  const r = await fetch(base + '/api/annotations', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textId, block: block.id, start, end: start + quote.length, quote, kind: 'mark' }) });
  if (!r.ok) throw new Error('Mark: ' + r.status);
}

export default async function walk({ base, headers, page, shot }) {
  await furnish(base, headers);
  await page.reload();
  await page.waitForFunction(() => window.ALEXANDRIA?.works.length >= 500 && ALEXANDRIA.annotations.some(a => a.quote === 'blue saucer on the windowsill'));
  await page.keyboard.press('Control+k');
  const field = page.locator('#finder input');
  async function measure(q) {
    await field.fill('');
    await field.evaluate((input, q) => {
      const hits = document.querySelector('#hits');
      input.addEventListener('keydown', () => { window.began = performance.now(); }, { once: true });
      window.result = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          if (input.value !== q) return;
          const row = hits.querySelector('.fi-hit:not(.new)');
          if (!row && hits.getAttribute('aria-busy') !== 'false') return;
          resolve(Math.round(performance.now() - window.began));
          observer.disconnect();
        });
        observer.observe(hits, { childList: true, attributes: true });
      });
    }, q);
    await page.keyboard.type(q);
    await page.waitForSelector('#hits[aria-busy=false]');
    return page.evaluate(() => window.result);
  }
  for (const q of ['blue dish windowsill', 'Quequeg', 'blue saucer windowsill']) {
    const times = [];
    for (let i = 0; i < 5; i++) {
      // Reopen on an empty field so the last answer isn't served from cache.
      await field.fill('');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+k');
      times.push(await measure(q));
    }
    const median = [...times].sort((a, b) => a - b)[2];
    await shot(q + ' ' + median + 'ms (' + times.join(', ') + ')');
  }
}
