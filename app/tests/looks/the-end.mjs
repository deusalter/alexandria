// The last page of a book, and the app after it. For look-on-github.mjs, from app/: library do=tests/looks/the-end.mjs
export default async ({ page: p, shot }) => {
  const rest = (ms = 900) => p.waitForTimeout(ms), go = async (hash) => { await p.evaluate((h) => AX.go(h), hash); await rest(1200); };
  const last = await p.evaluate(() => [ALEXANDRIA.get('w-moby-dick').anchorTexts.at(-1), ALEXANDRIA.get('w-frankenstein').anchorTexts[9], ALEXANDRIA.get('w-heart-of-darkness').anchorTexts.at(-1)]);
  await go('#reader/' + last[1]); await p.mouse.move(640, 400); for (let i = 0; i < 6; i++) { await p.mouse.wheel(0, 500); await rest(250); }
  await go('#reader/' + last[2]); await p.keyboard.press('End'); await rest(); await shot('heart-end');
  await go('#reader/' + last[0]); await p.keyboard.press('End'); await rest(); await shot('moby-end'); await p.keyboard.press(']'); await rest(); await p.keyboard.press('Space'); await rest(); await shot('moby-on');
  await p.evaluate(async () => { const { store } = await import('/ui/js/store.js'); store.set('morning', null); }); await go('#morning'); await rest(); await shot('morning');
  await go('#library/w-moby-dick'); await rest();
};
