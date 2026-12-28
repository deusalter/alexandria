#!/usr/bin/env node
// UI test: Offline Obsidian mathematics (Temml -> MathML) and diagrams (Mermaid -> sanitized SVG):
// lazy loading (zero vendor requests on plain notes), math typography + scrolling, hostile formulas,
// full Mermaid diagram suite (flowchart, sequence, gantt, mindmap, state, pie), theme/light redraw,
// hostile diagrams + SVG sanitization, timeout fallback, click-to-edit, and lossless files on disk.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

const mathShowcaseMd = [
  '# Mathematics Showcase',
  '',
  'Inline energy $E = mc^2$ and script $\\mathcal{L}(\\vec{v})$ inside prose, plus accents $\\hat{x}, \\tilde{A}, \\overline{AB}$.',
  '',
  '$$',
  '\\left( \\frac{\\sqrt[3]{x^2 + 1}}{\\sum_{n=1}^{\\infty} \\frac{1}{n^2}} \\right) = \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\int_0^{\\pi} \\sin(\\theta)\\,d\\theta',
  '$$',
  '',
  '$$',
  'A_1 + A_2 + A_3 + A_4 + A_5 + A_6 + A_7 + A_8 + A_9 + A_{10} + A_{11} + A_{12} + A_{13} + A_{14} + A_{15} + A_{16} + A_{17} + A_{18} + A_{19} + A_{20} = \\sum_{k=1}^{20} A_k',
  '$$',
  '',
].join('\n');

const hostileMathMd = [
  '# Hostile Math',
  '',
  'Link: $\\href{javascript:window.__xss=1}{click}$ and URL: $\\url{javascript:window.__xss=2}$ and image: $\\includegraphics{https://evil.example/a.png}$.',
  '',
  'Deep nesting: $' + '{'.repeat(55) + 'x' + '}'.repeat(55) + '$.',
  '',
  '$$',
  '\\def\\bomb{\\bomb\\bomb}\\bomb',
  '$$',
  '',
  '$$',
  '\\frac{1}{2 + \\left( a + b',
  '$$',
  '',
].join('\n');

const mermaidShowcaseMd = [
  '# Diagrams Showcase',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Take the bearings] --> B{Do they agree}',
  '  B -->|Yes| C[Draw the marks]',
  '  B -->|No| A',
  '  subgraph Ashore',
  '    C --> D[Print the sheet]',
  '  end',
  '```',
  '',
  '```mermaid',
  'sequenceDiagram',
  '  Reader->>Archive: Open chapter',
  '  Archive-->>Reader: Return passage',
  '```',
  '',
  '```mermaid',
  'gantt',
  '  title Field Schedule',
  '  dateFormat YYYY-MM-DD',
  '  section Spring',
  '  Survey :a1, 2026-04-01, 10d',
  '  Catalog :after a1, 8d',
  '```',
  '',
  '```mermaid',
  'mindmap',
  '  root((Botany))',
  '    Roots',
  '      Taproot',
  '      Fibrous',
  '    Leaves',
  '      Simple',
  '```',
  '',
  '```mermaid',
  'pie title Collection Share',
  '  "Monographs" : 60',
  '  "Letters" : 25',
  '  "Maps" : 15',
  '```',
  '',
].join('\n');

