#!/usr/bin/env node
// Every place, in every theme, by keyboard and by ear: names for all controls, one main heading, visible focus,
// no trap, a place said once when you arrive, text at twice the size, and high contrast.
//
// PENDING is what is still missing. It only ever gets shorter: a gap that is not in it fails here.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, stillReading, twice } from './ear.mjs';
import {
  ALL_THEMES,
  MOCK_AGENTS,
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

// The gaps of #256 that are not mended yet.
const PENDING = {
  NO_H1: new Set(),
  MULTI_H1: new Set(),
  TRAPS: new Set(),
  SAID: new Set(),
  INVISIBLE_FOCUS: {},
};

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio',
  'tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'slider', 'spinbutton',
  'switch', 'listbox', 'option', 'treeitem',
]);

async function inspectAX(cdp) {
  const { nodes = [] } = await cdp.send('Accessibility.getFullAXTree');
  let h1 = 0;
  const unnamed = [];
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = n.role?.value || '';
    const name = (n.name?.value ?? '').trim();
    const props = Object.fromEntries((n.properties || []).map(p => [p.name, p.value?.value]));
    if (role === 'heading' && props.level === 1 && name) h1++;
    if (INTERACTIVE_ROLES.has(role) && !name) {
      unnamed.push(role);
    }
  }
  return { h1, unnamed };
}

async function tabAudit(page, placeKey, maxTabs = 20) {
  const allowedInvisible = PENDING.INVISIBLE_FOCUS[placeKey] || [];
  await page.evaluate(() => document.getElementById('main')?.focus());
  const invisible = [];
  const positiveTabindex = await page.evaluate(() =>
    [...document.querySelectorAll('[tabindex]')].filter(e => Number(e.getAttribute('tabindex')) > 0 && e.getClientRects().length).length
  );
  const recent = [];
  let trapped = null;
  let visited = 0;
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    const cur = await page.evaluate((allow) => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return { lost: true };
      // On the shelf the visible focus ring follows the book named by aria-activedescendant.
      const active = el.matches('.shelf') && document.getElementById(el.getAttribute('aria-activedescendant'));
      const target = active && el.contains(active) ? active : el;
      const r = target.getBoundingClientRect();
      const cs = getComputedStyle(target);
      const line = el.matches('input') && getComputedStyle(el.parentElement).boxShadow; // a field may show it on the line it stands on
      const caret = el.isContentEditable && getSelection().rangeCount && getSelection().focusNode; // a page of text shows the caret, and nothing round itself
      const written = caret && (caret.nodeType === 1 ? caret : caret.parentElement).getBoundingClientRect();
      const hasRing = (written && written.bottom > 0 && written.top < window.innerHeight && written.height > 0) || (cs.outlineStyle !== 'none' && (parseFloat(cs.outlineWidth) || 0) >= 1) || (cs.boxShadow && cs.boxShadow !== 'none') || (line && line !== 'none');
      const inView = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      const allowed = allow.some(sel => el.matches(sel));
      const sig = `${el.tagName}#${el.id}.${String(el.className || '').split(/\s+/).slice(0, 2).join('.')}[${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}]`;
      return { lost: false, sig, hasRing, inView, allowed, id: el.id };
    }, allowedInvisible);
    if (cur.lost) continue;
    visited++;
    if ((!cur.hasRing || !cur.inView) && !cur.allowed) {
      invisible.push(`${cur.sig} (ring=${cur.hasRing}, inView=${cur.inView})`);
    }
    recent.push(cur.sig);
    if (recent.length >= 4 && recent.slice(-4).every(s => s === cur.sig)) {
      trapped = cur.sig;
      break;
    }
    if (i > 2 && cur.id === 'skip') break;
  }
  return { visited, trapped, invisible, positiveTabindex };
}

const t0 = Date.now();
let srv = null;
let browser = null;
const pageErrors = [];

