// The questions of a piece against its books. Each question is a thread hanging from the middle of its scale; a passage is a
// slip upon it, to the left when it speaks for, to the right when it speaks against. Where nothing was found the thread is bare.
// The slip you are at is whole, and what can be done with it stands on it. A real table underneath: arrows go from cell to cell.
import { afterYou } from '../js/bus.js';
import { altKey, keyed } from '../js/commands.js';
import { h, shape } from '../js/dom.js';
import { inSight, putBack } from '../js/in-sight.js';
import { textOf } from '../reader/set.js';
import { drawAxis } from './axis.js';
import { match, rowsFrom } from './find-source.js';
import { small } from './scale.js';

const SIDE = { supports: 'for', contradicts: 'against' }, SPOKEN = { for: 'For', against: 'Against' };
export const sideOf = (e) => SIDE[e.relation] || 'on';
/** Where a passage stands in its book: its paragraph, and in it the very words. */
export const inBook = (l) => '#reader/' + l.textId + (l.blockId ? '?at=' + encodeURIComponent(l.blockId) + (l.start != null && l.end != null ? `&start=${l.start}&end=${l.end}` + (l.endBlockId ? '&to=' + encodeURIComponent(l.endBlockId) : '') + (l.quote ? '&words=' + encodeURIComponent(l.quote) : '') : '') : '');
const waits = (e) => e.status === 'proposed', many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The sentence of a passage that a word was found in. */
export function sentenceAt(text, at) {
  for (const s of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) if (at < s.index + s.segment.length) { const lead = /^\s*/.exec(s.segment)[0].length; return { start: s.index + lead, end: s.index + s.segment.trimEnd().length }; }
  return { start: 0, end: text.trimEnd().length };
}
/** A passage in which you marked a sentence begins with that one, where only its beginning is shown. */
export function begun(text, marked = []) {
  const at = marked.map((q) => (q.length < text.length ? text.indexOf(q) : -1)).filter((i) => i > 0), from = at.length && !marked.some((q) => q.length < text.length && text.startsWith(q)) ? sentenceAt(text, Math.min(...at)).start : 0; return text.slice(0, from).trim() ? '…\u00a0' + text.slice(from) : text;
}
/** Words cut where a word ends, to fit the lines their box has. Everything is measured first, then written. */
export function cut(els) {
  for (const el of els) { el.whole ??= el.textContent; el.textContent = el.whole.length > 260 ? el.whole.slice(0, 260).replace(/\s+\S*$/, '') + '…' : el.whole; }
  const boxOf = (el) => el.closest('.rt-box') || el; // the name of who found it stands in the last line, and the words go round it
  const over = els.filter((el) => boxOf(el).scrollHeight > boxOf(el).clientHeight + 2).map((el) => {
    const node = el.firstChild, text = node.data, box = boxOf(el).getBoundingClientRect(), by = [...boxOf(el).querySelectorAll('b, i')].map((x) => x.getBoundingClientRect()), em = parseFloat(getComputedStyle(el).fontSize), ends = [...text.matchAll(/\S+/g)].map((m) => m.index + m[0].length), r = document.createRange(); r.setStart(node, 0);
    const fits = (end) => { r.setEnd(node, end); const last = [...r.getClientRects()].at(-1); return last && last.bottom <= box.bottom + 2 && (last.bottom < box.bottom - em * .6 || last.right + em * 1.4 <= Math.min(box.right, ...by.filter((x) => x.top < last.bottom - 3).map((x) => x.left))); };
    let a = 0, b = ends.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (fits(ends[m])) a = m; else b = m - 1; } return [el, text.slice(0, ends[a]).replace(/[\s,;:.–—-]+$/, '') + '…'];
  }); for (const [el, text] of over) el.textContent = text;
  // With its three points a last word may no longer have room beside a name: then it goes too.
  for (let n = 0, long = over.map(([el]) => el); n < 3 && (long = long.filter((el) => boxOf(el).scrollHeight > boxOf(el).clientHeight + 2 && /\s\S+$/.test(el.textContent))).length; n++) for (const el of long) el.textContent = el.textContent.replace(/[\s,;:.–—-]+\S+$/, '') + '…';
}

