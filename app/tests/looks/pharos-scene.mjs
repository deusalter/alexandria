// Live screenshots of The Pharos arrival scene (steps 0, 1, 2 + Settings entry).
// From app/: node scripts/look-on-github.mjs library mordant day 1280x800 1920x1080 empty do=tests/looks/pharos-scene.mjs
export default async ({ page, shot }) => {
  const base = page.url().split('#')[0];
  for (const step of [0, 1, 2]) {
    await page.goto(`${base}#pharos?step=${step}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.pharos .ph-canvas');
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.ready,
        document.fonts.load('italic 400 72px "IM Fell Double Pica"'),
        document.fonts.load('400 18px "Alegreya"'),
      ]).catch(() => {});
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await shot(`pharos-step-${step}`);
  }
  await page.goto(`${base}#settings/about`, { waitUntil: 'load' });
  await page.waitForSelector('.page.settings .set-about');
  await shot('settings-about');
};
