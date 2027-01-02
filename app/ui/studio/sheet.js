// Nothing written yet: a blank sheet that is already yours, on the paper of the theme. The first word on it begins the
// piece. It is set where the Studio sets it, so that nothing moves under your hand when the Studio takes over.
import { runScopeHandlers, EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { fit } from '../reader/type.js';
import { kinds } from './begin.js';
import { letters, TYPE } from './letters.js';
import { awaited, begins, nn, setHanding, UNTITLED as NONE, WORDS } from './basics.js';
import { capitals, fitOf } from '../js/script.js';
export { awaited };

// What was typed or pasted while the archive made room for it, as if it had been typed in the Studio.
function write(view, what) {
  if (typeof what !== 'string') { view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: what, bubbles: true, cancelable: true })); return; }
  for (const c of what) {
    if (c === '\n' && runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor')) continue;
    const { from, to } = view.state.selection.main, typed = () => view.state.update({ changes: { from, to, insert: c }, selection: { anchor: from + c.length }, userEvent: 'input.type', scrollIntoView: true });
    if (!view.state.facet(EditorView.inputHandler).some((f) => f(view, from, to, c, typed))) view.dispatch(typed());
  }
}
// The text of the new piece, and not the name of its chapter, wherever the Studio puts the caret.
const inText = (view) => view.dispatch({ selection: { anchor: view.state.doc.length } });
/** The window was closed before the Studio had your first words: they go into the piece they began. */
export function firstWords(view, ms, store, entitle) {
  const kept = store.get(WORDS, null), title = kept?.title.trim(); if (!view || !begins(kept, ms)) return;
  store.set(WORDS, null); if (title && title !== ms.title) entitle(title); inText(view); write(view, kept.text);
}

