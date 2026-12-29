// A long novel in the running app: a chapter is carried from the end of the contents to the beginning in one pull, and
// where you have chosen with the mouse who or what an agent reads, you write on.
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const LONG = { title: 'Boats', chapters: Array.from({ length: 45 }, (_, i) => ({ n: i + 1, title: 'Leaf ' + (i + 1), text: 'Wen counted the boats.' })) };
await studioSuite(({ t, check, open, here, within }) => [
  () => check('held at the edge of Contents, a chapter goes on past those in sight without the hand moving, down to the first and up to the last', async () => {
    const a = await t.archive(LONG), p = await open(a, `/${t.MS}/40`); await here(p); await p.keyboard.press('Alt+c'); await p.waitForSelector('#desk-list:focus');
    const row = (name) => p.evaluate((name) => { const r = [...document.querySelectorAll('#desk-list .pp-row')].find((x) => x.querySelector('.pp-t')?.textContent === name).getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; }, name), names = () => p.$$eval('#desk-list .pp-t', (l) => l.map((x) => x.textContent)), box = await p.locator('#desk-list').boundingBox();
    const rolled = () => p.evaluate(() => { const l = document.querySelector('#desk-list'); return [l.scrollTop <= 0, l.scrollTop >= l.scrollHeight - l.clientHeight - 1]; });
    const from = await row('Leaf 40'); await p.mouse.move(from.x, from.y); await p.mouse.down(); await p.mouse.move(from.x, from.y - 12); await p.mouse.move(from.x, box.y + 6);
    await within(async () => (await rolled())[0], 'at the first'); const first = await row('Leaf 1'); await p.mouse.move(from.x, first.y - 6); await p.mouse.up();
    await within(async () => (await names())[0] === 'Leaf 40', 'put before all others'); equal((await names()).length, 45, 'and none is lost'); await within(() => a.meta().chapters[0].title === 'Leaf 40', 'in the archive');
    await p.keyboard.press('Control+z'); await within(async () => (await names())[39] === 'Leaf 40', 'one undo');
    // A frame counts as a sixtieth of a second, however long a full computer takes for it.
    await p.evaluate(() => { const own = requestAnimationFrame.bind(window); let last = 0, t = 0; window.requestAnimationFrame = (fn) => own((now) => { if (now !== last) { last = now; t += 1000 / 60; } fn(t); }); });
    // The list is drawn once more after an undo, and shows what came back: only then it is held somewhere else.
    await p.evaluate(async () => { const l = document.querySelector('#desk-list'); for (let still = 0; still < 20;) { if (l.scrollTop === 400) still++; else { l.scrollTop = 400; still = 0; } await new Promise((r) => setTimeout(r, 20)); } });
    const edge = await p.evaluate(() => { const l = document.querySelector('#desk-list'), box = l.getBoundingClientRect(), all = [...l.querySelectorAll('.pp-row')]; const last = all.findLast((r) => r.getBoundingClientRect().bottom <= box.bottom); return all.indexOf(last); }), [mine, next] = [edge - 1, edge].map((i) => 'Leaf ' + (i + 1)), one = await row(mine), after = await row(next), top0 = await p.evaluate(() => document.querySelector('#desk-list').scrollTop); await p.mouse.move(one.x, one.y); await p.mouse.down(); await p.mouse.move(one.x, one.y + 12); await p.mouse.move(after.x, after.y + 8); await new Promise((r) => setTimeout(r, 150)); await p.mouse.up();
    await within(async () => (await names()).indexOf(mine) === edge, 'one place on, at the edge').catch(async (e) => { throw new Error(`${e.message}: ${mine} from ${edge - 1} is at ${(await names()).indexOf(mine)}, list ${top0} to ${await p.evaluate(() => document.querySelector('#desk-list').scrollTop)}, ${JSON.stringify([one, after, box])}`); }); await p.keyboard.press('Control+z'); await within(async () => (await names())[edge] === next, 'and back');
    await p.locator('#desk-list .pp-row').first().scrollIntoViewIfNeeded(); await p.evaluate(() => { document.querySelector('#desk-list').scrollTop = 0; }); const two = await row('Leaf 2'); await p.mouse.move(two.x, two.y); await p.mouse.down(); await p.mouse.move(two.x, two.y + 12); await p.mouse.move(two.x, box.y + box.height - 6);
    await within(async () => (await rolled())[1], 'at the last'); await p.mouse.move(two.x + 700, box.y + box.height - 6); const at = await p.evaluate(() => { document.querySelector('#desk-list').scrollTop = 500; return new Promise((r) => setTimeout(() => r(document.querySelector('#desk-list').scrollTop), 200)); }); equal(at, 500, 'carried out at the side it stands still'); await p.mouse.up(); equal((await names())[1], 'Leaf 2', 'and is let go');
  }),
  () => check('what an agent reads, and who, is chosen with the mouse, and the next letters are the question; by keyboard you stay in the row', async () => {
    const a = await t.archive(LONG), p = await open(a, `/${t.MS}/02`); await p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true })) })); await here(p);
    const held = () => p.evaluate(() => document.activeElement.value || document.activeElement.textContent);
    await p.keyboard.press('Alt+g'); await p.getByRole('radio', { name: 'Codex' }).waitFor(); await p.getByRole('radio', { name: 'The whole draft' }).click(); await p.keyboard.type('Too '); await p.getByRole('radio', { name: 'Codex' }).click(); await p.keyboard.type('slow'); equal(await held(), 'Too slow', 'Edits');
    await p.getByRole('radio', { name: 'The whole draft' }).focus(); await p.keyboard.press('ArrowLeft'); equal(await held(), 'This chapter', 'by keyboard'); await p.keyboard.press('Escape');
    await p.keyboard.press('Alt+k'); const who = p.locator('.thr-who'); await who.getByText('Claude').click(); await p.keyboard.type('Join '); await who.getByRole('switch', { name: 'Team', exact: true }).click(); await p.keyboard.type('them'); equal(await held(), 'Join them', 'Work'); ok(await who.getByRole('switch', { name: 'Team', exact: true }).getAttribute('aria-checked') === 'true', 'and the choice holds');
  }),
]);
