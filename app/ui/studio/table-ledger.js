// Quiet right-hand Studio Ledger (How it is going, Since you were last here, Open)
// and Other Projects shelf for the Studio Dashboard.
import { enc } from '../js/address.js';
import { h, shape } from '../js/dom.js';
import { noteLabel } from './table-notes.js';
import { isOldPaper } from './living.js';
import { cleanExcerpt, renderFormattedInline } from './table-plan.js';
import { nn, UNTITLED } from './basics.js';

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const AGENT_LABEL = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

/** Opaque deterministic 64-bit hex token so dismissed keys never persist raw manuscript or note words. */
export function digestKey(raw) {
  const s = String(raw || '');
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `k-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function projectLayersOf(words) {
  const w = Number(words || 0);
  return w <= 0 ? 0 : Math.max(1, Math.min(5, Math.round(w / 6000)));
}

export function localDayKey(daysAgo = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayWordsOf(entry) {
  return entry ? (Number(entry.written) || 0) + (Number(entry.untold?.added) || 0) : 0;
}

/** Flush left-aligned, full-width 28-day writing marks (long days taller and wider). */
export function drawDaysMarks(daysList) {
  const byDay = new Map((daysList || []).map((d) => [d.day, dayWordsOf(d)]));
  const span = 28;
  const series = [];
  let maxW = 0;
  for (let i = span - 1; i >= 0; i--) {
    const day = localDayKey(i), w = byDay.get(day) || 0;
    if (w > maxW) maxW = w;
    series.push({ day, w, isToday: i === 0 });
  }
  const scaleMax = Math.max(maxW, 400);
  const W = 280, H = 38, base = 35, slot = W / span;
  const svg = shape('svg', { class: 'tb-days-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  svg.append(shape('rect', { class: 'tb-days-base', x: '0', y: String(base), width: String(W), height: '1' }));

  series.forEach((d, idx) => {
    const left = idx * slot;
    if (d.w <= 0) {
      const rw = d.isToday ? 2.6 : 1.6;
      const rx = idx === 0 ? 0 : idx === span - 1 ? W - rw : left + (slot - rw) * 0.5;
      svg.append(shape('rect', { class: 'tb-day-dot' + (d.isToday ? ' is-today' : ''), x: rx.toFixed(1), y: String(base - 2.2), width: rw.toFixed(1), height: '2.2' }));
      return;
    }
    const frac = Math.pow(Math.min(1, d.w / scaleMax), 0.72);
    const hPx = Math.max(6, Math.round(6 + frac * 27));
    const rw = Number((2.2 + frac * 2.4).toFixed(2));
    const rx = idx === 0 ? 0 : idx === span - 1 ? W - rw : left + (slot - rw) * 0.5;
    svg.append(shape('rect', { class: 'tb-day-mark' + (d.isToday ? ' is-today' : ''), x: rx.toFixed(1), y: String(base - hPx), width: String(rw), height: String(hPx) }));
  });
  return svg;
}

/** Extract newest 3 <!-- ask … --> marks and plan questions across chapters, excluding dismissed keys. */
export function collectOpenMarks(chapters, texts, plansByN, msId, stoppedN, dismissed) {
  const items = [];
  const chOrder = [...chapters].sort((a, b) => Number(Number(b.n) === Number(stoppedN)) - Number(Number(a.n) === Number(stoppedN)) || Number(b.n) - Number(a.n));
  const askRe = /<!--\s*ask\b([\s\S]*?)-->/gi;
  for (const ch of chOrder) {
    const n = Number(ch.n), raw = texts?.[nn(n)]?.text || '';
    let m;
    askRe.lastIndex = 0;
    const found = [], seenMark = new Map();
    while ((m = askRe.exec(raw))) {
      const body = cleanExcerpt(m[1], 120);
      if (!body) continue;
      const occ = (seenMark.get(body) || 0) + 1;
      seenMark.set(body, occ);
      found.push({ key: digestKey(`open:mark:${n}:${occ}:${body}`), n, text: body, rawOffset: m.index, kind: 'mark' });
    }
    for (const it of found.reverse()) {
      if (!dismissed?.has(it.key)) items.push({ ...it, href: `#studio/${msId}/${nn(n)}` });
    }
    const plan = plansByN.get(n);
    const seenQ = new Map();
    const qs = (plan?.questions || []).map((q, qIndex) => {
      const clean = cleanExcerpt(q, 120);
      if (!clean) return null;
      const occ = (seenQ.get(clean) || 0) + 1;
      seenQ.set(clean, occ);
      return { key: digestKey(`open:plan:${n}:${occ}:${clean}`), n, qIndex, text: cleanExcerpt(clean, 240), rawOffset: null, kind: 'plan' };
    }).filter(Boolean);
    for (const it of qs.reverse()) {
      if (!dismissed?.has(it.key)) items.push(it);
    }
  }
  return items.slice(0, 3);
}

