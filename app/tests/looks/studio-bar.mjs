// The Studio's left bar: a book with chapters, some only planned, one source cited and one question asked.
import fs from 'node:fs';
import path from 'node:path';

const MS = 'ms-founders';
const CHAPTERS = [['The Salt Office', 'The clerk counted the sacks twice [@hull1900].'], ['Low Water', 'At half ebb the stake stood clear of the reeds.'], ['A Letter From Home', 'She read it on the stairs.'], ['The Weir', 'Rain fell on the drying boards.'], ['Commissioners', ''], ['What Corviston Knew', ''], ['The Founder Returns', '']];

export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts', MS);
  fs.mkdirSync(at, { recursive: true });
  const chapters = CHAPTERS.map(([title, text], i) => {
    const nn = String(i + 1).padStart(2, '0'), file = `${nn}-${title.toLowerCase().replace(/\W+/g, '-')}.md`;
    fs.writeFileSync(path.join(at, file), text ? (text + '\n\n').repeat(6) : '');
    return { id: `${MS}/${nn}`, n: i + 1, title, file };
  });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: "The Founder's Daughter", kind: 'novel', parts: [], chapters }, null, 2));
}

export default async ({ page, base, headers }) => {
  const send = (url, body) => fetch(base + url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const had = await (await fetch(base + '/api/scholar/projects', { headers })).json();
  if (!had.projects?.some((p) => p.manuscriptId === MS)) {
    const { project } = await send('/api/scholar/projects', { title: "The Founder's Daughter", manuscriptId: MS });
    await send(`/api/scholar/projects/${project.id}/notes`, { type: 'question', title: 'Who rang the bell?' });
    await page.reload();
  }
  await page.waitForSelector('.page.studio-table, .writing-page .cm-content');
  if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await page.click('#rail-edge');
  await page.waitForFunction(() => document.querySelectorAll('#rail-here .rh-tools-grid .rh-item:not([hidden])').length === 6, null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
};