try {
  srv = await startRealServer();
  const book = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'northern-soundings.epub',
  );
  const workId = book.work.id;
  const ch1 = book.texts[0];

  const post = (p, body) => fetch(`${srv.baseUrl}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify(body),
  }).then(r => r.json());

  await post('/api/annotations', {
    textId: ch1, block: `${ch1}:1`, start: 22, end: 41,
    quote: 'mark cut into stone', kind: 'note', note: 'Stone benchmark above spring tide.',
  });
  const msRes = await post('/api/manuscripts', { title: 'The Sounding Ledger', kind: 'essay' });
  const msId = msRes.manuscript.id;
  await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'Benchmarks in Fog', text: 'Surveyors cut a mark into stone above the tide.' }),
  });
  await post('/api/memory', { date: '2026-03-10', title: 'Tide Marks', body: 'Checked the benchmark at low water.' });
  const amDir = path.join(srv.archiveDir, 'memory', 'agents', 'claude');
  fs.mkdirSync(amDir, { recursive: true });
  fs.writeFileSync(path.join(amDir, 'claims.jsonl'), JSON.stringify({
    id: 'am-1', agent: 'claude', kind: 'understanding', status: 'active',
    title: 'Benchmarks precede charts', claim: 'Fixed marks on rock always precede soundings at sea.',
    sure: 'sure', confidence: 0.88, evidence: [{ ref: `${ch1}:1`, quote: 'mark cut into stone' }],
  }) + '\n');
  const discDir = path.join(srv.archiveDir, 'discoveries');
  fs.mkdirSync(discDir, { recursive: true });
  fs.writeFileSync(path.join(discDir, 'd-001.json'), JSON.stringify({
    id: 'd-001', agent: 'claude', status: 'new', date: '2026-12-20',
    title: 'Pencil marks in fog', thesis: 'Pencil soundings record honest uncertainty.',
    explanation: 'White paper with a pencil date.', wrongIf: 'Pencil was merely cheaper.',
    strength: 0.85, nodes: [{ ref: `${ch1}:1`, quote: 'mark cut into stone' }, { ref: `${book.texts[1]}:1`, quote: 'an empty bay where soundings stop' }],
  }));
  const projRes = await post('/api/scholar/projects', { title: 'Coastal Datum', manuscriptId: msId });
  if (projRes?.project?.id) {
    await post(`/api/scholar/projects/${projRes.project.id}/notes`, {
      kind: 'question', title: 'How were datums chosen?', body: 'Compare Admiralty marks.',
    });
  }
  srv = await srv.restart();

  browser = await launchBrowser({ args: EAR });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  const ear = await listen(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Accessibility.enable');

  await page.route('**/api/agents', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_AGENTS) }));
  // Lightweight graph frame stub keeps all-place/all-theme sweep fast without software WebGL stalls.
  await ctx.route('**/ui/graphs/*/index.html*', r => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Graph</title>' }));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');

  const nav = async (hash, waitSel = '#main > *') => {
    await page.evaluate(h => { window.AX.go(h); }, hash);
    await page.waitForSelector(waitSel, { timeout: 6000 });
    await page.waitForTimeout(80);
  };

  // 1. Every place: titles, announcer, headings, control names, focus order, visible focus, no trap
  const places = [
    ['library', '#library', '.page.library'],
    ['library/classics', '#library/classics', '.page.library'],
    ['library/details', `#library/details/${workId}`, '.page.library'],
    ['reader', `#reader/${ch1}`, '.page.reader .blk'],
    ['studio', `#studio/${msId}/01`, '.writing-page .cm-content'],
    ['export', `#export/${msId}`, '.page'],
    ['bring-in', '#bring-in', '.page'],
    ['errands', '#errands', '.page h1'],
    ['sources', '#sources', '.page'],
    ['questions', `#questions/${msId}`, '.page'],
    ['human-memory', '#human-memory', '.page.nts'],
    ['human-memory/notes', '#human-memory/notes', '.page.nts'],
    ['discovery', '#discovery', '.page.finds h1, .mind-empty h1'],
    ['graph', '#graph', '.page.graph'],
    ['settings', '#settings', '.page.settings'],
    ['settings/keys', '#settings/keys', '.set-keys'],
  ];

  await runner.check('Every place says once where you are, and has a title, one heading, named controls, visible focus and no trap', async () => {
    const problems = [];
    for (const [key, hash, sel] of places) {
      await ear.said({ quiet: 40 });
      await nav(hash, sel);
      const heard = (await ear.said()).filter(l => !stillReading(l));
      const again = [...twice(heard), ...heard.filter(l => l.includes('(unheard)'))];
      if (!heard.length) problems.push(`${key}: nothing is said on arriving`);
      if (again.length && !PENDING.SAID.has(key)) problems.push(`${key}: said twice or not heard: ${again.join('; ')}`);
      const title = await page.title();
      if (!title.includes('— Alexandria')) problems.push(`${key}: bad document.title "${title}"`);
      const liveOk = await page.evaluate(() => {
        const s = document.getElementById('say');
        return !!s && !s.hidden && getComputedStyle(s).display !== 'none' && s.getAttribute('aria-live') === 'polite';
      });
      if (!liveOk) problems.push(`${key}: #say live region missing or hidden`);
      const activeTag = await page.evaluate(() => document.activeElement?.tagName);
      if (activeTag === 'BODY') problems.push(`${key}: focus dropped to BODY on route change`);

      const ax = await inspectAX(cdp);
      if (ax.unnamed.length) problems.push(`${key}: unnamed interactive roles: ${ax.unnamed.join(', ')}`);
      if (ax.h1 === 0 && !PENDING.NO_H1.has(key)) problems.push(`${key}: missing h1`);
      if (ax.h1 > 1 && !PENDING.MULTI_H1.has(key)) problems.push(`${key}: ${ax.h1} h1 headings (expected 1)`);

      const tab = await tabAudit(page, key, 18);
      if (tab.positiveTabindex > 0) problems.push(`${key}: ${tab.positiveTabindex} positive tabindex controls`);
      if (tab.trapped && !PENDING.TRAPS.has(key)) problems.push(`${key}: Tab trapped at ${tab.trapped}`);
      if (tab.invisible.length) problems.push(`${key}: invisible focus on ${tab.invisible.slice(0, 3).join('; ')}`);
    }
    ok(problems.length === 0, problems.join('\n  '));
  });

  // 2. Every theme (all 11 themes, day & night): visible focus ring and control names across places
  await runner.check('Words in the accent colour can be read in every theme, on its leaf and on its ground', async () => {
    const dir = path.join(import.meta.dirname, '../ui/css'), plain = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) for (const [, sel, body] of fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/::first-letter|\.pl-line\.is-threads$|\.read-thread \.read$/.test(sel.trim())) continue; // a letter three lines high, a thread that is drawn, and the line of what you have read
      if (/\.(?:fi-hand|whole-here|whole-at|set-nav svg|bring-thread|bring-long|bring-cut i|press-kinds svg|press-lit|press-at|first-row i)$/.test(sel.trim())) continue; // lines drawn in the hand of the theme (whole.js): there is no word in them
      if (/(?:^|;)\s*color:\s*var\(--accent\)/.test(body)) plain.push(`${f}: ${sel.trim()}`);
    }
    ok(!plain.length, 'words in --accent, which is for lines, and not in --accent-ink: ' + plain.join('; '));
    const faint = await page.evaluate(async (list) => {
      const { wear } = await import('/ui/js/themes.js'), html = document.documentElement, was = [html.dataset.theme, html.dataset.light], card = document.createElement('div'), out = [], words = '<b style="color: var(--accent-ink)">a</b>';
      const SAMPLES = { 'words on the leaf': ['leaf', words], 'words on the ground': ['ground', words], 'the small words of a chosen row': ['leaf', '<div class="pp-row" aria-selected="true"><b class="pp-leave">a</b></div>'], 'the author of a chosen book': ['ground', '<div class="beside-choose"><div class="beside-book" aria-selected="true"><b class="begin-n">a</b></div></div>'], 'the small words of a chosen source': ['ground', '<div class="sources"><div class="src" aria-selected="true"><b class="src-when">a</b></div></div>'], 'the small words of a chosen hit': ['ground', '<div class="fi-hit" aria-selected="true"><b class="fi-under">a</b></div>'],
        'a key in a small line on the leaf': ['leaf', '<div style="color: var(--ink-soft)"><b class="k">a</b></div>'], 'a key in a small line on the ground': ['ground', '<div style="color: var(--ground-soft)"><b class="k">a</b></div>'], 'the found word you are at': ['leaf', '<div class="writing-page"><b class="ed-hit here">a</b></div>'], 'the line under a field, on the leaf': ['leaf', '<b style="color: var(--focus, var(--accent))">a</b>', 3], 'the line under a field, on the ground': ['ground', '<b style="color: var(--focus, var(--accent))">a</b>', 3] };
      for (const [where, inside] of Object.values(SAMPLES)) { const p = document.createElement('section'); p.style.cssText = where === 'leaf' ? 'background: var(--leaf); color: var(--ink)' : 'background: var(--ground); color: var(--ground-ink)'; p.innerHTML = inside; card.append(p); } document.body.append(card);
      const x = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
      const over = (c) => { x.fillStyle = c; x.fillRect(0, 0, 1, 1); const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= .04045 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
      for (const t of list) for (const l of ['day', 'night']) {
        wear(t, l);
        for (const [i, [name, [, , least = 4.5]]] of Object.entries(SAMPLES).entries()) {
          const b = card.children[i].querySelector('b'), under = []; for (let e = b; e !== card; e = e.parentElement) under.unshift(getComputedStyle(e).backgroundColor);
          const back = under.map(over).at(-1), ink = over(getComputedStyle(b).color), r = (Math.max(back, ink) + .05) / (Math.min(back, ink) + .05); if (r < least) out.push(`${name} in ${t} by ${l}: ${r.toFixed(1)}`);
        }
      }
      card.remove(); wear(...was);
      const unsent = document.getElementById('unsent'), hid = unsent.hidden; unsent.hidden = false; // in the bar itself, which has a ground of its own
      for (const t of list) for (const l of ['day', 'night']) {
        wear(t, l); const head = getComputedStyle(document.getElementById('head')).backgroundColor, back = [getComputedStyle(html).getPropertyValue('--ground'), head].map(over).at(-1), ink = over(getComputedStyle(unsent).color), r = (Math.max(back, ink) + .05) / (Math.min(back, ink) + .05);
        if (r < 4.5) out.push(`Not saved, in the bar of ${t} by ${l}: ${r.toFixed(1)}`);
      }
      unsent.hidden = hid; wear(...was); return out;
    }, ALL_THEMES);
    ok(!faint.length, 'too faint: ' + faint.join('; '));
  });

  await runner.check('A field that shows the keyboard by a line of its own draws it in the focus colour, which every theme keeps strong', () => {
    const dir = path.join(import.meta.dirname, '../ui/css'), weak = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) for (const [, sel, body] of fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/:focus/.test(sel) || /\.menu-list \.on/.test(sel)) continue; // the bar in a menu says what is chosen
      if (/(?:^|;)\s*(?:box-shadow|border[\w-]*|outline(?:-color)?)\s*:[^;]*var\(--accent\)/.test(body.replaceAll('var(--focus, var(--accent))', ''))) weak.push(`${f}: ${sel.trim()}`);
    }
    ok(!weak.length, 'drawn in the accent alone: ' + weak.join('; '));
  });

  await runner.check('Every cross that closes something, and every other sign on a button or a key, is drawn strongly in every theme', async () => {
    const inked = await page.evaluate(async (list) => {
      const card = document.createElement('div'), out = {}, was = document.documentElement.dataset.theme; card.style.fontFamily = 'var(--f-label)';
      card.innerHTML = [['summon answer', 'ask-close ans-close'], ['dlg', 'dl-close'], ['', 'ev-shut'], ['', 'beside-shut'], ['hand-head', 'x'], ['dial', 'less', '−'], ['dial', 'more', '+'], ['set-sheet', 'or', '/', 'dd']].map(([place, cls, sign = '×', tag = 'button']) => `<div class="${place}"><${tag} class="${cls}">${sign}</${tag}></div>`).join(''); document.body.append(card);
      const x = new OffscreenCanvas(48, 48).getContext('2d', { willReadFrequently: true });
      for (const t of list) {
        window.AX.userSetTheme(t);
        for (const el of card.querySelectorAll('button, dd')) {
          const css = getComputedStyle(el), font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          await document.fonts.load(font, el.textContent); x.clearRect(0, 0, 48, 48); x.font = font; x.fillText(el.textContent, 12, 32);
          out[`${t} .${el.className.split(' ')[0]}`] = Math.max(...x.getImageData(0, 0, 48, 48).data.filter((_, i) => i % 4 === 3).map((a, i, all) => (el.textContent === '−' ? Math.min(255, a + (all[i + 48] || 0)) : a))); // how dark its darkest pixel is; a minus may lie across two rows
        }
      }
      card.remove(); window.AX.userSetTheme(was); return out;
    }, ALL_THEMES);
    const faint = Object.entries(inked).filter(([, v]) => v < 140); ok(!faint.length, 'faint: ' + JSON.stringify(faint));
  });

  await runner.check(`All ${ALL_THEMES.length} themes (day and night) keep visible focus rings and control names`, async () => {
    const problems = [];
    const samplePlaces = [
      ['library', '#library', '.page.library'],
      ['reader', `#reader/${ch1}`, '.page.reader .blk'],
      ['discovery', '#discovery', '.page.finds h1, .nothing h1'],
      ['settings', '#settings', '.page.settings .look'],
    ];
    for (const [key, hash, sel] of samplePlaces) {
      await nav(hash, sel);
      for (const theme of ALL_THEMES) {
        await page.evaluate(t => { window.AX.userSetTheme(t); }, theme);
        const lights = await page.evaluate(() => {
          const cur = document.documentElement.dataset.light;
          return cur === 'night' ? ['night'] : ['day', 'night'];
        });
        for (const light of lights) {
          await page.evaluate(l => { window.AX.setLight(l); }, light);
          await page.waitForSelector(sel, { timeout: 6000 });
          // Check head focus ring and main control focus ring via real keyboard Tab
          await page.focus('#to-search');
          await page.keyboard.press('Tab');
          const headFocus = await page.evaluate(() => {
            const el = document.activeElement;
            const cs = el && getComputedStyle(el);
            return !!cs && ((cs.outlineStyle !== 'none' && (parseFloat(cs.outlineWidth) || 0) >= 1) || (cs.boxShadow && cs.boxShadow !== 'none'));
          });
          if (!headFocus) problems.push(`${theme}/${light} on ${key}: no visible focus ring in #head`);

          await page.evaluate(() => document.getElementById('main')?.focus());
          await page.keyboard.press('Tab');
          const mainFocus = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body) return false;
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && ((cs.outlineStyle !== 'none' && (parseFloat(cs.outlineWidth) || 0) >= 1) || (cs.boxShadow && cs.boxShadow !== 'none'));
          });
          if (!mainFocus) problems.push(`${theme}/${light} on ${key}: no visible focus ring in #main`);
        }
      }
      // Also confirm zero unnamed interactive controls in the final theme pass on this place
      const ax = await inspectAX(cdp);
      if (ax.unnamed.length) problems.push(`${key}: unnamed interactive roles after theme sweep: ${ax.unnamed.join(', ')}`);
    }
    await page.evaluate(() => { window.AX.userSetTheme('mordant'); window.AX.setLight('day'); });
    ok(problems.length === 0, problems.join('\n  '));
  });

  // 3. 200% root text size and forced-colors: active
  await runner.check('A field of a panel says that you are in it by a line, and by the whole outline where more contrast is asked for', async () => {
    const { theme, light } = await page.evaluate(() => ({ ...document.documentElement.dataset })), seen = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel), css = getComputedStyle(e); return { on: document.activeElement === e, outline: css.outlineStyle, line: /0px [12]px 0px 0px/.test(css.boxShadow), border: css.borderBottomColor }; }, sel), looks = [];
    for (const [hash, there, keys, field] of [[`#reader/${ch1}`, '.page.reader .blk', 'f', '.page-panel:not([hidden]) .pp-find'], [`#studio/${msId}/01`, '.writing-page .cm-content', 'Alt+v', '.desk-panel:not([hidden]) .pp-find'], ['#sources', '.page.sources .pp-find', '', '.sources .pp-find']]) {
      await nav(hash, there); if (keys) await page.keyboard.press(keys); else await page.focus(field); await page.waitForFunction((sel) => document.activeElement?.matches(sel), field, { timeout: 6000 });
      const quiet = await seen(field); await page.emulateMedia({ forcedColors: 'active' }); const strong = await seen(field); await page.emulateMedia({ forcedColors: 'none' }); if (keys) await page.keyboard.press('Escape');
      if (quiet.outline !== 'none' || !quiet.line || strong.outline !== 'solid') looks.push(`${hash.slice(0, 8)} in ${theme} by ${light}: ${JSON.stringify({ quiet, strong })}`);
    }
    ok(!looks.length, looks.join('; '));
  });

  await runner.check('200% root text size and forced-colors stay usable across Reader and Studio', async () => {
    await nav(`#reader/${ch1}`, '.page.reader .blk');
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; window.dispatchEvent(new Event('resize')); });
    await page.waitForTimeout(150);
    const reader200 = await page.evaluate(() => {
      const head = document.getElementById('head');
      const foot = [...document.querySelectorAll('.read-foot button')].filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect());
      return {
        headOverflow: head.scrollWidth > head.clientWidth + 2,
        clippedFoot: foot.filter(r => r.bottom > window.innerHeight + 1 || r.top < 0).length,
      };
    });
    ok(!reader200.headOverflow, 'Top bar overflowed at 200%');
    ok(reader200.clippedFoot === 0, 'Reader foot clipped at 200%');

    await nav(`#studio/${msId}/01`, '.writing-page .cm-content');
    const studio200 = await page.evaluate(() => {
      const foot = [...document.querySelectorAll('.read-foot button')].filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect());
      return foot.filter(r => r.bottom > window.innerHeight + 1 || r.top < 0).length;
    });
    ok(studio200 === 0, 'Studio foot clipped at 200%');

    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
    await nav(`#reader/${ch1}`, 'mark.hl');
    await page.emulateMedia({ forcedColors: 'active' });
    const hc = await page.evaluate(() => ({
      orn: getComputedStyle(document.getElementById('ornament')).display,
      mark: getComputedStyle(document.querySelector('mark.hl')).forcedColorAdjust,
    }));
    await page.emulateMedia({ forcedColors: 'none' });
    ok(hc.orn === 'none' && hc.mark === 'none', 'forced-colors styles inactive: ' + JSON.stringify(hc));
  });

  ok(pageErrors.length === 0, 'Page errors: ' + pageErrors.join('; '));
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`ui-a11y completed in ${elapsedSec}s`);
  ok(Date.now() - t0 < (process.env.CI ? 180000 : 60000), `It took too long (${elapsedSec}s)`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
