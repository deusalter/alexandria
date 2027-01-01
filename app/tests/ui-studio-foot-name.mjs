// Away from where you were, the foot of the Studio still says which chapter this is: its name stays, and the way back stands beside it.
import { equal, openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;
const words = Array.from({ length: 60 }, (_, i) => `The tide came in on day ${i + 1} and the keeper wrote it down.`).join('\n\n');
const LONG = { title: 'Long Tide', parts: [], chapters: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: i === 8 ? 'The winter the harbour froze from wall to wall' : `Night ${i + 1}`, text: words })) };

const look = (p) => p.evaluate(() => {
  const box = (e) => e?.getBoundingClientRect(), foot = document.querySelector('.desk-host .read-foot'), place = foot.querySelector('.read-place');
  const parts = [...foot.querySelectorAll('.acts button, .read-place > *')].map((e) => ({ e, r: box(e) })).filter(({ r }) => r.width > 0 && r.height > 0);
  const over = [];
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) over.push(`${a.e.textContent}|${b.e.textContent}`); }));
  const name = place.querySelector('.read-name'), back = place.querySelector('.way-back');
  return { name: name?.textContent || '', nameShown: Boolean(name) && box(name).width >= 40, back: back?.textContent || '', backWhole: Boolean(back) && back.scrollWidth <= back.clientWidth + 1, over, inside: parts.every(({ r }) => r.left >= -1 && r.right <= innerWidth + 1), chosen: /chosen/.test(place.querySelector('.read-n')?.textContent || '') };
});

for (const [width, height] of [[1024, 700], [1280, 800], [1920, 1080]]) {
  await check(`after a jump the foot keeps the chapter's name beside the way back, ${width}x${height}, type size 20`, async () => {
    const a = await t.archive(LONG);
    await a.api('PUT', '/api/state', { entries: [{ key: 'type', value: { size: 20 } }] });
    const p = t.watch(await (await t.context({ viewport: { width, height } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForSelector('.desk-host .cm-content');
    await p.waitForFunction(() => document.querySelector('.desk-host .read-name')?.textContent === 'Night 1' || getComputedStyle(document.querySelector('.desk-host .read-name')).display === 'none');
    await p.evaluate((ms) => { location.hash = `#studio/${ms}/09`; }, t.MS);
    await p.waitForSelector('.desk-host .read-place .way-back');
    const check_ = async (when) => {
      let now;
      for (let i = 0; i < 40; i++) { now = await look(p); if (now.nameShown && now.backWhole && !now.over.length && now.inside && now.name.startsWith('The winter')) break; await p.waitForTimeout(100); }
      ok(now.name.startsWith('The winter the harbour'), `${when}: the name says where you are, got ${JSON.stringify(now)}`);
      ok(now.nameShown, `${when}: the name is on screen: ${JSON.stringify(now)}`);
      ok(now.back.startsWith('Back to ') && now.backWhole, `${when}: the way back is whole: ${JSON.stringify(now)}`);
      equal(now.over, [], `${when}: nothing overlaps`);
      ok(now.inside, `${when}: nothing leaves the window`);
      return now;
    };
    await check_('after the jump');
    await p.locator('.desk-host .cm-content').focus();
    for (let i = 0; i < 6; i++) await p.keyboard.press('Shift+ArrowDown');
    await p.waitForTimeout(200);
    await check_('with words chosen');
    await p.close();
  });
}

await t.finish();