// o: { host, api, url, title, works, at: { r, q }, called(workId) -> short name, marked(entry) -> what you marked in its chapter, chapter(textId) -> its words, agentName, go(hash), keep(at), say(text, undo), list(questionId), gone() when its questions are not there any more, ways: [[word, fn]], hear, store, agents, slot, coming }
export async function makeTable(o) {
  const { makeAsking } = await import('./table-ask.js');
  let data = null, at = { ...o.at }, dead = false, table = null, gone = null, line = Promise.resolve(), known = null; const root = h('div', { class: 'page tabled scroller even' }); o.host.append(root);
  const load = async () => { data = await o.api('GET', o.url + '/table'); }, cellOf = (r, q) => data.cells[`${r}::${q}`] || { entries: [], notFound: null }, rowOf = (k) => data.rows.find((r) => r.rowKey === k);
  const name = (r) => { const s = r.workId && o.called(r.workId); return s && !(r.author && s.includes(r.author)) ? s : r.title.split(/[:;]/)[0]; }, short = (agent) => o.agentName(agent).split(' ')[0], link = inBook;

  // ---- drawing ----
  const signed = (e) => (e.proposedBy ? { 'data-agent': e.proposedBy } : {});
  function slip(e, more) { const s = sideOf(e); return h('div', { class: 'rt-slip ' + s + (waits(e) ? ' waits' : ''), ...(waits(e) ? signed(e) : {}) }, SPOKEN[s] ? h('span', { class: 'sr' }, SPOKEN[s] + ': ') : null, h('div', { class: 'rt-box' }, more ? h('i', null, '+' + more) : null, waits(e) ? h('b', null, short(e.proposedBy)) : null, h('span', { class: 'rt-words' }, begun(e.quote || e.title, o.marked?.(e))))); }
  function drawn(c) { const first = c.entries.find((e) => !waits(e)) || c.entries[0]; if (first) return slip(first, c.entries.length - 1); return c.notFound ? h('span', { class: 'rt-none', 'data-agent': c.notFound.agent }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'sr' }, 'Nothing found, '), h('span', null, short(c.notFound.agent))) : null; }
  function draw() {
    const { rows, columns } = data, held = root.contains(document.activeElement) && document.activeElement !== root, where = ['tbody tr', (r) => r.firstChild.dataset.r], top = inSight(root, ...where), left = root.scrollLeft, tally = (q) => { const all = rows.flatMap((r) => cellOf(r.rowKey, q.questionId).entries).filter((e) => !waits(e)), n = (s) => all.filter((e) => sideOf(e) === s).length; return [n('for'), n('against')]; };
    if (!columns.some((q) => q.questionId === at.q) && at.q !== '') at.q = columns[0]?.questionId ?? ''; if (!rowOf(at.r) && at.r !== '') at.r = rows[0]?.rowKey ?? '';
    const stop = (r, q) => ({ 'data-r': r, 'data-q': q, tabindex: r === at.r && q === at.q ? '0' : '-1' });
    // One question or two have the page to themselves: large, and what speaks for it faces what speaks against it across the thread.
    const large = columns.length < 3, roomy = !large && rows.length < 9;
    table = h('table', { class: 'rt' + (large ? ' large' : roomy ? ' roomy' : ''), role: 'grid', 'aria-label': 'Reading table', style: { '--n': columns.length } },
      h('thead', null, h('tr', null, h('td', { class: 'rt-corner' }, h('h1', null, o.title), h('div', { class: 'rt-ways' }, [...(rows.some((r) => r.readable) ? [['Ask', () => (asking.on ? asking.stop() : asking.start())]] : []), ...o.ways].map(([word, fn]) => h('button', { type: 'button', class: 'word', onclick: fn }, word)))), columns.map((q) => { const [a, b] = tally(q); return h('th', { scope: 'col', ...stop('', q.questionId) }, h('span', { class: 'rt-q' }, q.title), h('span', { class: 'rt-scale', role: 'img', 'aria-label': `${a} for, ${b} against` }, small(a, b, o)), h('span', { class: 'rt-ends', 'aria-hidden': 'true' }, h('span', null, 'For'), h('span', null, 'Against'))); }))),
      h('tbody', null, rows.map((r) => { const free = r.pinned && !columns.some((q) => cellOf(r.rowKey, q.questionId).entries.length); return h('tr', null, h('th', { scope: 'row', ...stop(r.rowKey, ''), class: r.readable ? 'reads' : null }, h('span', { class: 'rt-book', title: r.title }, name(r)), h('span', { class: 'rt-by' }, h('span', null, r.author), free ? h('button', { type: 'button', class: 'rt-off', tabindex: '-1', onclick: () => off(r) }, 'Remove') : null)), columns.map((q) => h('td', stop(r.rowKey, q.questionId), drawn(cellOf(r.rowKey, q.questionId))))); })),
      h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, adding()), columns.map(() => h('td')))));
    lines = columns.map(() => shape('svg', { class: 'rt-axis', 'aria-hidden': 'true' })); root.replaceChildren(table, ...lines); threads(); cut([...table.querySelectorAll('.rt-words, .rt-book')]); putBack(root, top, ...where); root.scrollLeft = left; shade(); mark(); asking.paint(); if (held) focus();
  }
  // The thread of each question, in the theme's own yarn, knotted where a passage is tied to it.
  let lines = [], drawing = 0; const threads = () => { if (lines.length && !drawing) drawing = requestAnimationFrame(async () => { drawing = 0; for (const x of table.querySelectorAll('.ask-small')) x._draw(); const late = o.coming?.('strand'), slot = late ? await late.then(() => o.slot, () => null) : o.slot; if (!dead) thread(slot || ((_n, g, c, plain) => plain(g, c))); }); };
  function thread(slot) {
    const top = root.getBoundingClientRect(), y = (v) => v - top.top + root.scrollTop; const all = lines.map((el, i) => {   // measured first, all of them, and then drawn
      const u = el.getBoundingClientRect().width / 24, head = table.tHead.rows[0].cells[i + 1], beam = head?.querySelector('.ask-small')?.getBoundingClientRect(), b = head?.getBoundingClientRect(), end = table.tBodies[0].getBoundingClientRect().bottom, stuck = b ? b.top - table.tHead.getBoundingClientRect().top : 0; /* the questions stay in sight while the rest goes by; their threads do not */ if (!u || !beam) return null;
      const parts = [{ from: y(beam.top - stuck) + beam.width / 150 * 22, hits: [] }]; // from the middle of the beam; facing sides leave the thread in sight, and what crosses it hangs in it
      const mid = b.left + b.width / 2; for (const r of table.tBodies[0].rows) { const x = r.cells[i + 1].querySelector(':scope > .rt-slip'); if (!x) continue; const s = x.getBoundingClientRect(); if (s.right < mid || s.left > mid) { parts.at(-1).hits.push(y(s.top + s.height / 2)); continue; } parts.at(-1).to = y(s.top) - (table.matches('.large') ? 2 * u : 0); parts.push({ from: y(s.bottom) + (table.matches('.large') ? 2 * u : 0), hits: [] }); } parts.at(-1).to = y(end) + 14 * u;
      return () => { el.style.left = b.left + b.width / 2 - top.left + root.scrollLeft + 'px'; drawAxis(el, { x: 0, parts, unit: u, slot, seed: 7 + i, thick: 3.8 }); };
    }); for (const drawIt of all) drawIt?.();
  }
  const spot = (r = at.r, q = at.q) => table?.querySelector(`[data-r="${CSS.escape(r)}"][data-q="${CSS.escape(q)}"]`);
  function mark() { for (const el of table.querySelectorAll('.here')) el.classList.remove('here'); if (at.q) spot('', at.q)?.classList.add('here'); if (at.r) spot(at.r, '')?.classList.add('here'); }
  const focus = () => { const el = spot(); el?.focus({ preventScroll: true }); return el; };
  const shade = () => { root.classList.toggle('down', root.scrollTop > 0); root.classList.toggle('across', root.scrollLeft > 0); }; root.addEventListener('scroll', shade, { passive: true });
  let size = 0, soon = 0; const watch = new ResizeObserver(() => { const w = root.clientWidth; if (w === size) return; const first = !size; size = w; if (first || !table) return; cancelAnimationFrame(soon); soon = requestAnimationFrame(recut); }); watch.observe(root);
  const recut = () => { if (!dead && table) threads(); if (!dead && table) cut([...table.querySelectorAll('.rt-words, .rt-book')]); }; document.fonts.addEventListener('loadingdone', recut);

  // ---- the slip you are at ----
  const asking = makeAsking({ url: o.url, api: o.api, hear: o.hear, store: o.store, agents: o.agents, agentName: o.agentName, say: o.say, table: () => table, rows: () => data.rows, columns: () => data.columns, filled: (r, q) => cellOf(r, q).entries.length || cellOf(r, q).notFound, changed: () => { line = line.then(load).then(() => { if (!dead && !root.querySelector('.rt-finder input:focus, .rt-add:focus')) draw(); }, () => {}); }, closed: () => { if (!dead) focus(); } });
  // Something else changed it: drawn anew when nothing here is in your hands, not a slip you act on, words you look for, or cells you choose.
  let down = false, waiting = false, stale = false; root.addEventListener('pointerdown', () => { down = true; addEventListener('pointerup', () => setTimeout(() => { down = false; }), { once: true }); }, true);
  const held = () => down || asking.on || root.contains(document.activeElement?.closest('.rt-whole, .rt-adding')) || [...root.querySelectorAll('.rt-find')].some((x) => x.value);
  function follow() {
    known = null; // the books and sources you can add
    line = line.then(async () => {
      if (dead) return; if (!held()) { const was = JSON.stringify(data); try { await load(); } catch (e) { if (e.status === 404 && !dead) o.gone(); throw e; } stale ||= JSON.stringify(data) !== was; if (dead || !stale) return; if (!held()) { stale = false; return draw(); } }
      if (!waiting) { waiting = true; afterYou(700, () => { waiting = false; follow(); }); }
    }).catch(() => {});
  }
  const act = (word, fn, more) => h('button', { type: 'button', class: 'word', ...more, onclick: fn }, word);
  function one(e, i, all) {
    const s = sideOf(e), mine = !waits(e), said = e.title && e.title !== e.quote ? e.title : '';
    return h('div', { class: 'rt-one' + (mine ? '' : ' waits'), ...signed(e) }, e.quote ? h('blockquote', null, e.quote) : null, said ? h('p', { class: 'rt-said' }, said) : null,
      h('div', { class: 'rt-from' }, h('span', null, e.shortCitation || ''), e.proposedBy ? h('b', null, o.agentName(e.proposedBy)) : null),
      h('div', { class: 'rt-acts' }, mine ? h('span', { class: 'rt-side' }, ['supports', 'contradicts'].map((rel) => act(SPOKEN[SIDE[rel]], () => turn(e, e.relation === rel ? 'answers' : rel), { 'aria-pressed': String(e.relation === rel) }))) : SPOKEN[s] ? h('span', null, SPOKEN[s]) : null, h('span', { class: 'rt-gap' }), i === all.length - 1 ? act('Add', (v) => { const w = v.target.closest('.rt-whole'), f = finder(rowOf(at.r), at.q); v.target.remove(); w.append(f); fit(w); f.querySelector('input').focus(); }) : null, e.textId ? act('Open', () => open(e)) : null, mine ? act('Remove', () => remove(e)) : [act('Take', () => take(e), keyed('Alt T')), act('Leave', () => remove(e), keyed('Alt L'))]));
  }
  function unfold(td) {
    table.querySelector('.rt-whole')?.remove(); if (asking.on) return; const r = rowOf(td.dataset.r), q = td.dataset.q; if (!r || !q) return; const c = cellOf(r.rowKey, q), n = data.columns.findIndex((x) => x.questionId === q), all = c.entries, side = all.length ? sideOf(all.find((e) => !waits(e)) || all[0]) : 'on';
    const el = h('div', { class: `rt-whole ${side}${n > 0 && n >= data.columns.length - 2 ? ' back' : ''}` }, all.map(one), !all.length && c.notFound ? h('div', { class: 'rt-one waits', 'data-agent': c.notFound.agent }, h('p', { class: 'rt-said' }, c.notFound.reason), h('div', { class: 'rt-from' }, h('b', null, o.agentName(c.notFound.agent)))) : null, all.length ? null : finder(r, q)); td.append(el); fit(el);
  }
  // As far up as it needs to stand in the window.
  function fit(el) {
    const top = root.getBoundingClientRect().top + root.clientTop, room = { top, bottom: top + root.clientHeight }, /* without the scrollbar under it */ most = root.clientHeight - table.tHead.offsetHeight - 12; el.style.top = el.style.maxHeight = el.style.overflowY = ''; if (el.offsetHeight > most) { el.style.maxHeight = most + 'px'; el.style.overflowY = 'auto'; } const box = el.getBoundingClientRect(); if (box.bottom > room.bottom - 8) el.style.top = Math.max(room.top + table.tHead.offsetHeight + 4 - box.top, room.bottom - 8 - box.bottom) + el.offsetTop + 'px';
  }
  const open = (e) => { if (e?.textId) { o.keep(at); o.go(link(e)); } };

  // ---- what you find yourself: a sentence of the book, or, when the book is not here, its words as you write them ----
  function finder(r, q) {
    const list = h('div', { class: 'rt-found', role: 'listbox', 'aria-label': 'Passages' }), field = h('input', { type: 'text', class: 'rt-find', 'aria-label': r.readable ? 'Find a passage' : 'Its words', placeholder: r.readable ? 'Find a passage' : 'Its words', autocomplete: 'off', spellcheck: 'false' }), page = r.readable ? null : h('input', { type: 'text', class: 'rt-find rt-page', 'aria-label': 'Page', placeholder: 'Page', autocomplete: 'off' }); let timer = 0, turnNo = 0;
    const put = (what) => run(async () => { const made = await o.api('POST', o.url + '/table/cells', { rowKey: r.rowKey, questionId: q, relation: 'answers', ...what }); return ['', () => o.api('DELETE', o.url + '/notes/' + made.note.id)]; });
    async function look() {
      const mine = ++turnNo, words = field.value.trim(); if (words.length < 2) return list.replaceChildren(); let found = [];
      try { const { hits } = await o.api('GET', `/api/search?kind=passage&limit=8&workId=${encodeURIComponent(r.workId)}&q=${encodeURIComponent(words)}`); found = await Promise.all(hits.filter((x) => x.blockId).map(async (x) => { const id = x.blockId || x.block, textId = String(id).split(':')[0], b = (await o.chapter(textId)).blocks.find((y) => y.id === id), text = b ? textOf(b) : ''; return text ? { textId, blockId: id, ...sentenceAt(text, x.start || 0), text } : null; })); } catch (e) { if (mine === turnNo && !dead) o.say('The book could not be searched. ' + e.message); return; }
      if (dead || mine !== turnNo) return; const seen = new Set(); found = found.filter((x) => x && !seen.has(x.blockId + x.start) && seen.add(x.blockId + x.start)).slice(0, 5);
      list.replaceChildren(...(found.length ? found.map((x) => h('button', { type: 'button', role: 'option', 'aria-selected': 'false', onclick: () => put({ textId: x.textId, blockId: x.blockId, start: x.start, end: x.end, quote: x.text.slice(x.start, x.end) }) }, x.text.slice(x.start, x.end))) : [h('p', null, 'Nothing')])); fit(el.parentNode);
    }
    if (r.readable) field.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 160); });
    const write = () => { if (field.value.trim()) put({ quote: field.value.trim(), page: page.value.trim() }); else field.focus(); };
    const el = h('div', { class: 'rt-finder' }, h('div', { class: 'rt-line' }, field, page, r.readable ? null : act('Add', write)), r.readable ? list : null);
    el.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return; const all = [...list.querySelectorAll('button')], i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const to = i + (e.key === 'ArrowDown' ? 1 : -1); (to < 0 ? field : all[to])?.focus(); }
      else if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); e.stopPropagation(); if (r.readable) all[0]?.focus(); else write(); }
    }); return el;
  }

  // ---- one more book ----
  function adding() {
    const field = h('input', { type: 'text', class: 'rt-find rt-add', 'aria-label': 'A book', placeholder: 'A book', autocomplete: 'off', spellcheck: 'false' }), list = h('div', { class: 'rt-found rt-books', role: 'listbox', 'aria-label': 'Books', hidden: true }); let n = 0;
    const put = (x) => { const id = x.id ? { sourceId: x.id } : { workId: x.workId }; run(async () => { const { row } = await o.api('POST', o.url + '/table/sources', id); at = { r: row.rowKey, q: '' }; return ['', () => o.api('DELETE', o.url + '/table/sources/' + encodeURIComponent(row.rowKey))]; }).then(() => { spot()?.scrollIntoView({ block: 'nearest' }); table.querySelector('.rt-add').focus(); }); };
    const look = async () => {
      const mine = ++n, q = field.value.trim(); if (!q) { list.hidden = true; list.replaceChildren(); return; } known ||= o.api('GET', '/api/sources').then((all) => rowsFrom(all, o.works)).catch((e) => { known = null; throw e; });
      try { const all = await known; if (dead || mine !== n) return; const have = new Set(data.rows.flatMap((r) => [r.sourceId, r.workId].filter(Boolean))), found = match(all.filter((x) => !have.has(x.id) && !have.has(x.workId)), q).slice(0, 6); list.replaceChildren(...found.map((x) => h('button', { type: 'button', role: 'option', 'aria-selected': 'false', onclick: () => put(x) }, h('span', null, x.title), h('small', null, x.author)))); list.hidden = !found.length; } catch (e) { o.say('The books could not be read. ' + e.message); }
    };
    field.addEventListener('input', look); const el = h('div', { class: 'rt-adding' }, field, list);
    el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const all = [...list.querySelectorAll('button')], i = all.indexOf(document.activeElement), stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === 'ArrowUp') { stop(); if (all.length && i !== 0) (all[i < 0 ? all.length - 1 : i - 1]).focus(); else if (data.rows.length) go(data.rows.length, at.q ? data.columns.findIndex((q) => q.questionId === at.q) + 1 : 0); }
      else if (e.key === 'ArrowDown') { stop(); (all[i + 1] || field).focus(); } else if (e.key === 'Enter' && e.target === field) { stop(); if (all.length) all.at(0).click(); } else if (e.key === 'Escape' && (field.value || i >= 0)) { stop(); field.value = ''; look(); field.focus(); }
    }); return el;
  }

  // ---- what you do is kept at once, and can be undone ----
  // what() does it and returns [what is said of it, how it is undone].
  function run(what) {
    const next = line.then(async () => { try { const [said, back] = await what(); gone = back; if (said && !dead) o.say(said, undo); } catch (e) { if (!dead) o.say('It could not be kept. ' + e.message); } try { await load(); } catch { return; } if (!dead) draw(); }); line = next; return next;
  }
  function undo() { const back = gone; if (!back) return false; gone = null; run(async () => { try { await back(); } catch (e) { gone = back; throw e; } return ['', gone]; }); return true; }
  const note = async (e) => (await o.api('GET', o.url + '/notes/' + e.noteId)).note, patch = (id, what) => o.api('PATCH', o.url + '/notes/' + id, what);
  const take = (e) => run(async () => { await o.api('POST', `${o.url}/table/cells/${e.noteId}/keep`); return ['Taken.', () => patch(e.noteId, { status: 'proposed' })]; });
  const remove = (e) => run(async () => { const { id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds } = await note(e); await o.api('DELETE', o.url + '/notes/' + id); return [waits(e) ? 'Left.' : 'Taken away.', () => o.api('POST', o.url + '/notes', { id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds })]; });
  const turn = (e, relation) => run(async () => { const { links } = await note(e), i = links.findIndex((l) => l.sourceId || l.workId || l.textId); await patch(e.noteId, { links: links.map((l, k) => (k === i ? { ...l, relation } : l)) }); return ['', () => patch(e.noteId, { links })]; });
  const off = (r) => run(async () => { await o.api('DELETE', o.url + '/table/sources/' + encodeURIComponent(r.rowKey)); return ['Taken away.', () => o.api('POST', o.url + '/table/sources', r.sourceId ? { sourceId: r.sourceId } : { workId: r.workId })]; });

  // ---- moving ----
  function go(y, x) { const row = table.rows[Math.max(0, Math.min(y, data.rows.length))], el = row?.cells[Math.max(y <= 0 ? 1 : 0, Math.min(x, data.columns.length))]; if (!el?.dataset.r && !el?.dataset.q) return; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  function next(by) { const all = data.rows.flatMap((r, y) => data.columns.flatMap((q, x) => (cellOf(r.rowKey, q.questionId).entries.some(waits) ? [[y + 1, x + 1]] : []))); if (!all.length) return; const el = spot(), here = [el?.parentNode.rowIndex ?? 0, el?.cellIndex ?? 0], far = ([y, x]) => (y - here[0]) * 1000 + x - here[1]; go(...(by > 0 ? all.find((p) => far(p) > 0) || all[0] : all.findLast((p) => far(p) < 0) || all.at(-1))); }
  root.addEventListener('focusin', (e) => { const el = e.target.closest('[data-r]'); if (!el || el.dataset.r === undefined) return; const same = el.dataset.r === at.r && el.dataset.q === at.q; if (!same) { spot()?.setAttribute('tabindex', '-1'); at = { r: el.dataset.r, q: el.dataset.q }; el.setAttribute('tabindex', '0'); o.keep(at); mark(); } if (!el.querySelector('.rt-whole')) { if (el.matches('td')) unfold(el); else table.querySelector('.rt-whole')?.remove(); } });
  root.addEventListener('focusout', (e) => { if (!e.relatedTarget || !root.contains(e.relatedTarget) || e.relatedTarget.closest('.rt-ways, tfoot')) setTimeout(() => { if (!dead && document.hasFocus() && !root.querySelector('[data-r]:focus-within')) table.querySelector('.rt-whole')?.remove(); }); });
  root.addEventListener('click', (e) => { if (asking.on) { const x = e.target.closest('[data-r]'); if (x && !e.target.closest('button')) asking.press(x.dataset.r, x.dataset.q); return; } const th = e.target.closest('th[data-r]'); if (!th || e.target.closest('button')) return; if (th.dataset.q) o.list(th.dataset.q); else into(rowOf(th.dataset.r)); });
  const into = (r) => { if (r?.readable) { o.keep(at); o.go('#reader/' + r.workId); } };
  root.addEventListener('keydown', (e) => {
    const el = e.target.closest('[data-r]'), own = e.target === el, c = el && at.r && at.q ? cellOf(at.r, at.q) : null, waiting = c?.entries.find(waits), done = () => { e.preventDefault(); e.stopPropagation(); };
    const k = altKey(e); if (k || (e.altKey && !e.ctrlKey && !e.metaKey)) { if (k === 'n') { done(); next(e.shiftKey ? -1 : 1); } else if (waiting && (k === 't' || k === 'l')) { done(); (k === 't' ? take : remove)(waiting); } return; }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.matches('input')) { done(); undo(); return; }
    if (e.key === 'Escape' && asking.stop()) return done(); if (!own) { if (e.key === 'Escape' && el) { done(); el.focus({ preventScroll: true }); } return; }
    const y = el.parentNode.rowIndex, x = el.cellIndex, step = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[e.key];
    if (step && !e.ctrlKey && !e.metaKey) { done(); if (step[0] > 0 && y === data.rows.length) table.querySelector('.rt-add').focus(); else go(y + step[0], x + step[1]); }
    else if (e.key === 'Home' || e.key === 'End') { done(); const end = e.key === 'End'; go((e.ctrlKey || e.metaKey) ? (end ? data.rows.length : 1) : y, end ? data.columns.length : 1); }
    else if (asking.on && (e.key === 'Enter' || e.key === ' ')) { done(); asking.press(at.r, at.q); }
    else if (e.key === 'a' && !e.ctrlKey && !e.metaKey && !asking.busy) { done(); asking.start(at.r, at.q); }
    else if (e.key === 'Enter') { done(); if (!el.matches('td')) { if (at.q) o.list(at.q); else into(rowOf(at.r)); } else if (c.entries.length) open(c.entries.find((v) => v.textId)); else el.querySelector('.rt-find')?.focus(); }
    else if (e.key === 'Delete') { done(); if (at.r && !at.q) el.querySelector('.rt-off')?.click(); else if (c?.entries.length === 1) remove(c.entries[0]); }
  });

  const leave = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && asking.stop()) { e.preventDefault(); e.stopPropagation(); } }; asking.el.addEventListener('keydown', leave);
  const destroy = () => { dead = true; asking.destroy(); watch.disconnect(); cancelAnimationFrame(soon); cancelAnimationFrame(drawing); document.fonts.removeEventListener('loadingdone', recut); root.remove(); };
  try { await load(); } catch (e) { destroy(); throw e; } if (!dead) draw();
  return { root, focus, follow, look: () => threads(), say: () => many(data.rows.length, 'book'), arrive() { focus()?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, settled: () => line, destroy };
}