const hostileMermaidMd = [
  '# Hostile Diagrams',
  '',
  '```mermaid',
  '%%{init: {"securityLevel": "loose", "htmlLabels": true, "theme": "forest"}}%%',
  'flowchart LR',
  '  A["<img src=x onerror=window.__xss=1><script>window.__xss=2</script>Safe Label"] --> B[Target]',
  '  click A "javascript:window.__xss=3" "Run"',
  '  click B "https://evil.example" "External"',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> --> --> [broken',
  '```',
  '',
].join('\n');

const timeoutMermaidMd = [
  '# Timeout Diagram',
  '',
  '```mermaid',
  'flowchart TD',
  '  Start --> Middle --> End',
  '```',
  '',
].join('\n');

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const plainFile = path.join(root, 'Plain.md');
  const mathFile = path.join(root, 'MathOnly.md');
  const hostileMathFile = path.join(root, 'HostileMath.md');
  const mermaidFile = path.join(root, 'Diagrams.md');
  const hostileMermaidFile = path.join(root, 'HostileDiagrams.md');
  const timeoutMermaidFile = path.join(root, 'TimeoutDiagram.md');

  fs.writeFileSync(plainFile, '# Plain Note\n\nJust ordinary words without formulas or diagrams.\n', 'utf8');
  fs.writeFileSync(mathFile, mathShowcaseMd, 'utf8');
  fs.writeFileSync(hostileMathFile, hostileMathMd, 'utf8');
  fs.writeFileSync(mermaidFile, mermaidShowcaseMd, 'utf8');
  fs.writeFileSync(hostileMermaidFile, hostileMermaidMd, 'utf8');
  fs.writeFileSync(timeoutMermaidFile, timeoutMermaidMd, 'utf8');

  const yoursDir = path.join(srv.archiveDir, 'memory', 'yours');
  fs.mkdirSync(yoursDir, { recursive: true });
  const dayEntryFile = path.join(yoursDir, '2026-04-02-field-log.md');
  const dayEntryMd = [
    '---',
    'date: 2026-04-02',
    'title: Field Log',
    '---',
    '',
    'Daybook formula $a^2 + b^2 = c^2$ in reading mode.',
    '',
    '```mermaid',
    'flowchart LR',
    '  Morning --> Evening',
    '```',
    '',
  ].join('\n');
  fs.writeFileSync(dayEntryFile, dayEntryMd, 'utf8');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));

  const vendorHits = [];
  page.on('request', req => {
    const u = req.url();
    if (u.includes('/ui/vendor/temml/') || u.includes('/ui/vendor/mermaid/') || u.includes('/mind/enhance.js')) {
      vendorHits.push(new URL(u).pathname);
    }
  });

  await runner.check('vendor allowlist blocks unapproved files in temml and mermaid', async () => {
    const blocked = [
      '/ui/vendor/temml/temml.mjs',
      '/ui/vendor/temml/../package.json',
      '/ui/vendor/mermaid/mermaid.js',
      '/ui/vendor/mermaid/mermaid.esm.min.mjs',
    ];
    for (const p of blocked) {
      const res = await fetch(srv.baseUrl + p, { headers: srv.headers });
      must(res.status === 404 || res.status === 403, `expected 404/403 for ${p}, got ${res.status}`);
    }
  });

  await runner.check('plain note loads neither enhance.js, Temml, nor Mermaid', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Plain.md`);
    await page.waitForSelector('.sheet p');
    must(vendorHits.length === 0, 'unexpected vendor/enhance requests on plain note: ' + JSON.stringify(vendorHits));
  });

  await runner.check('math-only note lazy-loads only Temml, renders MathML, scrolls wide blocks, and keeps file untouched', async () => {
    const before = fs.readFileSync(mathFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/MathOnly.md`);
    await page.waitForSelector('.md-math.is-rendered math');
    await page.waitForFunction(() => document.querySelectorAll('.md-math:not([data-math-done])').length === 0);

    must(vendorHits.some(p => p === '/ui/vendor/temml/temml.min.js'), 'Temml script was not loaded');
    must(!vendorHits.some(p => p.startsWith('/ui/vendor/mermaid/')), 'Mermaid should not load on math-only note');

    const stats = await page.evaluate(() => {
      const rendered = [...document.querySelectorAll('.md-math.is-rendered')];
      const mathTags = rendered.filter(el => el.querySelector('math'));
      const blocks = [...document.querySelectorAll('pre.md-math.is-rendered')];
      const wide = blocks.at(-1);
      const wideStyle = wide ? getComputedStyle(wide) : null;
      return {
        renderedCount: rendered.length,
        mathCount: mathTags.length,
        hasMatrix: !!document.querySelector('mtable'),
        hasRoot: !!document.querySelector('mroot'),
        hasFrac: !!document.querySelector('mfrac'),
        wideOverflowX: wideStyle?.overflowX || '',
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    must(stats.renderedCount >= 5 && stats.mathCount === stats.renderedCount, 'expected all 5 math spans/blocks rendered: ' + JSON.stringify(stats));
    must(stats.hasMatrix && stats.hasRoot && stats.hasFrac, 'expected matrix, root, and fraction MathML: ' + JSON.stringify(stats));
    must(stats.wideOverflowX === 'auto' || stats.wideOverflowX === 'scroll', 'wide display math should scroll inside its own block');
    must(!stats.pageOverflow, 'wide display math overflowed the viewport');
    must(fs.readFileSync(mathFile, 'utf8') === before, 'rendering math modified the file on disk');
  });

  await runner.check('hostile and unterminated formulas fall back safely to raw text with zero links or scripts', async () => {
    const before = fs.readFileSync(hostileMathFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/HostileMath.md`);
    await page.waitForFunction(() => document.querySelectorAll('.md-math[data-math-done]').length >= 5);

    const check = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      return {
        xss: window.__xss || null,
        links: sheet.querySelectorAll('.md-math a, .md-math [href], .md-math [xlink\\:href]').length,
        imgs: sheet.querySelectorAll('.md-math img, .md-math script').length,
        fallbacks: sheet.querySelectorAll('.md-math-fallback').length,
        text: sheet.textContent || '',
      };
    });
    must(!check.xss, 'hostile formula ran script');
    must(check.links === 0 && check.imgs === 0, 'hostile formula injected link or image: ' + JSON.stringify(check));
    must(check.fallbacks >= 5, 'expected hostile/broken formulas to fall back to text: ' + JSON.stringify(check));
    must(check.text.includes('\\href{javascript:window.__xss=1}{click}'), 'fallback text missing hostile source');
    must(check.text.includes('\\frac{1}{2 + \\left( a + b'), 'fallback text missing unterminated formula');
    must(fs.readFileSync(hostileMathFile, 'utf8') === before, 'hostile formulas modified file on disk');
  });

  await runner.check('a chart over several years says which year, and one that names its own dates keeps them', async () => {
    const chart = (...lines) => ['```mermaid', 'gantt', '  dateFormat YYYY-MM-DD', ...lines.map(l => '  ' + l), '```', ''].join('\n');
    fs.writeFileSync(path.join(root, 'Years.md'), [chart('Survey :a1, 2026-03-10, 700d'), chart('Count :a1, 2026-12-10, 40d'), chart('axisFormat %Y-%m-%d', 'Count :a1, 2026-12-10, 40d'), chart('Plan :a1, 2026-12-07, 210d'), chart('Count :a1, 2026-12-01, 2027-01-01'), chart('Short :a1, 2026-12-28, 8d'), chart('Late :a1, 2026-02-10, 2027-01-05'), chart('Later :a1, 2026-04-20, 2027-01-02'), chart('Whole :a1, 2026-01-02, 2026-12-31')].join('\n'));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Years.md`);
    await page.waitForFunction(() => document.querySelectorAll('pre.md-mermaid .md-mermaid-svg svg').length === 9);
    const [long, winter, own, plan, one, short, late, later, whole] = await page.locator('.mermaid-gantt').evaluateAll(all => all.map(svg => [...svg.querySelectorAll('g.tick text')].map(t => t.textContent)));
    const say = JSON.stringify([long, winter, own, plan, one, short, late, later, whole]);
    const years = list => list.filter(l => /\b20\d\d$/.test(l)).map(l => l.slice(-4)).join();
    must(long.length > 2 && years(long) === '2026,2027' && long.every(l => /^[A-Z][a-z]{2}( 20\d\d)?$/.test(l)), 'months in several years: ' + say);
    must(years(winter) === '2026,2027' && winter.every(l => /^\d{1,2} (Dec|Jan)( 20\d\d)?$/.test(l)), 'days in two years: ' + say);
    must(plan.length > 2 && years(plan) === '2027' && plan[0].endsWith('2027'), 'it begins in another year than its first date: ' + say);
    must(one.length > 1 && years(one) === '2026', 'its last date is in the next year: ' + say);
    must(short.length >= 3 && years(short) === '2026,2027', 'a few days over New Year: ' + say);
    must(years(late).startsWith('2026') && years(later).startsWith('2026') && years(whole) === '', 'a few days into the next year, and a whole one: ' + say);
    must(own.length && own.every(t => /^202[67]-\d\d-\d\d$/.test(t)), 'its own: ' + say);
  });

  await runner.check('full Mermaid suite renders sanitized SVGs, redraws on theme/light change, and click opens raw editor', async () => {
    const before = fs.readFileSync(mermaidFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Diagrams.md`);
    await page.waitForFunction(() => document.querySelectorAll('pre.md-mermaid .md-mermaid-svg svg').length === 5);

    must(vendorHits.some(p => p === '/ui/vendor/mermaid/mermaid.min.js'), 'Mermaid script was not loaded');
    const dayInfo = await page.evaluate(() => {
      const svgs = [...document.querySelectorAll('pre.md-mermaid .md-mermaid-svg svg')];
      const bad = document.querySelectorAll('pre.md-mermaid script, pre.md-mermaid foreignObject, pre.md-mermaid a').length;
      const firstPre = document.querySelector('pre.md-mermaid');
      const ganttTicks = [...document.querySelectorAll('.mermaid-gantt g.tick text')].map(t => t.textContent);
      return {
        count: svgs.length,
        bad,
        themeKey: firstPre?.dataset.mermaidTheme || '',
        sampleStyle: svgs[0]?.getAttribute('style') || '',
        wideFade: firstPre?.dataset.fade || '',
        wideScrolls: firstPre ? firstPre.scrollWidth > firstPre.clientWidth : false,
        seqActors: document.querySelectorAll('.mermaid-sequence rect.actor').length,
        ganttTicks,
        mindLines: document.querySelectorAll('.mermaid-mindmap line[class*="node-line"]').length,
        pieOuter: document.querySelectorAll('.mermaid-pie .pieOuterCircle').length,
      };
    });
    must(dayInfo.count === 5, 'expected all 5 diagram kinds (flowchart, sequence, gantt, mindmap, pie) rendered');
    must(dayInfo.bad === 0, 'rendered Mermaid SVG contained disallowed script/foreignObject/anchor');
    must(dayInfo.wideScrolls && dayInfo.wideFade === 'right', 'wide flowchart should scroll with right edge fade: ' + JSON.stringify(dayInfo));
    must(dayInfo.seqActors === 2, 'sequence diagram should not mirror actors at bottom: ' + dayInfo.seqActors);
    must(dayInfo.ganttTicks.length >= 2 && dayInfo.ganttTicks.every(t => /^\d{1,2} [A-Z][a-z]{2}$/.test(t)), 'gantt ticks should use compact %-d %b format: ' + JSON.stringify(dayInfo.ganttTicks));
    must(dayInfo.mindLines === 0, 'mindmap should have no stray Mermaid node-line underlines');
    must(dayInfo.pieOuter === 0, 'pie chart should have no outer ring');

    // Switch to night and verify automatic redraw with night theme tokens
    await page.evaluate(() => {
      document.documentElement.dataset.light = 'night';
    });
    await page.waitForFunction(
      prevKey => {
        const el = document.querySelector('pre.md-mermaid');
        return el && el.dataset.mermaidDone === '1' && el.dataset.mermaidTheme && el.dataset.mermaidTheme !== prevKey;
      },
      dayInfo.themeKey,
    );
    const nightInfo = await page.evaluate(() => ({
      themeKey: document.querySelector('pre.md-mermaid')?.dataset.mermaidTheme || '',
      sampleStyle: document.querySelector('pre.md-mermaid svg')?.getAttribute('style') || '',
    }));
    must(nightInfo.themeKey !== dayInfo.themeKey, 'Mermaid did not update theme key on night switch');
    must(nightInfo.sampleStyle !== dayInfo.sampleStyle, 'Mermaid SVG colours did not update on night switch');

    // Click rendered diagram to open raw source editor in sheet.js, then Escape back to rendered SVG
    await page.locator('pre.md-mermaid').first().click();
    await page.waitForSelector('.sheet textarea.md-edit');
    const editVal = await page.locator('.sheet textarea.md-edit').inputValue();
    must(editVal.includes('flowchart LR') && editVal.includes('A[Take the bearings] --> B{Do they agree}'), 'clicking Mermaid diagram did not open raw source');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('pre.md-mermaid .md-mermaid-svg svg').length === 5);
    must(fs.readFileSync(mermaidFile, 'utf8') === before, 'Mermaid render/edit cycle modified file on disk');
  });

  await runner.check('hostile and invalid Mermaid diagrams strip scripts/links/foreignObject and fall back cleanly', async () => {
    const before = fs.readFileSync(hostileMermaidFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/HostileDiagrams.md`);
    await page.waitForFunction(() => document.querySelectorAll('pre[data-lang="mermaid"][data-mermaid-done="1"]').length === 2);

    const check = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const allSvgNodes = [...sheet.querySelectorAll('svg, svg *')];
      const hasHandler = allSvgNodes.some(el => [...el.attributes].some(a => a.name.toLowerCase().startsWith('on')));
      const hasJsHref = allSvgNodes.some(el =>
        [...el.attributes].some(a => /javascript:|vbscript:/i.test(a.value)),
      );
      const strayErrorDivs = [...document.body.children].filter(el => /^dax-mmd-/.test(el.id)).length;
      const fallbacks = [...sheet.querySelectorAll('pre.md-mermaid-fallback')];
      return {
        xss: window.__xss || null,
        scripts: sheet.querySelectorAll('script').length,
        foreignObjects: sheet.querySelectorAll('foreignObject').length,
        anchorsInSvg: sheet.querySelectorAll('svg a').length,
        imgsInSvg: sheet.querySelectorAll('svg img, svg image').length,
        hasHandler,
        hasJsHref,
        strayErrorDivs,
        renderedCount: sheet.querySelectorAll('pre.md-mermaid svg').length,
        fallbackCount: fallbacks.length,
        fallbackText: fallbacks.map(f => f.textContent || '').join('\n'),
      };
    });
    must(!check.xss, 'hostile Mermaid diagram executed script');
    must(check.renderedCount === 1, 'hostile diagram with valid syntax should still render sanitized SVG: ' + JSON.stringify(check));
    must(
      check.scripts === 0 &&
        check.foreignObjects === 0 &&
        check.anchorsInSvg === 0 &&
        check.imgsInSvg === 0 &&
        !check.hasHandler &&
        !check.hasJsHref,
      'hostile SVG content survived sanitization: ' + JSON.stringify(check),
    );
    must(check.strayErrorDivs === 0, 'Mermaid left stray error div in document.body');
    must(check.fallbackCount >= 1 && check.fallbackText.includes('[broken'), 'invalid Mermaid diagram did not fall back to raw source');
    must(fs.readFileSync(hostileMermaidFile, 'utf8') === before, 'hostile diagrams modified file on disk');
  });

  await runner.check('Mermaid diagram that exceeds timeout falls back to raw source text', async () => {
    await page.evaluate(() => {
      window.__alexandriaMermaidTimeoutMs = 1;
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/TimeoutDiagram.md`);
    await page.waitForFunction(() => document.querySelector('pre[data-lang="mermaid"][data-mermaid-done="1"]') !== null);

    const state = await page.evaluate(() => {
      const pre = document.querySelector('pre[data-lang="mermaid"]');
      window.__alexandriaMermaidTimeoutMs = 0;
      return {
        fallback: pre?.dataset.mermaidFallback || '',
        error: pre?.dataset.mermaidError || '',
        hasSvg: !!pre?.querySelector('svg'),
        text: pre?.textContent || '',
      };
    });
    must(state.fallback === '1' && state.error === 'timeout' && !state.hasSvg, 'timed-out Mermaid did not fall back: ' + JSON.stringify(state));
    must(state.text.includes('Start --> Middle --> End'), 'timed-out Mermaid lost source text');
  });

  await runner.check('daybook entries render math and Mermaid immediately in reading mode without clicking to edit', async () => {
    const before = fs.readFileSync(dayEntryFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/daybook`);
    await page.waitForSelector('.db-day[data-date="2026-04-02"] .md-math.is-rendered math');
    await page.waitForSelector('.db-day[data-date="2026-04-02"] pre.md-mermaid svg');
    must(fs.readFileSync(dayEntryFile, 'utf8') === before, 'rendering daybook math/mermaid modified the file');
  });

  await runner.check('a timeline, branches, a journey and quadrants have the letters and the colours of the page, and stand as they are drawn', async () => {
    const parts = ['timeline\n  title A year\n  January : Order seed\n  March : Sow', 'gitGraph\n  commit\n  branch beds\n  commit\n  branch paths\n  commit\n  branch fence\n  commit\n  checkout main\n  merge beds', 'journey\n  title A day\n  section Morning\n    Water: 5: You\n    Weed: 2: You, Ines', 'quadrantChart\n  title Plants\n  x-axis Little --> Much\n  quadrant-1 With help\n  Beans: [0.3, 0.8]'];
    const made = await fetch(srv.baseUrl + '/api/notes/file', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'Four diagrams.md', content: parts.map(p => '```mermaid\n' + p + '\n```\n').join('\n') }) });
    must(made.ok, 'the note is not made');
    for (const light of ['day', 'night']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=${light}#human-memory/n/Four%20diagrams.md`);
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('.ns pre.md-mermaid svg').length === 4);
      const wrong = await page.evaluate(() => {
        const out = [], rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number), bright = c => rgb(c).reduce((a, x, i) => a + x * [0.299, 0.587, 0.114][i], 0),
          face = getComputedStyle(document.querySelector('.ns pre.md-mermaid')).fontFamily;
        for (const svg of document.querySelectorAll('.ns pre.md-mermaid svg')) {
          const kind = svg.getAttribute('class');
          for (const t of svg.querySelectorAll('text')) if (getComputedStyle(t).fontFamily !== face) out.push(`${kind}: “${t.textContent}” is in ${getComputedStyle(t).fontFamily}`);
          for (const p of svg.querySelectorAll('path')) if (getComputedStyle(p).transform !== 'none' && !p.hasAttribute('transform')) out.push(`${kind}: a line is turned`);
          for (const r of svg.querySelectorAll('rect, path, circle')) {
            const [a, b, c] = rgb(getComputedStyle(r).fill), most = Math.max(a, b, c), least = Math.min(a, b, c);
            if (getComputedStyle(r).fill !== 'none' && least === 255) out.push(`${kind}: white`);
            if (b > a + 12 && b > c + 12) out.push(`${kind}: green ${[a, b, c]} ${most}`);
          }
          svg.querySelectorAll('.branchLabelBkg').forEach((r, i) => { const t = svg.querySelectorAll('.branchLabel text')[i]; if (Math.abs(bright(getComputedStyle(r).fill) - bright(getComputedStyle(t).fill)) < 60) out.push(`${t.textContent} cannot be read`); });
        }
        return out;
      });
      must(!wrong.length, light + ': ' + [...new Set(wrong)].slice(0, 6).join(' | '));
    }
  });

  await runner.check('zero uncaught page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
