// Takes the guide's pictures (guide/pictures/) from the app itself:  node scripts/guide-pictures.mjs [name ...]
// The archive in them holds the ten classics, a short made-up draft with a few notes, and three discoveries that an agent
// really made between these books (docs/connections-quality.md). It is made anew each time and thrown away.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium } from 'playwright-core';
import { startServer } from '../server/index.mjs';
import { addStarter, listStarters } from '../server/starters.mjs';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'guide', 'pictures');
const WALDEN = 't-walden-and-on-the-duty-of-civil-disobedience-', EMERSON = 't-essays-by-ralph-waldo-emerson-', WHALE = 't-moby-dick-';
const DRAFT = ['The lamp was lit at four that week, because the light went at four. The keeper kept two books. In the one that the Board had sent he wrote the hour, the wind and the state of the glass, and nobody ever found a word in it that was not about the weather.',
  'The other had no lines. He had meant to put down only the tides, but the tides would not stay in their column. They ran over into'].join('\n\n');
const FOUND = [
  ['Emerson’s vision, seen from the mast-head', 'Emerson treats the loss of person, place and time in vision as contact with truth; Melville shows the same dissolving in a daydreaming lookout who mistakes the ocean for the universal soul and misses the whales.',
    [WHALE + '35:12', 'at last he loses his identity; takes the mystic ocean at his feet for the visible image of that deep, blue, bottomless soul, pervading mankind and nature'], [EMERSON + '5:29', 'The soul raised over passion beholds identity and eternal causation, perceives the self-existence of Truth and Right']],
  ['Spring: fly off or stay rooted', 'The same spring signs push Whitman and Thoreau in opposite directions: Whitman’s soul wants to break loose and sail away, while Thoreau finds renewal in what stays rooted and grows back.',
    ['t-leaves-of-grass-200:1', 'Come, let us lag here no longer, let us be up and away!'], [WALDEN + '18:13', 'So our human life but dies down to its root, and still puts forth its green blade to eternity.']],
  ['The harpoon line burns its thrower', 'Emerson says speech is a harpoon whose uncoiling line can maim the one who threw it. Melville shows that recoil literally, as the line sears Stubb’s own hands the instant the harpoon flies.',
    [EMERSON + '4:31', 'it is a harpoon hurled at the whale, unwinding, as it flies, a coil of cord in the boat'], [WHALE + '61:14', 'it blisteringly passed through and through both of Stubb’s hands']],
];
const NOTES = [[WHALE + '35:13', 'move your foot or hand an inch; slip your hold at all; and your identity comes back in horror.', 'The keeper falls asleep the same way, on his feet, with the glass in his hand.'],
  [WALDEN + '7:2', 'I had three chairs in my house; one for solitude, two for friendship, three for society.', 'The keeper has one chair. Count the chairs in every room of the book.']];

/** The words of a book at a place, as [start, end, words]: refused when they are not there. */
function said(dir, ref, words) {
  const id = ref.split(':')[0], texts = path.join(dir, 'books', 'w-' + id.slice(2).replace(/-\d+$/, ''), 'text');
  const text = fs.readdirSync(texts).map((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8'))).find((t) => t.id === id).blocks.find((b) => b.id === ref).text;
  const even = (s) => s.replace(/[’‘]/g, "'").replace(/\s/g, ' '), start = even(text).indexOf(even(words));
  if (start < 0) throw new Error(`${ref} does not say: ${words}`);
  return { ref, start, end: start + words.length, quote: text.slice(start, start + words.length) };
}
async function archive(dir) {
  for (const b of await listStarters(dir)) await addStarter(dir, b.name);
  const put = (f, x) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x, null, 2)); }, day = new Date().toISOString().slice(0, 10);
  put('manuscripts/ms-the-salt-year/manuscript.json', { id: 'ms-the-salt-year', title: 'The Salt Year', kind: 'novel', byline: '', parts: [], chapters: ['The crossing', 'Oil and wick', 'Two books'].map((title, i) => ({ n: i + 1, title, file: `0${i + 1}.md` })) });
  put('manuscripts/ms-the-salt-year/01.md', 'They put him off at the landing with a trunk, a barrel of flour and the dog, and the boat was round the point before he had thought of anything to call after it.');
  put('manuscripts/ms-the-salt-year/02.md', 'There are eleven things that can go wrong with a lamp. He had been told nine of them.');
  put('manuscripts/ms-the-salt-year/03.md', DRAFT);
  put('memory/yours/2026-12-20-the-pier.md', '---\nid: h-2026-12-20\ndate: 2026-12-20\ntitle: The pier\n---\nWalked out as far as the last lamp. The water was the colour of slate and quite still.\n\nWhy does everyone who writes about the sea end by writing about a book?\n');
  FOUND.forEach(([title, thesis, a, b], i) => put(`discoveries/d-00${i + 1}.json`, { id: `d-00${i + 1}`, date: day, agent: 'claude', kind: 'resonance', explanation: '', strength: 0.9, status: 'new', motifs: [], answers: [], title, thesis, nodes: [said(dir, ...a), said(dir, ...b)].map((n) => ({ ...n, role: '' })) }));
  NOTES.forEach(([ref, words, note], i) => { const { start, end, quote } = said(dir, ref, words), textId = ref.split(':')[0], workId = 'w-' + textId.slice(2).replace(/-\d+$/, ''); put(`notes/${workId}.jsonl`, JSON.stringify({ id: `a-${i + 1}`, uids: [`u-guide-${i + 1}`], workId, textId, target: ref, kind: 'note', start, end, quote, note, created: day, date: day }) + '\n'); });
  put('state.json', { 'last.reader': WHALE + '35', 'place.w-moby-dick': { textId: WHALE + '35', block: WHALE + '35:4', at: 0, book: 0.27 }, 'last.studio': 'ms-the-salt-year/03', 'place.ms-the-salt-year': { n: 3, kind: 'chapter', at: DRAFT.length + 40 }, libSel: 'w-moby-dick' });
}

