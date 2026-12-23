// A target, if you want one: off until you set it, one quiet mark at the foot, and an agent may set it too, with one step back.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, two = (n) => String(n).padStart(2, '0'), iso = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); }, words = (n, w) => Array.from({ length: n }, (_, i) => w + i).join(' ');
const HUNDRED = { title: 'The Salt Road', chapters: [{ n: 1, title: 'Toll', text: words(100, 'old') }] }, FIELD = (name) => `.pp-goal[aria-label="${name}"]`, WHOLE = FIELD('Words you want in the whole'), BY = FIELD('The day you want it by'), DAY = FIELD('Words you want in a day');
async function open(a) { const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent); return p; }
const foot = (p) => p.textContent('.read-n'), told = (p, want) => p.waitForFunction((want) => document.querySelector('.read-n')?.textContent === want, want).catch(async () => { throw new Error(`the foot says “${await foot(p)}”, not “${want}”`); });
const contents = async (p) => { await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel:not([hidden]) .pp-sums'); }, set = async (p, field, value) => { await p.fill(field, value); await p.locator(field).blur(); };
const write = async (p, text) => { await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); }); await p.keyboard.type(text); };
const direct = (p, params) => p.evaluate((params) => window.alexandria.direct([{ agent: 'claude', verb: 'draft.aim', target: null, params, reason: 'You asked for it.' }]), params);
const kept = (a) => { const { targetWords = null, targetDate = null, dayTarget = null } = a.meta(); return [targetWords, targetDate, dayTarget]; }, saved = async (a, want) => { for (let i = 0; i < 100 && JSON.stringify(kept(a)) !== JSON.stringify(want); i++) await new Promise((r) => setTimeout(r, 50)); equal(kept(a), want); };

const checks = [
  () => check('nothing until you ask; then so many words in a day, counted as the archive counts them', async () => {
    const a = await t.archive(HUNDRED), p = await open(a), asked = []; p.on('request', (r) => { if (r.url().includes('/days')) asked.push(r.url()); }); await write(p, ' One two three.'); await told(p, '103 words'); await p.waitForTimeout(1800); equal(asked, [], 'nobody asked'); equal(await foot(p), '103 words');
    await contents(p); equal(await p.isVisible(BY), false, 'no day without a length'); await set(p, DAY, '50'); await told(p, '103 words  ·  3 of 50 today'); await saved(a, [null, null, 50]); await p.keyboard.press('Escape'); await write(p, ' Four five.'); await told(p, '105 words  ·  5 of 50 today');
    await p.reload(); await told(p, '105 words  ·  5 of 50 today'); await contents(p); await set(p, DAY, ''); await told(p, '105 words'); await saved(a, [null, null, null]);
  }),
  () => check('a length by a day: today’s share of it, which stands still while you write; the length gone, the day goes too', async () => {
    const a = await t.archive(HUNDRED), p = await open(a); await contents(p); await set(p, WHOLE, '1100'); await saved(a, [1100, null, null]); equal(await foot(p), '100 words', 'a length alone asks nothing of today'); await p.fill(BY, inDays(9)); await p.locator(BY).blur(); await told(p, '100 words  ·  0 of 100 today'); equal(await p.getAttribute(DAY, 'placeholder'), '100');
    await p.keyboard.press('Escape'); await write(p, ' ' + words(30, 'new')); await told(p, '130 words  ·  30 of 100 today'); await contents(p); await set(p, WHOLE, ''); await told(p, '130 words'); await saved(a, [null, null, null]); equal(await p.isVisible(BY), false);
    await set(p, WHOLE, '1100'); await p.fill(BY, inDays(-3)); await p.locator(BY).blur(); await saved(a, [1100, inDays(-3), null]); await p.waitForTimeout(400); equal(await foot(p), '130 words', 'a day gone by asks nothing, and says nothing');
  }),
  () => check('an agent sets it, signed; one step back gives you your own again; what you change is yours', async () => {
    const a = await t.archive(HUNDRED), p = await open(a); await contents(p); await set(p, DAY, '40'); await told(p, '100 words  ·  0 of 40 today'); const [r] = await direct(p, { manuscript: t.MS, words: 1100, until: inDays(9), day: 60 }); equal(r.status, 'applied', r.why); await told(p, '100 words  ·  0 of 60 today'); equal([await p.inputValue(WHOLE), await p.inputValue(BY), await p.inputValue(DAY)], ['1,100', inDays(9), '60']);
    equal(kept(a), [null, null, 40], 'your file is as it was'); ok(/1,100 words by/.test(await p.textContent('#stamp')), await p.textContent('#stamp')); await p.evaluate(() => import('/ui/js/hand.js').then((m) => { (m.hand || m.default).stepBack(); })); await told(p, '100 words  ·  0 of 40 today'); equal(await p.inputValue(WHOLE), '');
    await direct(p, { manuscript: t.MS, words: 1100, until: inDays(9) }); await told(p, '100 words  ·  0 of 40 today'); await set(p, DAY, ''); await told(p, '100 words  ·  0 of 100 today'); await saved(a, [1100, inDays(9), null]); equal(await p.evaluate(() => import('/ui/js/hand.js').then((m) => (m.hand || m.default).layout.laid.aim || null)), null, 'it is yours now');
  }),
  () => check('what is not so is refused, and the page alone shows none of it', async () => {
    const a = await t.archive(HUNDRED), p = await open(a); for (const params of [{ manuscript: 'ms-ghost', day: 5 }, { manuscript: t.MS }, { manuscript: t.MS, day: 5, until: '2027-01-01' }, { manuscript: t.MS, words: 5, until: '2027-02-30' }, { manuscript: t.MS, day: -5 }]) equal((await direct(p, params))[0].status, 'refused', JSON.stringify(params));
    await direct(p, { manuscript: t.MS, day: 60 }); await told(p, '100 words  ·  0 of 60 today'); await p.keyboard.press('Alt+p'); await p.waitForFunction(() => document.body.classList.contains('only-page')); equal(await p.isVisible('.read-n'), false);
  }),
];
await Promise.all([0, 1].map(async () => { while (checks.length) await checks.shift()(); })); await t.finish();
