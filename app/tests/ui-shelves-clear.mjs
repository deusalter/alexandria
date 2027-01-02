#!/usr/bin/env node
// Shelf spine & drawn-cover clearance: across all eleven themes (day & night, 1920x1080 & 1280x800),
// words (title, chosen manuscript line, author) and cover drawings (Mordant sprigs, Habitus specimens,
// Legenda beasts, Zwischenraum star trails) keep clear of each other with short/long titles, with and
// without a chosen line, and with and without a long author; and no spine title touches a head/foot band
// or binder's ornament in row mode (10 books) or case mode (60 books).
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const THEMES = ['mordant', 'legenda', 'proof', 'fairsheet', 'glossa', 'tacet', 'selvedge', 'habitus', 'engine', 'zwischenraum', 'lucubration'];
const STRESS_BOOKS = [
  { title: 'Fog', author: '', year: 1842, spineMm: 14, heightMm: 180, status: 'reading', progress: 0.35 },
  { title: 'Ash', author: 'Bartholomew Cornelius Featherstonehaugh-Montgomery', year: 1912, spineMm: 18, heightMm: 210, status: 'unread', progress: 0 },
  { title: 'A Short History of Fog and Other Weather', author: '', year: 1798, spineMm: 24, heightMm: 225, status: 'read', progress: 1 },
  { title: 'The Northern Soundings of the Coastline', author: 'Alexandrina Wilhelmina von Brandenburg-Schwedt', year: 1888, spineMm: 32, heightMm: 235, status: 'reading', progress: 0.55 },
  { title: 'Observations on Modern Coastal Gardening and Winter Lighthouses', author: 'Jean-Baptiste Pierre Antoine de Monet de Lamarck', year: 1821, spineMm: 26, heightMm: 245, status: 'unread', progress: 0 },
  { title: 'Leaves of Grass', author: 'Walt Whitman', year: 1855, spineMm: 22, heightMm: 220, status: 'read', progress: 1 },
  { title: 'Phaedrus', author: 'Plato', year: 1720, spineMm: 16, heightMm: 195, status: 'unread', progress: 0 },
  { title: 'Moby-Dick; or, The Whale', author: 'Herman Melville', year: 1851, spineMm: 34, heightMm: 240, status: 'reading', progress: 0.4 },
  { title: 'The Anatomy of Melancholy', author: 'Robert Burton', year: 1621, spineMm: 30, heightMm: 230, status: 'read', progress: 1 },
  { title: 'Walden', author: 'Henry David Thoreau', year: 1854, spineMm: 20, heightMm: 205, status: 'unread', progress: 0 },
];

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1842' }), 'soundings.epub');
  const makeMs = async (title, text) => {
    const res = await fetch(`${srv.baseUrl}/api/manuscripts`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, kind: 'novel' }),
    });
    const data = await res.json();
    const msId = data.manuscript?.id || data.id;
    if (text && msId) {
      await fetch(`${srv.baseUrl}/api/manuscripts/${encodeURIComponent(msId)}/chapters/1`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
    }
  };
  await makeMs('Sea', 'The harbour light held steady over the wet stone until the tide turned back.');
  await makeMs('A Short History of Fog and Coastal Letters', 'Before dawn the ink dried pale across the margin of the ledger.');
  await makeMs('Oar', '');

  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  const buildCorpus = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, stress = ${JSON.stringify(STRESS_BOOKS)};
    A.works.length = 0;
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = stress[i % stress.length];
      return { ...one, id: 'w' + i, title: i < stress.length ? s.title : s.title + ' ' + (Math.floor(i / stress.length) + 1), short: '', author: s.author, authorSort: s.author,
        year: s.year + (i % 40), spineMm: s.spineMm, heightMm: s.heightMm, status: i < 2 ? 'reading' : i < 6 ? 'read' : 'unread', progress: i < 2 ? 0.35 : i < 6 ? 1 : 0, annotationCount: (i * 7) % 45, timesRead: i % 4 };
    });
    A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;

  const measureClearance = (page) => page.evaluate(() => {
    const issues = [];
    for (const b of document.querySelectorAll('.st-book, .m-book')) {
      const turned = b.style.transform;
      if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const br = b.getBoundingClientRect();
      if (!br.width || !br.height) { b.style.transform = turned; continue; }

      if (b.classList.contains('face') && !b.querySelector('img')) {
        const title = b.querySelector('.st-title, .m-title');
        const ink = b.querySelector('.lib-ink');
        const author = b.querySelector('.st-author, .m-author');
        const tr = title?.getBoundingClientRect();
        const ir = ink && getComputedStyle(ink).display !== 'none' ? ink.getBoundingClientRect() : null;
        const ar = author && author.textContent.trim() ? author.getBoundingClientRect() : null;

        if (tr && ar && tr.bottom > ar.top + 0.5) issues.push(`cover title overlaps author on ${b.id}`);
        if (tr && ir && tr.bottom > ir.top + 0.5) issues.push(`cover title overlaps chosen line on ${b.id}`);
        if (ir && ar && ir.bottom > ar.top + 0.5) issues.push(`cover chosen line overlaps author on ${b.id}`);

        // DOM SVG artwork (.hb-plate svg, .lg-beast svg)
        for (const artSel of ['.hb-plate svg', '.lg-beast svg']) {
          const art = b.querySelector(artSel);
          if (!art || getComputedStyle(art.parentElement).display === 'none') continue;
          const pr = art.getBoundingClientRect();
          if (!pr.width || !pr.height) continue;
          for (const [who, r] of [['title', tr], ['chosen line', ir], ['author', ar]]) {
            if (r && r.width && r.height && pr.top < r.bottom - 0.5 && pr.bottom > r.top + 0.5 && pr.left < r.right - 0.5 && pr.right > r.left + 0.5) {
              issues.push(`cover ${artSel} overlaps ${who} on ${b.id}: art=${Math.round(pr.top - br.top)}..${Math.round(pr.bottom - br.top)} vs ${who}=${Math.round(r.top - br.top)}..${Math.round(r.bottom - br.top)}`);
            }
          }
        }

        // Mordant canvas botanical sprig (recorded exact stroke bounds in book coords)
        if (b.dataset.artBox) {
          const [top, bot, left, right] = b.dataset.artBox.split(',').map(Number);
          const pr = { top: br.top + top, bottom: br.top + bot, left: br.left + left, right: br.left + right };
          for (const [who, r] of [['title', tr], ['chosen line', ir], ['author', ar]]) {
            if (r && r.width && r.height && pr.top < r.bottom - 0.5 && pr.bottom > r.top + 0.5 && pr.left < r.right - 0.5 && pr.right > r.left + 0.5) {
              issues.push(`Mordant cover drawing overlaps ${who} on ${b.id}: art=${top}..${bot} vs ${who}=${Math.round(r.top - br.top)}..${Math.round(r.bottom - br.top)}`);
            }
          }
        }

        // Zwischenraum canvas star trails
        const trails = b.querySelector('.z-trails');
        if (trails?.dataset.artTop && tr) {
          const top = Number(trails.dataset.artTop);
          if (br.top + top < tr.bottom - 0.5) {
            issues.push(`Zwischenraum trails overlap title on ${b.id}: trailTop=${top} < titleBot=${Math.round(tr.bottom - br.top)}`);
          }
        }

        b.style.transform = turned;
        continue;
      }

      if (b.classList.contains('lib-stack')) { b.style.transform = turned; continue; }
      const spine = b.querySelector('.st-spine > span, .m-spine > span');
      if (!spine || !spine.textContent.trim()) { b.style.transform = turned; continue; }
      const range = document.createRange();
      range.selectNodeContents(spine);
      const tr = range.getBoundingClientRect();
      if (!tr.width || !tr.height) { b.style.transform = turned; continue; }

      const isLabel = b.classList.contains('lib-label');
      const label = spine.textContent.trim().slice(0, 26);

      // Theme-drawn head/foot bands and tabs
      for (const band of b.querySelectorAll('.sv-head, .sv-foot, .fs-band-top, .fs-band-bot, .gl-band-top, .gl-band-bot, .hb-spine-top, .hb-spine-bot, .hb-mark, .t-stave-top, .t-stave-bot, .lg-head')) {
        if (getComputedStyle(band).display === 'none') continue;
        const dr = band.getBoundingClientRect();
        if (dr.width < 1 || dr.height < 1) continue;
        if (tr.top < dr.bottom + 0.5 && tr.bottom > dr.top - 0.5 && tr.left < dr.right && tr.right > dr.left) {
          issues.push(`"${label}" meets ${band.className} (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)} vs band ${Math.round(dr.top - br.top)}..${Math.round(dr.bottom - br.top)})`);
        }
      }

      // Painted spine bands & manuscript stitches (.gl-bands, .gl-stitches positioned via spineFreeBand)
      for (const layer of b.querySelectorAll('[data-bands]')) {
        if (getComputedStyle(layer).display === 'none') continue;
        const ys = String(layer.dataset.bands || '').split(',').map(Number).filter(n => Number.isFinite(n));
        for (const y of ys) {
          const bandTop = br.top + y - 2;
          const bandBot = br.top + y + 2;
          if (tr.top < bandBot + 1 && tr.bottom > bandTop - 1) {
            issues.push(`"${label}" meets ${layer.className} at y=${y} (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)})`);
          }
        }
      }

      // .lib-label framing rules (inset 0 1px / inset 0 -1px on .st-spine/.m-spine)
      if (isLabel) {
        const spBox = b.querySelector('.st-spine, .m-spine')?.getBoundingClientRect();
        if (spBox && getComputedStyle(b.querySelector('.st-spine, .m-spine')).boxShadow !== 'none') {
          if (tr.top < spBox.top + 1.5) issues.push(`"${label}" (label) meets upper framing rule (${Math.round(tr.top - spBox.top)}px)`);
          if (tr.bottom > spBox.bottom - 1.5) issues.push(`"${label}" (label) meets lower framing rule (${Math.round(spBox.bottom - tr.bottom)}px)`);
        }
      }

      // Shared binder's tooling (.lib-tool) head/foot rules, raised bands, and ornaments
      const tool = b.querySelector('.lib-tool');
      if (tool && getComputedStyle(tool).display !== 'none') {
        const paths = [...tool.querySelectorAll('path')];
        if (!isLabel) {
          const topBandBot = br.top + br.height * (6.2 / 220);
          const botBandTop = br.top + br.height * (213.8 / 220);
          if (tr.top < topBandBot + 0.5) issues.push(`"${label}" meets top lib-tool band (${Math.round(tr.top - br.top)} < ${Math.round(topBandBot - br.top)})`);
          if (tr.bottom > botBandTop - 0.5) issues.push(`"${label}" meets bottom lib-tool band (${Math.round(tr.bottom - br.top)} > ${Math.round(botBandTop - br.top)})`);
        } else {
          const upBandBot = br.top + br.height * (41.2 / 220);
          const loBandTop = br.top + br.height * (160.8 / 220);
          if (tr.top < upBandBot + 0.5) issues.push(`"${label}" (label) meets upper raised band (${Math.round(tr.top - br.top)} < ${Math.round(upBandBot - br.top)})`);
          if (tr.bottom > loBandTop - 0.5) issues.push(`"${label}" (label) meets lower raised band (${Math.round(tr.bottom - br.top)} > ${Math.round(loBandTop - br.top)})`);
          for (let pi = 1; pi < paths.length; pi++) {
            const pr = paths[pi].getBoundingClientRect();
            if (tr.top < pr.bottom + 0.5 && tr.bottom > pr.top - 0.5) {
              issues.push(`"${label}" (label) meets ornament #${pi} (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)} vs orn ${Math.round(pr.top - br.top)}..${Math.round(pr.bottom - br.top)})`);
            }
          }
        }
      }
      b.style.transform = turned;
    }
    return issues;
  });

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  let activeBody = buildCorpus(4);
  await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: activeBody }));

  await runner.check('drawn covers keep words and drawings clear across all 11 themes (short/long titles, with/without chosen line, with/without long author)', async () => {
    activeBody = buildCorpus(4);
    for (const [light, vp] of [['night', { width: 1920, height: 1080 }], ['day', { width: 1280, height: 800 }]]) {
      await page.setViewportSize(vp);
      for (const theme of THEMES) {
        // 1. Manuscripts face-out: short + chosen line, long + chosen line, short + no line.
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book, .m-book');
        await page.evaluate(async () => {
          const { store } = await import('/ui/js/store.js');
          const { redraw } = await import('/ui/js/router.js');
          store.set('libShow', 'mine');
          redraw({ keepScroll: false });
        });
        await page.evaluate(() => document.fonts.ready);
        if (theme !== 'proof') await page.waitForSelector('#book-ms-sea.face .lib-ink', { timeout: 6000 });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const msIssues = await measureClearance(page);
        ok(!msIssues.length, `manuscripts ${theme}/${light} ${vp.width}x${vp.height}: ${msIssues.slice(0, 4).join('; ')}`);
        if (theme === 'mordant') {
          const seaArt = await page.evaluate(() => ({
            seaInk: Boolean(document.querySelector('#book-ms-sea .lib-ink')),
            seaArt: Boolean(document.querySelector('#book-ms-sea')?.dataset.artBox),
            oarArt: Boolean(document.querySelector('#book-ms-oar')?.dataset.artBox),
          }));
          ok(seaArt.seaInk && !seaArt.seaArt, `Mordant manuscript with line must not draw sprig behind it: ${JSON.stringify(seaArt)}`);
          ok(seaArt.oarArt, `Mordant manuscript without line keeps its drawn sprig: ${JSON.stringify(seaArt)}`);
        }

        // 2. Pictureless books face-out: 3-letter & 40-letter titles, with and without long author.
        await page.evaluate(async () => {
          const { store } = await import('/ui/js/store.js');
          const { redraw } = await import('/ui/js/router.js');
          store.set('libShow', 'all');
          redraw({ keepScroll: false });
        });
        await page.waitForTimeout(200);
        const bookIssues = await measureClearance(page);
        ok(!bookIssues.length, `books ${theme}/${light} ${vp.width}x${vp.height}: ${bookIssues.slice(0, 4).join('; ')}`);
      }
    }
  });

  await runner.check('10 books in row mode (day & night): no spine title touches head band or ornament in any theme', async () => {
    activeBody = buildCorpus(10);
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const theme of THEMES) {
      for (const light of ['day', 'night']) {
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book, .m-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(140);
        const issues = await measureClearance(page);
        ok(!issues.length, `${theme}/${light} (10 books): ${issues.slice(0, 4).join('; ')}`);
      }
    }
  });

  await runner.check('6, 40 and 500 books across all 11 themes at 1920x1080 and 1280x800: no painted band, rule, or stitch meets any spine title', async () => {
    for (const [n, light, vp] of [
      [6, 'night', { width: 1920, height: 1080 }],
      [40, 'day', { width: 1920, height: 1080 }],
      [40, 'night', { width: 1280, height: 800 }],
      [500, 'night', { width: 1920, height: 1080 }],
      [500, 'day', { width: 1280, height: 800 }],
    ]) {
      activeBody = buildCorpus(n);
      await page.setViewportSize(vp);
      for (const theme of THEMES) {
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${n}&theme=${theme}&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book, .m-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(110);
        const issues = await measureClearance(page);
        ok(!issues.length, `${theme}/${light} ${vp.width}x${vp.height} (${n} books): ${issues.slice(0, 4).join('; ')}`);
      }
    }
  });

  await runner.check('space-free scripts (Japanese, Chinese, Thai) and long hyphenated words wrap whole instead of truncating, while indivisible words still ellipsize', async () => {
    const JA = '吾輩は猫である。夏目漱石の長編小説全集第一巻上下合本版';
    const ZH = '红楼梦曹雪芹著人民文学出版社古典文学读本丛书';
    const TH = 'หนังสือประวัติศาสตร์แห่งท้องทะเลตะวันออกและหมู่เกาะอันไกลโพ้น';
    const HY = 'l’anti-inflammatoire-post-traumatique';
    const ONE = 'Supercalifragilisticexpialidocious';
    const MULTI_BOOKS = [
      { id: 'w-ja', title: JA, author: '夏目漱石', lang: 'ja', spineMm: 28, heightMm: 205 },
      { id: 'w-zh', title: ZH, author: '曹雪芹', lang: 'zh', spineMm: 26, heightMm: 205 },
      { id: 'w-th', title: TH, author: 'สุนทรภู่', lang: 'th', spineMm: 26, heightMm: 205 },
      { id: 'w-hy', title: HY, author: 'Camille Laurent', lang: 'fr', spineMm: 24, heightMm: 195 },
      { id: 'w-one', title: ONE, author: 'Clara Fenwick', lang: 'en', spineMm: 20, heightMm: 185 },
    ];
    activeBody = corpus + `;(() => {
      const A = ALEXANDRIA, one = A.works.find(w => !w.id.startsWith('ms-') && ((w.chapterCount || 0) > 0 || (w.anchorTexts || []).length > 0)) || A.works[0], items = ${JSON.stringify(MULTI_BOOKS)};
      const more = Array.from({ length: 18 }, (_, i) => {
        const s = items[i % items.length];
        return { ...one, id: i < items.length ? s.id : 'w-fill-' + i, title: i < items.length ? s.title : 'Notes ' + i, short: '', author: s.author, authorSort: s.author, lang: s.lang, spineMm: s.spineMm, heightMm: s.heightMm, status: 'unread', progress: 0 };
      });
      A.works.splice(0, A.works.length, ...more);
      if (A.reindex) A.reindex();
    })();`;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=glossa&light=night#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.st-book');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(140);

    // 1. Direct unit check of safeTitleWords on space-free scripts, hyphenated words, and indivisible Latin words
    const direct = await page.evaluate(async ({ JA, ZH, TH, HY, ONE }) => {
      const { safeTitleWords } = await import('/ui/js/shelf-plan.js');
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      const measure = (t, px) => [...seg.segment(t)].length * px * 0.72;
      return {
        ja: safeTitleWords(JA, 130, 14, measure),
        zh: safeTitleWords(ZH, 130, 14, measure),
        th: safeTitleWords(TH, 160, 14, measure),
        hy: safeTitleWords(HY, 180, 14, measure),
        one: safeTitleWords(ONE, 150, 14, measure),
      };
    }, { JA, ZH, TH, HY, ONE });
    ok(direct.ja === JA, `Japanese title must not be truncated: got "${direct.ja}"`);
    ok(direct.zh === ZH, `Chinese title must not be truncated: got "${direct.zh}"`);
    ok(direct.th === TH, `Thai title must not be truncated: got "${direct.th}"`);
    ok(direct.hy === HY, `Hyphenated title must not be truncated: got "${direct.hy}"`);
    ok(direct.one.endsWith('…') && direct.one.length < ONE.length, `Indivisible Latin word must ellipsize: got "${direct.one}"`);

    // 2. Rendered spines on the shelf keep full Japanese, Chinese, Thai, and hyphenated titles intact
    for (const theme of ['glossa', 'mordant', 'tacet']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(120);
      const rendered = await page.evaluate(() => {
        const out = {};
        for (const id of ['w-ja', 'w-zh', 'w-th', 'w-hy']) {
          const el = document.querySelector('#book-' + id);
          out[id] = el?.querySelector('.st-spine, .m-spine, .st-title, .m-title, .lib-flat')?.textContent?.trim() || '';
        }
        return out;
      });
      ok(rendered['w-ja'] === JA, `${theme}: Japanese spine/cover truncated to "${rendered['w-ja']}"`);
      ok(rendered['w-zh'] === ZH, `${theme}: Chinese spine/cover truncated to "${rendered['w-zh']}"`);
      ok(rendered['w-th'] === TH, `${theme}: Thai spine/cover truncated to "${rendered['w-th']}"`);
      ok(rendered['w-hy'].replace(/\u2011/g, '-') === HY, `${theme}: hyphenated spine/cover truncated to "${rendered['w-hy']}"`);
    }
  });

  await runner.check('Glossa silk ribbon hangs on the exact same book the left bar names beside Reader (40 books)', async () => {
    activeBody = corpus + `;(() => {
      const A = ALEXANDRIA, one = A.works.find(w => !w.id.startsWith('ms-') && ((w.chapterCount || 0) > 0 || (w.anchorTexts || []).length > 0)) || A.works[0], stress = ${JSON.stringify(STRESS_BOOKS)};
      const more = Array.from({ length: 40 }, (_, i) => {
        const s = stress[i % stress.length];
        const title = i === 0 ? 'Sensations of Palermo' : i === 7 ? 'On Attentive Inferences' : (s.title + ' ' + (i + 1));
        return {
          ...one,
          id: 'w-r-' + i,
          title,
          short: '',
          author: s.author,
          authorSort: s.author,
          year: s.year + (i % 30),
          spineMm: s.spineMm,
          heightMm: s.heightMm,
          status: i === 0 ? 'read' : i === 7 ? 'reading' : 'unread',
          progress: i === 0 ? 1 : i === 7 ? 0.45 : 0,
          timesRead: i === 0 ? 1 : 0,
          lastOpened: '',
        };
      });
      A.works.splice(0, A.works.length, ...more);
      if (A.reindex) A.reindex();
    })();`;
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=glossa&light=night#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.st-book');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(160);

    const checkAgreement = async (label) => {
      const res = await page.evaluate(async () => {
        const { readerTarget } = await import('/ui/js/router.js');
        const target = readerTarget(null, { openedOnly: true });
        const railName = document.querySelector('#rail [data-place="reader"] .rail-sub, #rail .rail-place[data-place="reader"] .rail-sub, .rail-item[data-place="reader"] .rail-sub')?.textContent?.trim() || '';
        const ribbons = [...document.querySelectorAll('.gl-ribbon')].map(r => r.closest('.st-book')?.id || '');
        return { targetId: target?.work?.id || null, targetLabel: target?.label || '', railName, ribbons };
      });
      ok(res.targetId, `${label}: expected an opened readerTarget`);
      ok(res.ribbons.length === 1 && res.ribbons[0] === 'book-' + res.targetId,
        `${label}: Glossa ribbon (${JSON.stringify(res.ribbons)}) must match readerTarget (book-${res.targetId} "${res.targetLabel}", rail="${res.railName}")`);
      if (res.railName) ok(res.railName === res.targetLabel, `${label}: rail "${res.railName}" != target "${res.targetLabel}"`);
      const palermo = await page.evaluate(() => document.querySelector('#book-w-r-0 .st-title, #book-w-r-0 .st-spine')?.textContent?.trim() || '');
      ok(palermo === 'Sensations of Palermo', `${label}: face-out title must stay whole, got "${palermo}"`);
    };

    await checkAgreement('default 40-book opened history');

    // Now switch last.reader to w-r-7 ("On Attentive Inferences") and confirm both rail and ribbon move together
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      const { redraw } = await import('/ui/js/router.js');
      store.set('last.reader', 'w-r-7');
      redraw({ keepScroll: false });
    });
    await page.waitForTimeout(160);
    await checkAgreement('after switching last.reader to w-r-7');
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
