// Where the things of a graph lie, by what the picture knows of a place: a band of colour for each tenth.
const by = name => `${name} < 0.05 ? #000000 : ${name} < 0.1 ? #1010a0 : ${name} < 0.2 ? #0060ff : ${name} < 0.3 ? #00a040 : ${name} < 0.4 ? #a0c000 : ${name} < 0.7 ? #b0b0b0 : #ffffff`;
const BANDS = {
  celestial: { graph: 'celestial', title: 'Bands', sky: { colour: by('starry') }, star: { colour: '#ff1000', size: 2 } },
  murmuration: { graph: 'murmuration', title: 'Bands', sky: { colour: by('near') }, bird: { colour: '#ff1000' } },
  pixelfield: { graph: 'pixelfield', title: 'Bands', plate: { colour: by('land') }, thing: { colour: '#ff1000' } },
};
export default async ({ page, place }) => {
  const which = place.split('/')[1];
  const said = await page.evaluate(async c => {
    const win = [...document.querySelectorAll('#graph-host iframe')].find(f => !f.hidden).contentWindow;
    return String(await win.graph.wear(c));
  }, BANDS[which]);
  if (said !== 'true') throw new Error('worn: ' + said);
  await page.waitForTimeout(1500);
};