/** Build up to 4 real "Since you were last here" lines, skipping dismissed keys. */
export function collectChanges({ msId, stoppedN, asked, suggestions, recentNotes, folders, dismissed }) {
  const out = [];
  const take = (item) => { if (!dismissed?.has(item.key)) out.push(item); };

  for (const r of asked || []) {
    if (r.state !== 'running') continue;
    const who = AGENT_LABEL[r.agent] || r.agent || 'Agent', n = Number(r.about?.n) || stoppedN;
    const href = r.id ? `#studio/${msId}/${nn(n)}?asked=${encodeURIComponent(r.id)}` : `#studio/${msId}/${nn(n)}`;
    take({ key: digestKey(`chg:run:${r.id || n}`), who, agent: r.agent || null, running: true, text: cleanExcerpt(r.ask || 'Working on the draft…', 76), href, sort: Number.MAX_SAFE_INTEGER });
  }
  for (const s of (suggestions || []).slice(0, 3)) {
    const isWord = /word|docx/i.test(String(s.from || s.source || s.by || s.agent || ''));
    const who = isWord ? 'Word' : (AGENT_LABEL[s.agent] || s.by || s.author || 'Edit');
    const n = Number(s.chapter ?? s.n) || stoppedN;
    const body = cleanExcerpt(s.why || s.reason || s.comment || s.instead || s.words || '', 78);
    if (!body) continue;
    const href = `#studio/${msId}/${nn(n)}?panel=suggest${s.id ? '&item=' + encodeURIComponent(s.id) : ''}`;
    take({ key: digestKey(`chg:sug:${s.id || `${n}:${body}`}`), who: isWord ? `Word · Ch. ${n}` : `${who} · Ch. ${n}`, agent: isWord ? null : (s.agent || null), text: body, href, sort: Date.parse(s.date || '') || 0 });
  }
  for (const r of asked || []) {
    if (r.state !== 'done' && r.state !== 'stopped') continue;
    const who = AGENT_LABEL[r.agent] || r.agent || 'Agent', n = Number(r.about?.n) || stoppedN;
    const summary = cleanExcerpt(r.answer || r.ask || '', 78);
    if (!summary) continue;
    const href = r.id ? `#studio/${msId}/${nn(n)}?asked=${encodeURIComponent(r.id)}` : `#studio/${msId}/${nn(n)}`;
    take({ key: digestKey(`chg:ask:${r.id || `${who}:${n}:${summary}`}`), who, agent: r.agent || null, text: summary, href, sort: Date.parse(r.at || '') || 0 });
  }
  const living = (recentNotes || []).filter((n) => !isOldPaper(n.path, folders || [])).sort((a, b) => (Number(b.mtime_ms) || 0) - (Number(a.mtime_ms) || 0));
  const cap = out.length >= 3 ? 1 : 2;
  for (const note of living) {
    if (out.filter((x) => x.kind === 'note').length >= cap) break;
    const relFolder = String(note.folder || '').split('/').pop() || 'Notes';
    take({ key: digestKey(`chg:note:${note.path}`), kind: 'note', who: relFolder, agent: null, text: cleanExcerpt(noteLabel(note.title)[0] || UNTITLED, 72), date: noteLabel(note.title)[1], href: `#human-memory/n/${enc(note.path)}`, sort: Number(note.mtime_ms) || 0 });
  }

  const running = out.filter((x) => x.running);
  const rest = out.filter((x) => !x.running).sort((a, b) => Number(a.kind === 'note') - Number(b.kind === 'note') || b.sort - a.sort);
  return [...running, ...rest].slice(0, 4);
}

