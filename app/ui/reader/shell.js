// Puts the Reader into the app's shell. All the shell's globals are named here and nowhere else in ui/reader.
import { mount } from './index.js';

const AX = window.AX, live = AX.live, A = AX.A, h = AX.h;
let now = null;                                        // { book host, place }: kept across redraws of the same place

// What agents said about this chapter: thoughts from their memory, and answers you asked for here.
function glosses(P) {
  const out = [], has = (id) => P.blocks.has(id), first = P.chapter.blocks[0]?.id;
  const put = (agent, target, opts, more) => out.push({ agent, target, el: AX.agentGloss(agent, opts), ...more });
  for (const aid of AX.AGENTS) for (const x of A.agent?.(aid)?.memory?.interpretations || []) if (has(x.target)) {
    const s = AX.lead(x.text, 34); put(aid, x.target, { kind: 'reading', conf: x.confidence, title: x.title, text: s.lead, fullText: s.rest ? x.text : null, foot: h('a', { href: `#agent-memory/${aid}/${x.id}` }, 'in ' + AX.agentName(aid) + '’s memory') });
  }
  const seen = new Set();
  for (const s of A.summons || []) {
    const a = s?.anchor; if (!a) continue;
    const target = has(a.block) ? a.block : has(a.ref) ? a.ref : a.textId === P.id ? first : null; if (!target) continue; seen.add(s.id);
    const full = Array.isArray(s.response) ? s.response.join('\n\n') : s.response || s.reply || '', said = s.residue?.gloss || '', cut = said ? null : AX.lead(full, 36);
    const asked = String(s.prompt || '').replace(/^@\w+\s*/, '').trim();
    put(s.agent, target, { kind: s.date ? AX.date(s.date) : 'answer', text: said || cut.lead, fullText: said ? (full.trim() && full.trim() !== said.trim() ? full : null) : cut.rest ? full : null, inferred: true, foot: asked ? h('i', null, asked) : null }, { summons: s.id });
  }
  for (const k of AX.store.get('kept', [])) if (k && has(k.target) && !seen.has(k.summonId)) put(k.agent, k.target, { kind: 'kept', text: k.gloss || '' });
  return out;
}

let changed = false;
// Your marks change in memory at once. The rest of the app reads the archive again when you leave the page.
function remember(what, a) {
  changed = true; const i = A.annotations.findIndex((x) => x.id === a.id);
  if (what === 'add') A.annotations.push(a); else if (i >= 0) { if (what === 'remove') A.annotations.splice(i, 1); else Object.assign(A.annotations[i], a); }
}
const theme = () => AX.currentTheme();
const ctx = {
  A, store: AX.store, api: (m, u, b) => live.api(m, u, b), remember, glosses, scale: () => AX.scale,
  tuned: () => { const t = AX.hand?.layout?.tune || {}; return { size: t.size, leading: t.leading, chars: t.measure }; },
  notesUnder: () => AX.hand?.layout?.notes === 'inline', foldLeft: () => AX.hand?.layout?.glosses === 'folded',
  asset: (work, src) => src?.startsWith('/') ? src : `/api/works/${encodeURIComponent(work)}/assets/${src}`,
  furniture: (P) => { theme() && AX.slot('furniture', P.furniture, { surface: 'reader', page: P, items: P.items, progress: P.progress || 0, title: P.title, light: AX.state.light }); },
  ask: (sel) => { const s = getSelection(); s.removeAllRanges(); s.addRange(sel.range); AX.summon?.(); },
  opened(P) { P.flow = now?.reader?.flow || P.flow; AX._activePage = P; P.cleanup ||= () => {}; AX.renderPlaces?.(); },
  replace(address, { state } = {}) {
    if (AX.state.route?.surface !== 'reader') return;
    AX.hist[AX.pos] = { hash: address, scroll: 0 }; history.replaceState({ ax: AX.pos, place: state }, '', address); AX.state.route = AX.parse(address); AX.store.set('lastPlace', address);
  },
  quiet: (yes) => document.body.classList.toggle('reading-quiet', yes),
  over: (e) => (AX.gotoOpen?.() || ['keys', 'theme-menu', 'hand'].some((id) => { const x = document.getElementById(id); return x && !x.hidden; }) || (AX.summonOpen?.() && /^([kcx]|escape)$/i.test(e.key))),
  empty(host) { host.append(h('div', { class: 'page reading reader' }, live.emptyState('No book open.', { label: 'Import', onclick: () => live.triggerImport?.() }))); },
};

AX.surfaces.reader = function (main, r) {
  const route = { arg: r.arg, query: r.query, state: history.state?.place };
  if (now && now.reader.flow && now.reader.show) {
    main.append(now.host);
    if (now.arg === r.arg || !r.arg || now.reader.flow.active?.id === r.arg && !r.query.get('at')) { now.reader.again(); AX.focusTarget = () => now.reader.flow.active?.col; return; }
    if (now.reader.show(route)) { now.arg = r.arg; AX.focusTarget = () => now.reader.flow.active?.col; return; }
    now.reader.destroy(); now.host.remove(); now = null;
  }
  const host = h('div', { class: 'reader-place' }); main.append(host);
  now = { host, arg: r.arg, reader: null }; now.reader = mount(host, route, ctx); AX.focusTarget = () => now?.reader?.flow?.active?.col;
  if (now.reader.flow) now.reader.ready.then(() => { if (now?.reader.flow.active) ctx.opened(now.reader.flow.active); });
};
// Leaving for another place ends it.
const render = AX.render;
AX.render = function (opts) {
  render.call(AX, opts);
  if (now && AX.state.route?.surface !== 'reader') { now.reader.destroy(); now = null; if (changed) { changed = false; live.refreshCorpus().catch(() => {}); } }
};
AX.textScroll = ((was) => (r) => r.surface === 'reader' ? null : was(r))(AX.textScroll);
AX.layoutMargins = ((was) => (P) => P.flow ? P.flow.settle(P) : was(P))(AX.layoutMargins);
AX.KEYS = AX.KEYS.filter(([k]) => k !== 'N').flatMap((x) => x[0] !== '@' ? [x] : [x,
  ['C  F  B  Y', 'In a book: contents, search, bookmark, type'], ['M  N', 'In a book: mark the words, write a note on them'], ['Space  ←  →', 'In a book: on and back, a page at a time']]);
addEventListener('ax:type', () => now?.reader.retune?.());
