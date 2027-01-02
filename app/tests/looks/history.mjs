// History with two months of days and two named versions.
import fs from 'node:fs';
import path from 'node:path';

const MS = 'ms-founders';
export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts', MS);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, '01-low-water.md'), 'At half ebb the stake stood clear of the reeds.\n\nShe read it on the stairs.\n');
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: "The Founder's Daughter", kind: 'novel', parts: [], chapters: [{ id: `${MS}/01`, n: 1, title: 'Low Water', file: '01-low-water.md' }] }));
}

export default async ({ page, base, headers }) => {
  const send = async (method, url, body) => (await fetch(base + url, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const versions = await send('GET', `/api/manuscripts/${MS}/versions`);
  if (!versions.some((v) => v.name)) {
    await send('POST', `/api/manuscripts/${MS}/versions`, { name: 'Before the gulls' });
    const { texts } = await send('GET', `/api/manuscripts/${MS}/draft`);
    await send('PUT', `/api/manuscripts/${MS}/chapters/1`, { text: 'At half ebb the stake stood clear of the reeds.\n\nShe read it twice on the stairs, and the gulls came back.\n', expectedRev: texts['01'].rev });
    await send('POST', `/api/manuscripts/${MS}/versions`, { name: 'Sent to the reader' });
  }
  const days = [3, 4, 5, 9, 10, 12, 17, 18, 19, 20, 24, 30, 33, 34, 40, 41, 47, 55].map((ago, i) => ({ day: new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10), written: 120 + ((i * 397) % 1300), out: 0 })).reverse();
  await page.route('**/days', (r) => r.fulfill({ json: { today: new Date().toISOString().slice(0, 10), words: 9000, before: 0, days, target: null } }));
  await page.route(/\/versions$/, async (r) => {
    if (r.request().method() !== 'GET') return r.continue();
    const got = await r.fetch();
    await r.fulfill({ response: got, json: (await got.json()).map((v) => (v.name ? { ...v, at: new Date(Date.now() - (v.name === 'Before the gulls' ? 33 : 10) * 864e5).toISOString() } : v)) });
  });
  await page.reload();
  await page.waitForSelector('.desk-panel.history:not([hidden]) .ht-list [aria-selected=true]', { timeout: 20000 });
  await page.click('.ht-named:has-text("Before the gulls")').catch(() => {});
  await page.waitForTimeout(900);
};