const PICTURES = {
  shelf: { at: '#library', ready: '#book-w-moby-dick, .spine, canvas', still: 1500 },
  margin: { at: `#reader/${WHALE}35?at=${WHALE}35:13`, ready: '.reader mark.hl', still: 1200, clip: [340, -230, 940, 330], from: '.reader mark.hl' },
  desk: { at: '#studio/ms-the-salt-year/03', ready: '.cm-content', keys: ['Alt+C'], up: 110, still: 1200 },
  discovery: { at: '#discovery/d-001', ready: '.join, .leaf', still: 3500, clip: [0, 92, 1280, 708] },
  graph: { at: '#graph', ready: 'iframe, canvas', still: 9000, clip: [0, 92, 1280, 708] },
  morning: { at: '#morning', ready: '.morning.is-set', still: 800, clip: [0, 92, 1280, 708] },
  rooms: { at: '#library', ready: 'main', still: 2500, themes: ['lucubration:night', 'zwischenraum:day', 'legenda:day', 'proof:night', 'habitus:day', 'selvedge:day'] },
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-guide-pictures-')), want = process.argv.slice(2);
await archive(dir);
const server = await startServer({ archiveDir: dir, port: 0 }), browser = await chromium.launch({ channel: 'msedge', args: ['--ignore-gpu-blocklist', '--use-angle=default'] });
try {
  fs.mkdirSync(OUT, { recursive: true });
  const shoot = async ({ at, ready, still, clip, from, up, keys = [] }, theme = 'mordant:day') => {
    const [id, light] = theme.split(':'), context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
    await context.addInitScript((token) => { try { localStorage.setItem('alexandria.token', token); } catch { /* a frame without storage */ } }, server.token);
    const page = await context.newPage();
    await page.route('**/api/state', (r) => (r.request().method() === 'PUT' ? r.fulfill({ json: {} }) : r.continue())); // no picture changes the next one
    await page.goto(`http://127.0.0.1:${server.port}/ui/index.html?theme=${id}&light=${light}&nohint${at}`);
    await page.waitForSelector(ready); await page.evaluate(() => document.fonts.ready);
    for (const k of keys) { await page.click('.cm-content .cm-line:last-child'); await page.keyboard.press(k); }
    if (up) { await page.waitForTimeout(400); await page.mouse.move(760, 400); await page.mouse.wheel(0, -up); } // the name of the chapter stands clear of the bar
    await page.mouse.move(4, 400); await page.waitForTimeout(still); // a drawing comes to rest
    const y = from ? Math.round(await page.$eval(from, (el) => { el.scrollIntoView({ block: 'center' }); return el.getBoundingClientRect().top; })) : 0; if (from) await page.waitForTimeout(600);
    const png = await page.screenshot(clip ? { clip: { x: clip[0], y: clip[1] + y, width: clip[2], height: clip[3] } } : {}); await context.close();
    return loadImage(png);
  };
  for (const [name, p] of Object.entries(PICTURES)) {
    if (want.length && !want.includes(name)) continue;
    const shots = await Promise.all((p.themes || [undefined]).map((t) => shoot(p, t)));
    const cols = p.themes ? 2 : 1, gap = p.themes ? 14 : 0, w = Math.round((1440 - gap * (cols - 1)) / cols), h = Math.round((w * shots[0].height) / shots[0].width), rows = shots.length / cols;
    const canvas = createCanvas(1440, h * rows + gap * (rows - 1)), ink = canvas.getContext('2d'); ink.imageSmoothingQuality = 'high';
    shots.forEach((s, i) => ink.drawImage(s, (i % cols) * (w + gap), Math.floor(i / cols) * (h + gap), w, h));
    ink.strokeStyle = 'rgba(60, 44, 24, .42)'; ink.lineWidth = 2; shots.forEach((s, i) => ink.strokeRect((i % cols) * (w + gap) + 1, Math.floor(i / cols) * (h + gap) + 1, w - 2, h - 2)); // a plate has an edge, on paper of its own colour too
    const file = path.join(OUT, name + '.webp'); fs.writeFileSync(file, await canvas.encode('webp', 82));
    console.log(`${name}.webp ${canvas.width}×${canvas.height}, ${Math.round(fs.statSync(file).size / 1024)} KB`);
  }
} finally { await browser.close(); await server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
