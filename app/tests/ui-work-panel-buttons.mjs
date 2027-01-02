#!/usr/bin/env node
// Verifies that svg.thr-strand never intercepts mouse presses on buttons in the Work panel
// (including "Put back"), while thread knots keep their clicks, across all eleven themes.
import { equal, ok } from './helpers/bare.mjs';
import { change, MS, stage, within } from './helpers/team.mjs';

const THEMES = ['mordant', 'zwischenraum', 'proof', 'habitus', 'engine', 'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];
const { open, run, check } = await stage('alex-work-panel-buttons-');
const ready = (p) => p.waitForFunction(() => window.AX?.state.page?.view);

async function switchTheme(p, theme, light) {
  await p.evaluate(([t, l]) => new Promise(async (resolve) => {
    const { themes, wear } = await import('/ui/js/themes.js');
    const cond = themes[t]?.conditions?.includes(l) ? l : (themes[t]?.conditions?.[0] || l);
    let done = false;
    const finish = () => { if (!done) { done = true; requestAnimationFrame(() => requestAnimationFrame(resolve)); } };
    wear(t, cond, { after: finish });
    if (document.documentElement.dataset.theme === t && document.documentElement.dataset.light === cond) finish();
    setTimeout(finish, 400);
  }), [theme, light]);
}

async function leaveOutChapter2(a, leaveOut) {
  const res = await a.p.evaluate(async ([ms, flag]) => {
    const r = await fetch(`/api/works/${encodeURIComponent(ms)}/knows/leave-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `${ms}/02`, kind: 'chapter', label: 'Tobit', leaveOut: flag }),
    });
    return r.status;
  }, [MS, leaveOut]);
  equal(res, 200, `leave-out ${leaveOut} returned 200`);
}

async function openLeftOutPutBack(a) {
  const { p } = a;
  await leaveOutChapter2(a, true);
  await p.keyboard.press('Alt+k');
  await p.waitForSelector('.thr-asking .thr-ask');
  await p.waitForSelector('.thr-asking .thr-notice button:has-text("Put back")');
}

async function checkAllButtonsHit(p, selector) {
  return p.evaluate((sel) => {
    const panel = document.querySelector(sel);
    if (!panel) return [{ text: '(missing panel)', hit: 'none', in: '' }];
    const out = [];
    for (const btn of panel.querySelectorAll('button')) {
      if (btn.hidden || btn.closest('[hidden]')) continue;
      btn.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = btn.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || (hit !== btn && !btn.contains(hit))) {
        out.push({
          text: (btn.textContent || btn.getAttribute('aria-label') || '').trim(),
          hit: `${hit?.tagName}.${hit?.getAttribute?.('class') || ''}`,
          in: hit?.parentElement?.getAttribute?.('class') || '',
        });
      }
    }
    return out;
  }, selector);
}

await run([
  () => check('Put back takes a real mouse press in Mordant day, Glossa day, and Proof night', async () => {
    for (const [theme, light] of [['mordant', 'day'], ['glossa', 'day'], ['proof', 'night']]) {
      const a = await open({ ready, w: 1440, answer: [...change(2, 'The carts stood ready.', 'The wagons stood ready.'), 'end'] });
      const { p } = a;
      await switchTheme(p, theme, light);
      await openLeftOutPutBack(a);

      // Verify elementFromPoint hits the Put back button itself, never svg.thr-strand
      const hitInfo = await p.evaluate(() => {
        const btn = document.querySelector('.thr-asking .thr-notice button');
        btn.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { isBtn: hit === btn || btn.contains(hit), tag: hit?.tagName, cls: hit?.getAttribute?.('class') || '' };
      });
      ok(hitInfo.isBtn, `${theme} ${light}: Put back hit by ${hitInfo.tag}.${hitInfo.cls} instead of button`);

      // Real Playwright mouse click on Put back must restore chapter 2, clear the notice, and load the plan
      await p.locator('.thr-asking .thr-notice button', { hasText: 'Put back' }).click();
      await p.waitForSelector('.thr-asking .thr-with button');
      equal(await p.locator('.thr-asking .thr-notice button').count(), 0, `${theme} ${light}: Put back notice cleared`);

      // Submitting now succeeds and writes the change
      await p.fill('.thr-asking .thr-ask', 'Tighten this chapter.');
      await p.press('.thr-asking .thr-ask', 'Enter');
      await within(() => a.text(2).includes('wagons stood ready'), `${theme} ${light}: chapter restored and edited`);
    }
  }),

  () => check('Every visible button in the Work panel (and thread knots) receives pointer hits in all eleven themes', async () => {
    const a = await open({ ready, w: 1440, answer: [...change(2, 'The carts stood ready.', 'The wagons stood ready.'), 'end'] });
    const { p } = a;
    await p.setViewportSize({ width: 1440, height: 1000 });

    // 1. Check asking panel with "Put back" visible across all 11 themes
    await openLeftOutPutBack(a);
    for (const theme of THEMES) {
      await switchTheme(p, theme, 'day');
      const blocked = await checkAllButtonsHit(p, '.thr-asking');
      equal(blocked, [], `${theme}: buttons blocked in asking panel`);
    }

    // 2. Click Put back, run work so a knot appears on the thread, and check every button + knot across all 11 themes
    await switchTheme(p, 'mordant', 'day');
    await p.locator('.thr-asking .thr-notice button', { hasText: 'Put back' }).click();
    await p.waitForSelector('.thr-asking .thr-with button');
    await p.fill('.thr-asking .thr-ask', 'Tighten this chapter.');
    await p.press('.thr-asking .thr-ask', 'Enter');
    await within(() => a.text(2).includes('wagons stood ready'), 'work finished');
    await p.waitForSelector('.thr:not(.thr-asking) .thr-knot');

    for (const theme of THEMES) {
      await switchTheme(p, theme, 'night');
      const blocked = await checkAllButtonsHit(p, '.thr:not(.thr-asking)');
      equal(blocked, [], `${theme}: buttons or knots blocked in finished Work panel`);
    }
  }),
]);
