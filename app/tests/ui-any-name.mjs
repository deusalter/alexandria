#!/usr/bin/env node
// UI test (part A): whatever a folder or note is called, it opens from the list, from a link, and from Search,
// after a reload and with Back. Media/templates, rename/trash/undo, and hand-typed % are in ui-any-name-b.mjs.
import { enc } from './helpers/any-name.mjs';
import { runAnyNameUi } from './helpers/any-name-ui.mjs';

const IN = '.nt-leaf .sheet';
const inside = (n) => `#human-memory/n/${enc(`F/${n}/inside.md`)}`;
const note = (n) => `#human-memory/n/${enc(`N/${n}.md`)}`;

await runAnyNameUi(async ({ must, each }) => {
  await each('a folder and what is in it, from the list, after a reload, with Back and forward', '/f/F', async ({ page, n, i, go, sees, press, is }) => {
    const folder = `#human-memory/f/${enc(`F/${n}`)}`;
    await go('#human-memory/f/F'); await press(folder, '.fp'); await is(folder); await press(inside(n)); await sees(`Zebra${i} on`, IN);
    await page.reload(); await sees(`Zebra${i} on`, IN); await page.goBack(); await is(folder); await page.locator(`a[href=${JSON.stringify(inside(n))}]`).first().waitFor(); await page.goForward(); await sees(`Zebra${i} on`, IN);
  });
  await each('a note, from a link in another', '/n/Links.md', async ({ page, n, i, go, sees, press }) => {
    for (const [href, words] of [[inside(n), `Zebra${i} on`], [note(n), `Quagga${i} by`]]) { await go('#human-memory/n/Links.md'); await press(href, IN); await sees(words, IN); }
    must((await page.title()).includes(n.trim().replace(/\s+/g, ' ')), 'the window is called ' + await page.title());
  });
  await each('from Search', '', async ({ page, i, sees }) => {
    await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(`Zebra${i}`);
    await page.locator('.fi-hit', { hasText: `Zebra${i} on` }).first().click(); await sees(`Zebra${i} on`, IN);
  });
});
