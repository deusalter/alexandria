// A painting that gives the things no colour: the app chooses it.
const BY = {
  celestial: { graph: 'celestial', title: 'Pale', sky: { colour: 'starry > 0.04 ? #e9e2cc : #101830' } },
  murmuration: { graph: 'murmuration', title: 'Pale', sky: { colour: 'near > 0.15 ? #e9e2cc : #101830' } },
  pixelfield: { graph: 'pixelfield', title: 'Pale islands', plate: { colour: 'land > 0.1 ? #e9e2cc : #101830' } },
};
export default async ({ page, place }) => {
  await page.evaluate(async c => {
    const win = [...document.querySelectorAll('#graph-host iframe')].find(f => !f.hidden).contentWindow;
    await win.graph.wear(c);
  }, BY[place.split('/')[1]]);
  await page.waitForTimeout(1500);
};
