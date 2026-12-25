// Pixelfield with a book chosen, let go again, wearing what an agent made of it, and one Step back.
export default async ({ page, shot }) => {
  const g = f => page.evaluate(`(() => { const w = document.querySelector('#graph-host iframe:not([hidden])').contentWindow; return (${f})(w); })()`);
  const rest = async () => { for (let i = 0; i < 120 && !(await g('w => !!(w.__pf?.state && w.graph.resting() && w.__pf.titles().length)')); i++) await page.waitForTimeout(500); await page.waitForTimeout(500); };
  await rest(); await shot('before');
  const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox(), t = await g('w => w.__pf.titles().map(t => ({ name: t.name, box: t.box }))');
  console.log(JSON.stringify(t.map(o => o.name)));
  const one = t.find(o => /Moby/i.test(o.name)) || t[0];
  await page.mouse.click(box.x + (one.box[0] + one.box[2]) / 2, box.y + (one.box[1] + one.box[3]) / 2);
  await page.waitForTimeout(1500); await rest(); console.log('high', await g('w => w.__pf.high()')); await shot('chosen');
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500); await rest(); console.log('high', await g('w => w.__pf.high()')); await shot('letgo');
  const made = { graph: 'pixelfield', title: 'Ember', plate: { colour: 'land > dither ? mix(#7a1030, #ff9040, land) : #160a10' }, ties: { colour: '#ffe0a0', seen: '0.9' }, thing: { colour: '#ffd080' } };
  console.log('worn', await g(`w => w.graph.wear(${JSON.stringify(made)})`)); await page.waitForTimeout(1500); await rest(); await shot('worn');
  console.log('off', await g('w => w.graph.wear(null)')); await page.waitForTimeout(1200); await rest(); await shot('off');
};
