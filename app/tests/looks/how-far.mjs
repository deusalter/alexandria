// Books that were read in: how far, by the place the Reader keeps in each. The app is opened without its state here, so the page is told.
const FAR = { moby: .46, walden: .71, frankenstein: .985, comedy: .12, emerson: .3, origin: .06 };
export default async ({ page, shot }) => {
  await page.evaluate(async (far) => {
    for (const w of ALEXANDRIA.works) { const n = Object.entries(far).find(([k]) => w.id.includes(k))?.[1]; if (n) AX.store.set('place.' + w.id, { textId: ALEXANDRIA.textsOf(w.id)[Math.floor(ALEXANDRIA.textsOf(w.id).length * n)].id, block: null, at: 0, book: n }); }
    (await import('/ui/js/router.js')).redraw();
  }, FAR);
  await page.waitForTimeout(700); await shot('shelf');
};