// o: { ctx, open(id): the Studio over this one, table(all): those there are }
export function blankSheet(host, { ctx, open, table }) {
  let kind = 'novel', making = null, made = null, sent = null, going = null, under = null, dead = false, composing = false, hurry = null, at_once = false, before = [], shown = '';
  const title = h('textarea', { rows: '1', class: 'blank-title', placeholder: 'Title', 'aria-label': 'Title', autocomplete: 'off', maxlength: '300' }), text = h('textarea', { class: 'blank-text', placeholder: 'Write', 'aria-label': 'Text', autocomplete: 'off', rows: '3' }), said = h('p', { class: 'begin-said', role: 'status' }), pick = kinds((id) => { kind = id; sized(); });
  const name = h('div', { class: 'cm-line ed-opening' }, title);
  const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }), layer = h('div', { class: 'note-layer', 'aria-hidden': 'true' }), left = h('div', { class: 'margin left' }), col = h('div', { class: 'column', 'aria-hidden': 'true' }), right = h('div', { class: 'margin right' }), body = h('div', { class: 'reading-body desk-sides' }, layer, left, col, right);
  const page = h('div', { class: 'page reading studio writing-page even narrow blank-sheet' }, h('div', { class: 'blank-paper', 'aria-hidden': 'true' }), furniture, h('div', { class: 'desk-run' }, h('div', { class: 'cm-scroller' }, h('div', { class: 'cm-content ed' }, name, h('div', { class: 'cm-line' }, text)), body))), beside = h('div', { class: 'begin-new blank-beside' }, pick, ctx.bring ? h('a', { class: 'begin-bring', href: ctx.bring }, 'Bring in a draft') : null, said);
  const root = h('div', { class: 'reading-host desk-host blank-table' }, h('h1', { class: 'sr-only' }, 'Studio'), page, beside); host.append(root);
  const kept = ctx.store.get(WORDS, null); if (kept) { title.value = kept.title || ''; text.value = kept.text || ''; }

  function dress() {
    if (!root.clientWidth) return; page.style.removeProperty('width'); page.classList.remove('blank-sheet'); const its = page.getBoundingClientRect(), whole = root.getBoundingClientRect(); page.classList.add('blank-sheet'); root.style.setProperty('--blank-x', Math.round(its.left + its.right - whole.left - whole.right) / 2 + 'px');   // some themes set the page of the Studio off the middle
    const { scale, write, line, wide } = letters(page, { ...TYPE, ...fit({ ...TYPE, ...ctx.store.get('type.studio', {}) }) }, ctx), W = root.clientWidth, side = Math.round(Math.min(104 * scale, Math.max(22 * scale, (W - wide) / 2 - 24 * scale))), measure = Math.min(wide, W - 2 * side - 12);
    for (const [k, v] of Object.entries({ write, line, measure, gutter: Math.round(30 * scale), 'margin-w': 0 })) for (const el of [root, page]) el.style.setProperty('--' + k, v + 'px'); sized(); const w = measure + 12 + 2 * side; root.style.setProperty('--blank-w', w + 'px'); page.style.width = w + 'px'; tall(); root.classList.toggle('blank-close', (W - measure - 2 * side) / 2 < 170 * scale); high();
    furniture.replaceChildren(); layer.replaceChildren(); ctx.furniture?.({ page, furniture, body, col, left, right, layer, items: { left: [], right: [] }, notes: () => [], progress: 0, title: '', onProgress: null, onNotes: null });
  }
  // As large as the Studio will set it (setting.js), also what stands there while it has none; vertical padding keeps tall glyphs clear without moving a line.
  const tall = () => {
    title.style.height = 'auto';
    const cs = getComputedStyle(title);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const one = parseFloat(cs.lineHeight) || 1;
    const rows = Math.max(1, Math.floor((title.scrollHeight - padY + 2) / one));
    title.style.height = Math.round(rows * one + padY) + 'px';
  };
  function fitWords(t, fit) {
    const words = t.split(/\s+/).filter(Boolean);
    if (!words.length || !title.clientWidth) return fit;
    const cs = getComputedStyle(title);
    const avail = title.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - 2;
    if (avail <= 0) return fit;
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap;top:0;left:0';
    name.append(probe);
    let maxW = 0;
    for (const w of words) {
      probe.textContent = w;
      const rw = probe.getBoundingClientRect().width;
      if (rw > maxW) maxW = rw;
    }
    probe.remove();
    if (maxW <= avail) return fit;
    const curFs = parseFloat(cs.fontSize) || 1;
    const measure = parseFloat(getComputedStyle(page).getPropertyValue('--measure')) || avail;
    const face = parseFloat(getComputedStyle(name).getPropertyValue('--title-face')) || 0.46;
    const want = (curFs * (avail / maxW) * 0.98 * face) / measure;
    return Math.min(Number(fit), want).toFixed(4);
  }
  function sized() {
    const t = title.value.trim() || (kind === 'essay' ? NONE : 'Chapter 1');
    const baseFit = fitOf(t);
    name.style.setProperty('--fit', baseFit);
    name.toggleAttribute('data-capitals', capitals(t)['data-capitals'] !== null);
    if (title.value.trim()) {
      const fitted = fitWords(t, baseFit);
      if (fitted !== baseFit) name.style.setProperty('--fit', fitted);
    }
    tall();
  }
  // While the sheet is all there is, what goes over its end is scrolled in the text itself.
  const high = () => { text.style.height = 'auto'; const all = text.scrollHeight, room = root.getBoundingClientRect().bottom - text.getBoundingClientRect().top - 24; text.style.height = Math.min(all, Math.max(room, 72)) + 'px'; text.style.overflowY = all > room ? 'auto' : ''; };

  const keep = () => ctx.store.set(WORDS, title.value || text.value ? { title: title.value, text: text.value, ...(sent !== null && { sent: sent || NONE }), ...(made && { id: made.id }) } : null);
  // What you pasted goes in as it was, with its italics; if you changed it here meanwhile, as you changed it.
  const all = () => (text.value.startsWith(shown) ? [...before, text.value.slice(shown.length)] : [text.value, ...before.filter((x) => typeof x !== 'string' && !x.getData('text/plain'))]);
  // The Studio does not take over in the middle of a sign you are composing, or of the title.
  const until = (el, what) => new Promise((done) => { hurry = () => { at_once = true; done(); }; el.addEventListener(what, () => setTimeout(done), { once: true }); });
  const leftTitle = () => new Promise((done) => {
    const onBlur = () => {
      if (document.activeElement === title) return; // window lost focus (Alt+Tab): stay in the title
      title.removeEventListener('blur', onBlur);
      setTimeout(done);
    };
    hurry = () => { at_once = true; title.removeEventListener('blur', onBlur); done(); };
    title.addEventListener('blur', onBlur);
  });
  async function rested() { while (!dead && (composing || (!at_once && document.activeElement === title))) await (composing ? until(text, 'compositionend') : leftTitle()); hurry = null; }
  const late = () => { const t = title.value.trim(); return t && t !== sent ? t : ''; };
  async function start() {
    said.textContent = ''; return going ||= (async () => {
      try {
        if (!made) { sent = document.activeElement === title ? '' : title.value.trim(); keep(); made = (await (making = ctx.api('POST', '/api/manuscripts', { title: sent || NONE, kind }))).manuscript; if (!dead) keep(); } await ctx.made?.(made); if (dead) return;
        root.classList.add('blank-over'); setHanding(true); under = open(made.id); await under.ready; if (dead) return;
        await rested(); if (!dead) handed();
      } catch (e) { setHanding(false); under?.destroy(); under = null; root.classList.remove('blank-over'); going = null; said.textContent = 'It could not be begun. ' + e.message; }
    })();
  }
  // The Studio stands under the sheet, with the same line at the same place: your words go into it, the caret too, and only the edge of the sheet goes.
  function handed() {
    const { view } = under, at = made.id + '/' + nn(1); if (!view) throw new Error('');
    dead = true; setHanding(false); off(); ctx.store.set(WORDS, null); root.classList.remove('blank-over'); root.classList.add('blank-gone'); root.setAttribute('inert', ''); ctx.became?.(under); inText(view); view.focus(); if (late()) under.entitle(late());   // in this order: the name of the chapter is said when the keyboard comes to it
    const parts = all(), last = parts.at(-1), to = text.value.startsWith(shown) ? text.selectionStart - shown.length : -1; if (to < 0 || to >= last.length) for (const x of parts) write(view, x); else { for (const x of [...parts.slice(0, -1), last.slice(0, to)]) write(view, x); const { head } = view.state.selection.main; write(view, last.slice(to)); view.dispatch({ selection: { anchor: head } }); }   // the caret where you had put it
    ctx.store.set('last.studio', at); ctx.replace?.('#studio/' + at); setTimeout(() => root.remove(), 260);
  }
  text.addEventListener('compositionstart', () => { composing = true; }); text.addEventListener('compositionend', () => { composing = false; });
  text.addEventListener('input', () => { high(); keep(); if (text.value.trim()) start(); }); title.addEventListener('input', () => { if (/[\r\n]/.test(title.value)) { const at = title.selectionStart; title.value = title.value.replace(/[\r\n]+/g, ' '); title.setSelectionRange(at, at); } sized(); high(); keep(); }); title.addEventListener('blur', () => { sized(); high(); });
  text.addEventListener('paste', (e) => {
    const from = e.clipboardData, d = new DataTransfer(), was = text.value; if (!from || text.selectionStart < was.length || !was.startsWith(shown)) return; for (const t of from.types) if (t !== 'Files') d.setData(t, from.getData(t)); for (const f of from.files) d.items.add(f); if (!d.items.length) return;
    e.preventDefault(); before.push(was.slice(shown.length), d); shown = text.value = was + from.getData('text/plain').replace(/[\r\n]+/g, '\n'); high(); keep(); start();
  });
  const onPageHide = () => {
    if (dead) return;
    keep();
    const t = late();
    if (made && t) {
      ctx.api('PATCH', '/api/manuscripts/' + encodeURIComponent(made.id), { title: t }, { keepalive: true }).catch(() => {});
    }
  };
  addEventListener('pagehide', onPageHide);
  // Enter in the title goes on to the text, and the piece is begun; up from the first line leads to its title.
  title.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); if (title.value.trim() || text.value.trim()) { start(); hurry?.(); } return; }
    if ((e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); e.stopPropagation(); text.focus(); if (e.key === 'Enter' && title.value.trim()) start(); }
  });
  text.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); if (title.value.trim() || text.value.trim()) { start(); hurry?.(); } return; }
    if (e.key === 'ArrowUp' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !text.value.slice(0, text.selectionStart).includes('\n')) { e.preventDefault(); title.focus(); }
  });
  page.addEventListener('mousedown', (e) => { if (e.target.closest('input, textarea')) return; e.preventDefault(); text.focus(); });
  let was = ''; const ro = new ResizeObserver(() => { const now = root.clientWidth + ' ' + root.clientHeight; if (now !== was && root.clientWidth) { was = now; dress(); } }); ro.observe(root);
  const faces = () => { if (!dead) dress(); }, off = () => { ro.disconnect(); removeEventListener('pagehide', onPageHide); document.fonts?.removeEventListener('loadingdone', faces); }; document.fonts?.addEventListener('loadingdone', faces);

  return { beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false, again: () => requestAnimationFrame(() => { if (!dead) dress(); }), retune: dress, focus: () => text.focus(),
    save: () => { hurry?.(); return going ? going.then(() => under?.save?.()) : null; },
    // One came from elsewhere: it lies on the table with the others, unless you have begun here.
    follow(all) { if (!all.length || going || dead || text.value.trim() || title.value.trim()) return; const at = root.contains(document.activeElement); dead = true; off(); root.remove(); const it = table(all); ctx.became?.(it); if (at) it.focus(); },
    // You left before the Studio had them: they go into the archive all the same.
    destroy() {
      if (dead) return under ? under.destroy() : null; dead = true; setHanding(false); off(); root.remove(); hurry?.(); const last = text.value, title = late(); if (!going) return null;
      return making.then(async (r) => { made ||= r.manuscript; const closed = await under?.destroy(), its = '/api/manuscripts/' + encodeURIComponent(made.id), url = its + '/draft'; if (title) await ctx.api('PATCH', its, { title }); if (!last.trim()) return closed; const got = await ctx.api('GET', url), k = nn(got.manuscript.chapters[0]?.n ?? 1), rev = got.texts[k]?.rev;
        await ctx.api('PUT', url, { base: rev ? { [k]: rev } : {}, order: [{ n: Number(k), title: '' }], texts: { [k]: last.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n\n') + '\n' } }); ctx.store.set(WORDS, null); await ctx.made?.(made); return true; }).catch(() => false);   // then they are kept here
    } };
}