/** Render Sections 3, 4, and 5 in the right ledger with one-key put-away (Delete/Backspace) and zero-jump width stability. */
export function renderLedgerView(ledgerCol, root, { msId, stoppedN, draft, plansByN, daysData, askedList, suggestionsList, recentNotes, bookFolders, dismissed, onDismiss, openChapterAt, onOpenQuestion }) {
  const chs = draft?.manuscript?.chapters || [];
  const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
  const targetWords = Number(draft?.manuscript?.targetWords || 0) || null;
  const daysList = daysData?.days || [];
  const todayKey = localDayKey(0), weekCut = localDayKey(6);
  const todayW = dayWordsOf(daysList.find((d) => d.day === todayKey));
  const weekW = daysList.filter((d) => d.day >= weekCut && d.day <= todayKey).reduce((s, d) => s + dayWordsOf(d), 0);
  const hasDays = daysList.some((d) => dayWordsOf(d) > 0);

  let goingSec = null;
  if (hasDays || targetWords) {
    const bits = [];
    if (todayW > 0 && weekW > todayW) bits.push(`${plural(todayW, 'word', 'words')} today, ${num(weekW)} this week`);
    else if (todayW > 0) bits.push(`${plural(todayW, 'word', 'words')} today`);
    else if (weekW > 0) bits.push(`${plural(weekW, 'word', 'words')} this week`);
    const lenBit = targetWords ? `${num(totalWords)} of ${num(targetWords)} words` : '';
    if (lenBit) bits.push(lenBit);
    goingSec = h(
      'section',
      { class: 'tb-ledger-sec tb-going', 'aria-label': 'How it is going' },
      h('a', { class: 'tb-days-link', href: `#studio/${msId}/${nn(stoppedN)}?panel=days&from=home`, 'aria-label': 'Writing days', title: 'Open writing days' }, drawDaysMarks(daysList)),
      h('p', { class: 'tb-going-line' }, bits.join(' · ') + '.')
    );
  }

  const bindDismiss = (el, key, label) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); onDismiss(key, label, el); }
    });
  };

  const changes = collectChanges({ msId, stoppedN, asked: askedList, suggestions: suggestionsList, recentNotes, folders: bookFolders, dismissed });
  const changesSec = changes.length
    ? h(
        'section',
        { class: 'tb-ledger-sec tb-changes', 'aria-label': 'Since you were last here' },
        h('h2', { class: 'tb-ledger-h' }, 'Since you were last here'),
        h('ul', { class: 'tb-ledger-list' }, ...changes.map((item) => {
          const link = h(
            'a',
            { class: 'tb-ledger-row' + (item.running ? ' is-running' : ''), href: item.href, 'data-item-key': item.key, ...(item.agent ? { 'data-agent': item.agent } : {}) },
            h('span', { class: 'tb-row-who' }, item.running ? h('i', { class: 'tb-live-dot', 'aria-hidden': 'true' }) : null, item.who),
            h('span', { class: 'tb-row-text' }, item.text, item.date ? h('small', {}, item.date) : null)
          );
          bindDismiss(link, item.key, item.text);
          return h('li', { class: 'tb-ledger-li' }, link, h('button', { type: 'button', class: 'tb-row-put', title: 'Put away (Delete)', 'aria-label': `Put away ${item.text}`, onclick: () => onDismiss(item.key, item.text, link) }, '×'));
        }))
      )
    : null;

  const openItems = collectOpenMarks(chs, draft?.texts, plansByN, msId, stoppedN, dismissed);
  const openSec = openItems.length
    ? h(
        'section',
        { class: 'tb-ledger-sec tb-open-marks', 'aria-label': 'Open' },
        h('h2', { class: 'tb-ledger-h' }, 'Open'),
        h('ul', { class: 'tb-ledger-list' }, ...openItems.map((item) => {
          const btn = h(
            'button',
            {
              type: 'button',
              class: 'tb-ledger-row',
              'data-item-key': item.key,
              onclick: () => (item.kind === 'plan' && onOpenQuestion ? onOpenQuestion(item.n, item.qIndex) : openChapterAt(item.n, item.rawOffset)),
            },
            h('span', { class: 'tb-row-who' }, `Ch. ${item.n}`),
            h('span', { class: 'tb-row-text is-italic' }, item.text)
          );
          bindDismiss(btn, item.key, item.text);
          return h('li', { class: 'tb-ledger-li' }, btn, h('button', { type: 'button', class: 'tb-row-put', title: 'Put away (Delete)', 'aria-label': `Put away ${item.text}`, onclick: () => onDismiss(item.key, item.text, btn) }, '×'));
        }))
      )
    : null;

  const pieces = [goingSec, changesSec, openSec].filter(Boolean);
  const keepColumn = pieces.length > 0 || root.classList.contains('has-ledger');
  ledgerCol.hidden = !keepColumn;
  root.classList.toggle('has-ledger', keepColumn);
  ledgerCol.replaceChildren(...pieces);
}

