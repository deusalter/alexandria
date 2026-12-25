// Nothing written yet: a blank sheet that is already yours, on the paper of the theme. The first word on it begins the
// piece. It is set where the Studio sets it, so that nothing moves under your hand when the Studio takes over.
import { runScopeHandlers, EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { fit } from '../reader/type.js';
import { kinds } from './begin.js';
import { letters, TYPE } from './letters.js';
import { nn } from './text.js';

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
const WORDS = 'first.words', NONE = 'Untitled'; let handing = false;   // the words are kept there while they are nowhere else
/** The window was closed before the Studio had your first words: they go into the piece they began. */
export function firstWords(view, ms, store) {
  const kept = store.get(WORDS, null); if (!kept || handing || !view || ms.title !== (kept.title.trim() || NONE) || (ms.chapters || []).some((c) => (c.rawText || '').trim())) return;
  store.set(WORDS, null); inText(view); write(view, kept.text);
}

// o: { ctx, open(id): the Studio over this one, table(all): those there are }
export function blankSheet(host, { ctx, open, table }) {
  let kind = 'novel', making = null, made = null, going = null, under = null, dead = false, composing = false, before = [], shown = '';
  const title = h('input', { type: 'text', class: 'blank-title', placeholder: 'Title', 'aria-label': 'Title', autocomplete: 'off', maxlength: '300' }), text = h('textarea', { class: 'blank-text', 'aria-label': 'Text', autocomplete: 'off', rows: '3' }), said = h('p', { class: 'begin-said', role: 'status' }), pick = kinds((id) => { kind = id; });
  const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }), layer = h('div', { class: 'note-layer', 'aria-hidden': 'true' }), left = h('div', { class: 'margin left' }), col = h('div', { class: 'column', 'aria-hidden': 'true' }), right = h('div', { class: 'margin right' }), body = h('div', { class: 'reading-body desk-sides' }, layer, left, col, right);
  const page = h('div', { class: 'page reading studio writing-page even narrow blank-sheet' }, h('div', { class: 'blank-paper', 'aria-hidden': 'true' }), furniture, h('div', { class: 'desk-run' }, h('div', { class: 'cm-scroller' }, h('div', { class: 'cm-content ed' }, h('div', { class: 'cm-line ed-opening' }, title), h('div', { class: 'cm-line' }, text)), body))), beside = h('div', { class: 'begin-new blank-beside' }, pick, ctx.bring ? h('a', { class: 'begin-bring', href: ctx.bring }, 'Bring in a draft') : null, said);
  const root = h('div', { class: 'reading-host desk-host blank-table' }, h('h1', { class: 'sr-only' }, 'Studio'), page, beside); host.append(root);
  const kept = ctx.store.get(WORDS, null); if (kept) { title.value = kept.title || ''; text.value = kept.text || ''; }

  function dress() {
    if (!root.clientWidth) return; page.style.removeProperty('width'); page.classList.remove('blank-sheet'); const its = page.getBoundingClientRect(), whole = root.getBoundingClientRect(); page.classList.add('blank-sheet'); root.style.setProperty('--blank-x', Math.round(its.left + its.right - whole.left - whole.right) / 2 + 'px');   // some themes set the page of the Studio off the middle
    const { scale, write, line, wide } = letters(page, { ...TYPE, ...fit({ ...TYPE, ...ctx.store.get('type.studio', {}) }) }, ctx), W = root.clientWidth, side = Math.round(Math.min(104 * scale, Math.max(22 * scale, (W - wide) / 2 - 24 * scale))), measure = Math.min(wide, W - 2 * side - 12);
    for (const [k, v] of Object.entries({ write, line, measure, gutter: Math.round(30 * scale), 'margin-w': 0 })) for (const el of [root, page]) el.style.setProperty('--' + k, v + 'px'); const w = measure + 12 + 2 * side; root.style.setProperty('--blank-w', w + 'px'); page.style.width = w + 'px'; root.classList.toggle('blank-close', (W - measure - 2 * side) / 2 < 170 * scale); high();
    furniture.replaceChildren(); layer.replaceChildren(); ctx.furniture?.({ page, furniture, body, col, left, right, layer, items: { left: [], right: [] }, notes: () => [], progress: 0, title: '', onProgress: null, onNotes: null });
  }
  const high = () => { text.style.height = 'auto'; text.style.height = text.scrollHeight + 'px'; };

  const keep = () => ctx.store.set(WORDS, title.value || text.value ? { title: title.value, text: text.value } : null);
  // What you pasted goes in as it was, with its italics; if you changed it here meanwhile, as you changed it.
  const all = () => (text.value.startsWith(shown) ? [...before, text.value.slice(shown.length)] : [text.value, ...before.filter((x) => typeof x !== 'string' && !x.getData('text/plain'))]);
  async function start() {
    said.textContent = ''; return going ||= (async () => {
      try {
        made ||= (await (making = ctx.api('POST', '/api/manuscripts', { title: title.value.trim() || NONE, kind }))).manuscript; await ctx.made?.(made); if (dead) return;
        root.classList.add('blank-over'); handing = true; under = open(made.id); await under.ready; if (dead) return;
        if (composing) await new Promise((done) => text.addEventListener('compositionend', () => setTimeout(done), { once: true })); if (!dead) handed();
      } catch (e) { handing = false; under?.destroy(); under = null; root.classList.remove('blank-over'); going = null; said.textContent = 'It could not be begun. ' + e.message; }
    })();
  }
  // The Studio stands under the sheet, with the same line at the same place: your words go into it, the caret too, and only the edge of the sheet goes.
  function handed() {
    const { view } = under, at = made.id + '/' + nn(1); if (!view) throw new Error('');
    dead = true; handing = false; off(); ctx.store.set(WORDS, null); root.classList.remove('blank-over'); root.classList.add('blank-gone'); root.setAttribute('inert', ''); ctx.became?.(under); view.focus(); inText(view); for (const x of all()) write(view, x); ctx.store.set('last.studio', at); ctx.replace?.('#studio/' + at); setTimeout(() => root.remove(), 260);
  }
  text.addEventListener('compositionstart', () => { composing = true; }); text.addEventListener('compositionend', () => { composing = false; });
  text.addEventListener('input', () => { high(); keep(); if (text.value.trim()) start(); }); title.addEventListener('input', keep);
  text.addEventListener('paste', (e) => {
    const from = e.clipboardData, d = new DataTransfer(), was = text.value; if (!from || text.selectionStart < was.length || !was.startsWith(shown)) return; for (const t of from.types) if (t !== 'Files') d.setData(t, from.getData(t)); for (const f of from.files) d.items.add(f); if (!d.items.length) return;
    e.preventDefault(); before.push(was.slice(shown.length), d); shown = text.value = was + from.getData('text/plain').replace(/[\r\n]+/g, '\n'); high(); keep(); start();
  });
  // Enter in the title goes on to the text, and the piece is begun; up from the first line leads to its title.
  title.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); e.stopPropagation(); text.focus(); if (e.key === 'Enter' && title.value.trim()) start(); } });
  text.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' && !text.value.slice(0, text.selectionStart).includes('\n') && !e.shiftKey) { e.preventDefault(); title.focus(); } });
  page.addEventListener('mousedown', (e) => { if (e.target.closest('input, textarea')) return; e.preventDefault(); text.focus(); });
  let was = ''; const ro = new ResizeObserver(() => { const now = root.clientWidth + ' ' + root.clientHeight; if (now !== was && root.clientWidth) { was = now; dress(); } }); ro.observe(root);
  const faces = () => { if (!dead) dress(); }, off = () => { ro.disconnect(); document.fonts?.removeEventListener('loadingdone', faces); }; document.fonts?.addEventListener('loadingdone', faces);

  return { beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false, again: () => requestAnimationFrame(() => { if (!dead) dress(); }), retune: dress, focus: () => text.focus(),
    save: () => (going ? going.then(() => under?.save?.()) : null),
    // One came from elsewhere: it lies on the table with the others, unless you have begun here.
    follow(all) { if (!all.length || going || dead || text.value.trim() || title.value.trim()) return; const at = root.contains(document.activeElement); dead = true; off(); root.remove(); const it = table(all); ctx.became?.(it); if (at) it.focus(); },
    // You left before the Studio had them: they go into the archive all the same.
    destroy() {
      if (dead) return under ? under.destroy() : null; dead = true; handing = false; off(); root.remove(); const last = text.value; if (!going) return null;
      return making.then(async (r) => { made ||= r.manuscript; const closed = await under?.destroy(); if (!last.trim()) return closed; const url = '/api/manuscripts/' + encodeURIComponent(made.id) + '/draft', got = await ctx.api('GET', url), k = nn(got.manuscript.chapters[0]?.n ?? 1), rev = got.texts[k]?.rev;
        await ctx.api('PUT', url, { base: rev ? { [k]: rev } : {}, order: [{ n: Number(k), title: '' }], texts: { [k]: last.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n\n') + '\n' } }); ctx.store.set(WORDS, null); await ctx.made?.(made); return true; }).catch(() => false);   // then they are kept here
    } };
}
