import { fonts } from '../../scripts/licences.mjs';
export default async ({ page }) => {
  const all = fonts();
  await page.evaluate(async all => {
    const c = document.createElement('canvas').getContext('2d'), main = document.getElementById('main');
    main.style.cssText = 'display:block;padding:40px; font:22px/1.6 monospace;white-space:pre';
    main.textContent = '';
    for (const face of ['EB Garamond','Source Serif 4','Literata','Alegreya','Source Sans 3','Courier Prime','Atkinson Hyperlegible','OpenDyslexic']) {
      c.font = '1000px "' + face + '"'; await document.fonts.load(c.font);
      main.textContent += face + ' ' + c.measureText('x').actualBoundingBoxAscent + ' ' + all.find(x => x.family === face)?.licence + '\n';
    }
  },all);
};