/** Render Section 6: Other projects (scaled piles) + New and Bring in. */
export function renderProjectsFooterView(projectsFooter, root, { msId, projectsList, fallbackManuscripts, sources = null }) {
  const list = projectsList?.length ? projectsList : (fallbackManuscripts || []).map((m) => ({ id: m.id, chosenWorkId: m.id, title: m.title, totalWords: m.words || 0, works: [m] }));
  const others = list.filter((p) => p.notesOnly || (p.id !== msId && p.chosenWorkId !== msId && !p.works?.some((w) => w.id === msId)));
  const myProj = list.find((p) => p.works?.some((w) => w.id === msId));
  const siblings = (myProj?.works || []).filter((w) => w.id !== msId).map((w) => ({
    title: w.title || UNTITLED, words: w.words || 0, lastLine: (w.lastPageFormatted || w.lastPage || []).at(-1) || '', href: `#studio/${w.id}/table`, isThought: !w.words,
  }));
  const cards = [
    ...siblings,
    ...others.map((p) => ({
      title: p.title || UNTITLED, words: p.totalWords || 0, lastLine: (p.leadWork?.lastPageFormatted || p.leadWork?.lastPage || []).at(-1) || '',
      href: p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${p.chosenWorkId || p.id}/table`,
      isThought: Boolean(p.notesOnly || p.totalWords === 0),
    })),
  ].slice(0, 4);

  const actions = h('div', { class: 'tb-foot-acts' }, h('a', { class: 'tb-foot-link', href: '#studio/new' }, 'New project'), h('a', { class: 'tb-foot-link', href: '#bring-in' }, 'Bring in'));
  if (!cards.length) {
    root.classList.remove('has-other-projects');
    projectsFooter.replaceChildren(h('div', { class: 'tb-projects-bar is-alone' }, actions));
    return;
  }
  root.classList.add('has-other-projects');
  projectsFooter.replaceChildren(
    h('div', { class: 'tb-projects-bar' }, h('h2', { class: 'tb-ledger-h' }, 'Other projects'), actions),
    h('div', { class: 'tb-project-piles' }, ...cards.map((p) => h(
      'a',
      { class: `tb-proj-pile ${p.isThought ? 'is-slip' : 'is-paper'} ${p.isThought ? '' : `layers-${projectLayersOf(p.words)}`}`.trim(), href: p.href },
      h('span', { class: 'tb-proj-name' }, p.title),
      p.lastLine ? h('span', { class: 'tb-proj-line' }, renderFormattedInline(p.lastLine, { maxChars: 92, open: true, sources })) : null
    )))
  );
}
