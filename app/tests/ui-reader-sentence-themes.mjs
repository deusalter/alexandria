// The line beside a chosen sentence, looked at in every theme by day and by night: alone in its browser, because every look is a picture.
import fs from 'node:fs';
import { openReader, equal } from './helpers/reader.mjs';
import { until, press } from './helpers/reader-sentence.mjs';

const t = await openReader();
await t.runner.check('a line stands beside it from its first line to its last, in every theme, and the pointer takes over from it', async () => {
  const p = await t.page('#reader/t-moby-dick-8', { scroll: true }); await press(p, 'j'); await press(p, 'j');
  const beside = () => p.evaluate(async () => {
    const { selected, rangeOf } = await import('/ui/reader/offsets.js'), x = selected(document.querySelector('.page-run')).parts[0], q = [...rangeOf(x.el, x.start, x.end).getClientRects()].filter((r) => r.width), l = [...document.querySelectorAll('.passage-line')].map((e) => e.getBoundingClientRect());
    return { n: l.length, top: Math.abs(l[0].top - Math.min(...q.map((r) => r.top))) < 2, bottom: Math.abs(l[0].bottom - Math.max(...q.map((r) => r.bottom))) < 2, off: Math.round(x.el.getBoundingClientRect().left - l[0].right) };
  });
  // The line as it is drawn against the paper as it is drawn: a page's own ground is not always the colour behind it.
  const contrast = async () => {
    const box = await p.locator('.passage-line').boundingBox(); if (!box || box.y + box.height / 2 < 0 || box.y + box.height / 2 > p.viewportSize().height - 1) return 0; const shot = await p.screenshot({ clip: { x: Math.round(box.x) - 5, y: Math.round(box.y + box.height / 2), width: 8, height: 1 } });
    return p.evaluate(async (png) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (x) => x.charCodeAt(0))])), c = Object.assign(document.createElement('canvas'), { width: 8, height: 1 }).getContext('2d'); c.drawImage(img, 0, 0); const d = c.getImageData(0, 0, 8, 1).data;
      const lum = (x) => [0, 1, 2].map((n) => d[x * 4 + n] / 255).map((n) => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((a, n, i) => a + n * [.2126, .7152, .0722][i], 0), paper = lum(0);
      return Math.max(...[4, 5, 6, 7].map((x) => (Math.max(lum(x), paper) + .05) / (Math.min(lum(x), paper) + .05)));
    }, shot.toString('base64'));
  };
  const faint = []; for (const theme of fs.readdirSync(new URL('../ui/themes', import.meta.url))) for (const light of ['day', 'night']) {
    await p.evaluate(([a, b]) => { AX.userSetTheme(a); AX.setLight(b); }, [theme, light]); await p.waitForFunction(() => document.querySelector('.passage-line')); let x; await until(async () => { x = await beside(); return x.n === 1 && x.top && x.bottom && x.off >= 7 && x.off <= 9; }, theme + ' ' + light).catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(x)); }); let seen = 0; for (let i = 0; i < 20 && (seen = await contrast()) < 3; i++) await p.waitForTimeout(50); if (seen < 3) faint.push(`${theme} ${light} ${seen.toFixed(1)}`);
  }
  equal(faint, [], 'too faint to be seen');
  await p.locator('.book[data-text="t-moby-dick-8"] .blk').nth(1).click({ position: { x: 60, y: 60 } }); equal(await p.locator('.passage-line').count(), 0, 'the pointer lets go');
});
process.exit(await t.finish());
