// The picker of "Move to another book" in a chapter's card, over a second book with two parts.
import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const book = (id, title, names, parts = []) => {
    const at = path.join(dir, 'manuscripts', id);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel', parts, chapters: names.map((t, i) => ({ id: `${id}/0${i + 1}`, n: i + 1, title: t, file: `0${i + 1}.md`, part: parts[0]?.n ?? null })) }));
    names.forEach((t, i) => fs.writeFileSync(path.join(at, `0${i + 1}.md`), `The ice held until the morning of the sounding.\n`));
  };
  book('ms-look', 'Long Tide', ['Ebb', 'Flow', 'Slack Water']);
  book('ms-look-pond', 'The Pond in Winter', ['Ice'], [{ n: 1, title: 'Ice' }, { n: 2, title: 'Thaw' }]);
  book('ms-look-salt', 'A Salt Year', ['Pan']);
}

export default async ({ page, shot, theme, light, base, headers }) => {
  await page.goto(`${base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#studio/ms-look/02`);
  await page.waitForSelector('.cm-content');
  await page.waitForTimeout(1500);
  const panel = page.locator('.pp-toc');
  for (let i = 0; i < 3 && !(await panel.isVisible()); i++) { await page.keyboard.press('Alt+c'); await page.waitForTimeout(900); }
  await shot('contents');
  const more = panel.getByRole('button', { name: 'Edit chapter' });
  if (!(await more.count())) return;
  await more.nth(1).evaluate((b) => b.click());
  await shot('card');
  await page.getByRole('button', { name: 'Move to another book' }).click();
  await page.waitForSelector('.pp-away [role=option]');
  await shot('books');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await shot('next');
};
