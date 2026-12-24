#!/usr/bin/env node
// Agents' memory is three minds that each have a body on the page. What an agent is sure of is large and lies on it; what it only
// supposes is small and lies outside. Three claims fill the page, sixty still fit on it, and every theme's drawing leaves them legible:
// that is read from the pixels under the words. The archive's own routes answer.
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (is, what) => { if (!is) throw new Error(what); };
const srv = await startRealServer(); let browser = null;
const sent = async (method, route, body) => { const r = await fetch(srv.baseUrl + route, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${method} ${route}: ${await r.text()}`); return r.json(); };
const add = (agent, claim, sure) => sent('POST', '/api/agent-memory', { agent, claim, sure, kind: 'understanding', evidence: [] }).then((r) => r.item.id);

/** What is on the page: each line of each claim, name and button, how large the words are, and where each part lies. */
const seen = (p) => p.evaluate(() => {
  const page = document.querySelector('.voices'), o = page.getBoundingClientRect(), r = document.createRange(), size = (e) => parseFloat(getComputedStyle(e).fontSize);
  const lines = [...page.querySelectorAll('.cl-say span, .cl-reply, .vc h2, .vc-away, .vc .mbt')].flatMap((e, of) => { r.selectNodeContents(e); return [...r.getClientRects()].map((q) => ({ of, what: e.textContent.trim().slice(0, 32), color: getComputedStyle(e).color, size: size(e), box: [q.left, q.top, q.right, q.bottom] })); });
  const say = (k) => [...page.querySelectorAll(`.cl.${k} .cl-say`)].map(size), left = (k, agent) => page.querySelector(`.vc[data-agent=${agent}] .cl.${k} span`)?.getBoundingClientRect().left;
  return { lines, scrolls: page.scrollHeight - page.clientHeight, wider: page.scrollWidth - page.clientWidth, right: o.right, short: o.bottom - page.querySelector('.vc:last-of-type').getBoundingClientRect().bottom, sizes: { sure: say('sure'), fair: say('fair'), guess: say('guess') }, left: { sure: left('sure', 'claude'), guess: left('guess', 'claude') } };
});
/** Words that lie over other words, or beyond the page. */
const amiss = ({ lines, right, wider }) => {
  const out = wider > 1 ? [`the page is ${wider} wider than its window`] : [];
  lines.forEach((a, i) => { if (a.box[2] > right + 1) out.push(`“${a.what}” is cut`); for (const b of lines.slice(i + 1)) { if (a.of === b.of) continue; const x = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]), y = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]); if (x > 2 && y > (a.box[3] - a.box[1]) * .35) out.push(`“${a.what}” lies over “${b.what}”`); } });
  return out;
};

try {
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const p = await ctx.newPage(), eye = await (await browser.newContext()).newPage(); p.setDefaultTimeout(patient(9000)); p.on('pageerror', (e) => errors.push(e.message));
  await p.route(/\/api\/agents$/, (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true })) }));
  const drawn = () => p.waitForFunction(() => document.querySelector('.voices[data-drawn]') && document.fonts.status === 'loaded').then(() => p.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))));
  const open = async (place = 'agent-memory') => { await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`); await p.reload(); await drawn(); };
  const size = async (width, height) => { await p.setViewportSize({ width, height }); await p.waitForFunction((w) => innerWidth === w, width); await drawn(); };
  /** The worst twentieth of the ground under each line, against its ink: 4.5, and 3 for large letters. */
  const pale = async (lines) => {
    await p.evaluate(() => document.activeElement?.blur()); // its ring is not the ground
    const off = await p.addStyleTag({ content: '.voices :is(.cl, .cl *, h2, h2 *, .mbt, .vc-away) { color: transparent !important; text-decoration-color: transparent !important; border-color: transparent !important; } .vc-over, #ornament { visibility: hidden !important; }' });
    const png = (await p.screenshot()).toString('base64'); await off.evaluate((e) => e.remove());
    return eye.evaluate(async ([png, lines]) => {
      const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob()), g = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true }), one = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const lin = (v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), light = (d, i) => .2126 * lin(d[i]) + .7152 * lin(d[i + 1]) + .0722 * lin(d[i + 2]), out = [];
      for (const l of lines) {
        const [x0, y0, x1, y1] = l.box.map(Math.round), m = Math.round((y1 - y0) * .2); if (y0 < 0 || y1 > img.height || x1 <= x0) continue;
        one.clearRect(0, 0, 1, 1); one.fillStyle = l.color; one.fillRect(0, 0, 1, 1); const ink = light(one.getImageData(0, 0, 1, 1).data, 0), d = g.getImageData(x0, y0 + m, x1 - x0, y1 - y0 - 2 * m).data, all = [];
        for (let i = 0; i < d.length; i += 4) { const q = light(d, i); all.push((Math.max(q, ink) + .05) / (Math.min(q, ink) + .05)); }
        const worst = all.sort((a, b) => a - b)[Math.floor(all.length * .05)]; if (worst < (l.size >= 24 ? 3 : 4.5)) out.push(`“${l.what}” ${worst.toFixed(1)}`);
      }
      return out;
    }, [png, lines]);
  };

  await add('claude', 'You slow down where a book describes water.', .9); await add('codex', 'You read letters before treatises, and footnotes before either.', .8); const wrong = await add('antigravity', 'You come back to the same pond in December.', .92);
  await runner.check('three claims fill the page to its foot, in a small window and a large one', async () => {
    await open();
    for (const [w, h] of [[1280, 800], [1920, 1080]]) { await size(w, h); const s = await seen(p); must(s.scrolls <= 1 && s.short < 70, `at ${w} the page ends ${Math.round(s.short)} above its foot, and scrolls ${s.scrolls}`); must(Math.min(...s.sizes.sure) >= 50, `at ${w} the surest is only ${s.sizes.sure}`); must(!amiss(s).length, amiss(s).join('; ')); }
    await size(1280, 800);
  });

  await add('claude', 'You distrust a sentence that ends too well.', .72); await add('claude', 'You may be writing about your own winter.', .4); await add('codex', 'You mark a passage twice when you mean to argue with it.', .4); await add('antigravity', 'Ponds and seas stand for different things in your notes.', .3);
  await sent('POST', `/api/agent-memory/${wrong}/reply`, { stance: 'not-so', text: 'In November. December is for the Odyssey.' });
  await runner.check('what it is sure of is large and near, what it only supposes is small and further out', async () => {
    await open(); const s = await seen(p), least = (k) => Math.min(...s.sizes[k]), most = (k) => Math.max(...s.sizes[k]);
    must(least('sure') > most('guess') * 1.8 && least('fair') > most('guess'), JSON.stringify(s.sizes)); must(s.left.guess > s.left.sure + 500, `a guess begins at ${s.left.guess}, the surest at ${s.left.sure}`);
  });
  await runner.check('what you contested is crossed out, line by line, and nothing else is; your own words are not', async () => {
    const [strokes, lines, apart] = await p.evaluate((id) => {
      const lines = [...document.querySelector(`.cl[data-id="${id}"] .cl-say span`).getClientRects()], strokes = [...document.querySelectorAll('.vc-over path')].map((e) => e.getBoundingClientRect());
      return [strokes.length, lines.length, strokes.filter((s, i) => !lines[i] || s.top < lines[i].top || s.bottom > lines[i].bottom || s.left > lines[i].left || s.right < lines[i].right - 2).length];
    }, wrong);
    must(lines > 0 && strokes === lines && !apart, `${strokes} strokes for ${lines} lines, ${apart} beside them`);
  });
  await runner.check('Tab goes from an agent’s name to what it says, the surest first, then to the next agent', async () => {
    await p.evaluate(() => document.querySelector('.vc h2 button').focus()); const went = [];
    for (let i = 0; i < 9; i++) { went.push(await p.evaluate(() => { const e = document.activeElement; return e.closest('h2') ? e.textContent : e.closest('.cl')?.className.replace('cl ', '') || 'button'; })); await p.keyboard.press('Tab'); }
    must(went.join() === 'Claude Code,sure,fair,guess,button,Codex,fair,guess,button', went.join());
  });
  await runner.check('in every theme, by day and by night, the words can be read on what they lie on, and none lies over another', async () => {
    const themes = await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder.slice()), bad = []; must(themes.length >= 11, 'themes: ' + themes);
    for (const theme of themes) for (const light of ['day', 'night']) {
      await p.evaluate(([t, l]) => { AX.userSetTheme(t, { quiet: true }); AX.setLight(l); }, [theme, light]); await p.waitForFunction(([t, l]) => document.documentElement.dataset.theme === t && document.documentElement.dataset.light === l, [theme, light]); await drawn();
      const s = await seen(p); bad.push(...[...amiss(s), ...await pale(s.lines), ...(s.scrolls > 1 ? ['it scrolls'] : [])].map((x) => `${theme} ${light}: ${x}`));
    }
    must(!bad.length, bad.join('; '));
  });

  const SAY = ['You quote a writer most often when you disagree.', 'You would rather have the letter than the life.', 'You read prefaces last.', 'You keep the first sentence of a book by heart, and seldom the last.', 'You leave the margins of poems empty.', 'You believe a list can be an argument.', 'You begin chapters in the evening and end them before breakfast.', 'You ask of every city who cleans it.'];
  for (const agent of ['claude', 'codex', 'antigravity']) await Promise.all(Array.from({ length: 18 }, (_, i) => add(agent, `${SAY[i % 8]} ${i > 7 ? 'Again.' : ''}`.trim(), [.9, .85, .74, .7, .66][i] ?? .5 - i * .015)));
  // twenty of each agent, and a line for the one more
  await runner.check('sixty claims are all there, readable, none over another, in a wide window and a narrow one', async () => {
    for (const [w, h] of [[1280, 800], [1920, 1080], [600, 800]]) { await size(w, h); await open(); const s = await seen(p), bad = [...amiss(s), ...await pale(s.lines)]; must((await p.locator('.cl').count()) === 60 && await p.locator('.vc-more').count() === 1, `${await p.locator('.cl').count()} claims`); must(!bad.length, `at ${w}: ${bad.slice(0, 6).join('; ')}`); if (w > 1000) must(s.scrolls < h * 1.6, `at ${w} it runs on for ${(s.scrolls / h).toFixed(1)} screens more`); }
  });
  await runner.check('the wheel goes down to the last word, with letters twice as large as well', async () => {
    await size(1280, 800); await open();
    for (const letters of ['', '32px']) {
      await p.evaluate((s) => { document.documentElement.style.fontSize = s; }, letters); await p.waitForFunction((large) => document.querySelector('.voices').hasAttribute('data-narrow') === large, !!letters); await drawn();
      const bad = amiss(await seen(p)); must(!bad.length, `letters ${letters || 'as usual'}: ${bad.slice(0, 6).join('; ')}`);
      await p.mouse.move(640, 500); await p.mouse.wheel(0, 40000); await p.waitForFunction(() => [...document.querySelectorAll('.vc')].at(-1).getBoundingClientRect().bottom <= innerHeight);
    }
  });
  await runner.check('an agent that is brought forward is in sight', async () => {
    await size(1280, 800); await open('agent-memory/antigravity'); await p.waitForFunction(() => { const r = document.querySelector('.vc[data-agent=antigravity] h2').getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight * .7; });
  });
  await add('claude', 'You looked up floccinaucinihilipilification twice.', .97); await add('codex', 'You underline antidisestablishmentarianism.', .73); await add('antigravity', 'You skip pneumonoultramicroscopicsilicovolcanoconiosis and Donaudampfschifffahrtsgesellschaft.', .73);
  await runner.check('a word longer than its part is wide pushes nothing aside, and lies over nothing', async () => {
    for (const w of [1280, 600]) { await size(w, 800); await open(); const bad = [...amiss(await seen(p)), ...await p.evaluate(() => [...document.querySelectorAll('.cl')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => 'too long: ' + c.textContent.slice(0, 40)))]; must(!bad.length, `at ${w}: ${bad.slice(0, 6).join('; ')}`); }
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally { if (browser) await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
