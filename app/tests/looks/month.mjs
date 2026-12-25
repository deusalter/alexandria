// The morning page on any day of any month, with what you like at its head. For look-on-github.mjs, from app/:
//   'morning?2026-12-01,2026-12-31&writing:l,reading:r' all full do=tests/looks/month.mjs
// Days, then what leads (writing, reading, found, marked, question; or own: as the app makes the page) and the side of the
// words. Over an empty archive there are three notes, for somebody who has no book yet.
import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  if (fs.existsSync(path.join(dir, 'works')) && fs.readdirSync(path.join(dir, 'works')).length) return;
  fs.mkdirSync(path.join(dir, 'memory/notes'), { recursive: true });
  for (const [name, words] of Object.entries({ 'The second book': 'He kept two books, and only one of them was for the Board. In the *other* he wrote what the sea had said.', Lamp: 'A lamp that is never seen to go out is a lamp nobody has to think about, and he wanted to be thought about.', Ann: 'She reads the weather in the bread. If the crust splits, there is wind before noon, and nobody lands.' })) fs.writeFileSync(path.join(dir, 'memory/notes', name + '.md'), words + '\n');
}
const lay = async ([lead, side, day]) => {
  const { store } = await import('/ui/js/store.js'), { A } = await import('/ui/js/archive.js'), { go } = await import('/ui/js/router.js'), ms = A.manuscripts.find((m) => m.id === 'ms-the-pond-in-winter'), w = A.works.find((x) => x.id.includes('moby-dick'));
  if (ms && w && lead !== 'own') {
    store.set('last.studio', ms.id + '/2'); const c = ms.chapters.find((x) => x.n === 2), body = String(c.rawText ?? c.text.join('\n\n')), end = body.indexOf('. ', 700); store.set('place.' + ms.id, { n: 2, kind: 'chapter', at: end - 38 + 5 + c.title.length });
    const id = w.toc.filter((t) => t.chars > 2000)[1].textId, t = await A.loadText(id), b = t.blocks.filter((x) => x.text?.length > 300)[2]; store.set('last.reader', id); store.set('place.' + w.id, { textId: id, block: b.id, at: b.text.indexOf('. ', 80) + 2 }); store.set('lastPlace', '#studio/' + ms.id + '/02');
    const all = ['writing', 'reading', 'found', 'marked', 'question'].filter((k) => k !== lead), turn = { writing: ['reading', 'question', 'found'], reading: ['writing', 'found', 'question'], found: ['reading', 'writing', 'question'], question: ['reading', 'found', 'writing'], marked: ['reading', 'question'] }[lead] || [];
    const an = A.annotations.find((a) => a.note && a.workId.includes('moby') && a.quote?.length > 40); store.set('morning', { past: [], page: { day, lead, side, ...(lead === 'marked' && an ? { marked: [{ id: an.id, work: an.workId, seen: true }] } : {}), order: [...turn, ...all.filter((k) => !turn.includes(k))] } });
  }
  store.set('month.wrote', null); go('#settings'); await new Promise((r) => setTimeout(r, 120)); go('#morning');
};
export default async ({ page, shot, place, theme, light, base }) => {
  const [days = '', leads = ''] = place.split('?')[1]?.split('&') || [];
  for (const date of (days || '2026-12-14').split(',')) for (const l of (leads || 'writing:l').split(',')) {
    const [lead, side = 'l'] = l.split(':'); await page.clock.setFixedTime(new Date(date + 'T09:12:00'));
    await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#${lead === 'own' ? 'library' : 'morning'}`); await page.waitForSelector(lead === 'own' ? '.page' : '.page.morning.is-set'); await page.evaluate(lay, [lead, side, date]); await page.waitForSelector('.page.morning.is-set');
    await page.waitForFunction(() => { const m = document.querySelector('.mn-month'); return !m || !m.checkVisibility() || (m.classList.contains('is-drawn') && [...m.querySelectorAll('.no-colour')].every((x) => x.classList.contains('is-dry'))); }, null, { timeout: 90000 });
    await shot(`${date.slice(5)} ${lead} ${side}`);
  }
};
