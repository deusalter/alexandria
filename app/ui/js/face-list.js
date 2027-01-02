import { h, looks } from './dom.js';
import { handLine, handMark } from './whole.js';
import { choose, chosenFace, families, family, names, own, titleOf, voices } from './typefaces.js';

const button = (label, onclick, attrs) => h('button', { type: 'button', onclick, ...attrs }, label);
const classic = 'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';
const ABBREV = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Ch|Vol|Rev|Gen|Col|Capt|Lt|Sgt|vs|etc|e\.g|i\.e|[A-Z])\.$/;
const SENT_END = /(?:[.!?]["'”’»)\]]*(?=\s+\S|$)|[。！？]["'”’»)」』】]*)/gu;

/** First non-empty line or sentence alone, cut only on whole words so verse and prose samples never run on. */
export function sampleLine(raw, max = 120) {
  const first = (String(raw || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || classic).replace(/[ \t]+/g, ' ');
  let line = first;
  for (const m of first.matchAll(SENT_END)) {
    const end = m.index + m[0].length;
    const min = /[。！？]/.test(m[0]) ? 6 : 24;
    if (end < min) continue;
    if (/[.!?]/.test(m[0]) && ABBREV.test(first.slice(0, m.index + 1))) continue;
    if (m[0][0] === '.' && first[m.index - 1] === '.' && /^\s+[a-z]/.test(first.slice(end))) continue;
    line = first.slice(0, end);
    break;
  }
  if (line.length <= max) return line;
  const cut = line.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space >= max / 2 ? cut.slice(0, space) : line.slice(0, max)).trimEnd();
}

export function faceList({ store, voice, book, words, size, host, before, preview, done, picked, called }) {
  const styled = looks('faces');
  const settings = !preview, heading = voices[voice];
  let one = book && store.get('face.book.' + book, null) != null, closed = false, local = false, busy = false;
  const scope = () => one ? book : null, selected = () => chosenFace(store, voice, scope());
  const rule = h('div', { class: 'faces-rule' }), rows = h('div', { class: 'faces-rows' });
  const error = h('span', { role: 'status' }), field = h('input', { placeholder: 'Find a face', 'aria-label': 'Find a face', autocomplete: 'off' });
  const file = h('input', { type: 'file', hidden: true, accept: '.otf,.ttf,.woff,.woff2', onchange: () => { add(file.files[0]); file.value = ''; } });
  const foot = h('div', { class: 'faces-foot' });
  const head = h('div', { class: 'faces-head' }, h('strong', null, called || heading));
  const el = h('section', { class: 'faces even', 'aria-label': heading + ' face' }, head, rule, rows, foot, error, file);
  el.dataset.voice = voice;
  if (before) before.before(el); else host.append(el);
  if (size) el.style.setProperty('--sample', size + 'px');
  const sample = sampleLine(words);
  let last;
  function tryFace(id, face) {
    if (closed || last === (face || id)) return;
    last = face || id;
    if (preview) preview(id, face?.family || family(id));
    else if (voice === 'interface') names(store, undefined, id, face?.family);
  }
  function close(keep = false, destroy = false) {
    if (closed) return;
    closed = true;
    el.remove();
    if (voice === 'interface') names(store);
    if (!destroy) done(keep);
  }
  async function pick(id, face) {
    if (busy || closed) return;
    busy = true;
    try {
      if (face) id = await (await import('./private-face.js')).save(face);
      if (closed) return;
      if (book && !one) store.set('face.book.' + book, null);
      choose(store, voice, scope(), id, face);
      if (picked) { picked(); back(); }
      else close(true);
    } catch { error.textContent = 'Could not keep this face.'; }
    finally { busy = false; }
  }
  function row(id, face) {
    const name = face?.name || titleOf(id), yes = !face && id === selected();
    const marker = yes ? h('i', { 'aria-hidden': 'true' }) : null;
    const look = () => tryFace(id, face);
    const option = button([marker, h('span', null, name), h('b', { dir: 'auto', 'aria-hidden': 'true' }, sample)], () => pick(id, face), {
      class: 'face-option', 'aria-pressed': String(yes), onpointerenter: look, onfocus: look,
      style: { '--cut': face?.family || family(id) || 'var(--original)' },
    });
    if (marker) requestAnimationFrame(() => { if (!closed && marker.isConnected) handMark(marker, 19); });
    return option;
  }
  function focus() { (rows.querySelector('[aria-pressed=true]') || rows.firstChild)?.focus({ preventScroll: true }); }
  // The list stays where it was read: a row that came under a resting pointer would be tried on the page.
  const back = () => { const at = local ? 0 : rows.scrollTop; draw(); rows.scrollTop = at; focus(); };
  function draw() {
    local = false; error.textContent = '';
    const id = selected();
    rows.replaceChildren(...['', ...families, ...(own(id) && family(id) ? [id] : [])].map(k => row(k)));
    rows.scrollTop = 0;
    foot.replaceChildren(button('On this computer', computer), settings && button('Back', () => close()) || '');
    const choices = [];
    if (book) for (const [label, value] of [['This book', true], ['Every book', false]]) {
      choices.push(button(label, () => { one = value; back(); }, { 'aria-pressed': String(!!one === value) }));
    }
    head.replaceChildren(head.firstChild, ...choices);
    styled.then(() => { if (!closed) requestAnimationFrame(() => { if (!closed && rule.isConnected) handLine(rule, heading, { under: choices.filter(b => b.ariaPressed === 'true') }); }); });
  }
  async function computer() {
    local = true;
    rows.replaceChildren();
    field.value = ''; field.oninput = null;
    foot.replaceChildren(button('Add a font', () => file.click()), button('Back', back));
    head.replaceChildren(head.firstChild, field); field.focus();
    error.textContent = '';
    try {
      const available = await (await import('./private-face.js')).localFamilies();
      if (!local || closed) return;
      field.oninput = () => {
        const q = field.value.trim().toLowerCase();
        const found = available.filter(f => f.name.toLowerCase().includes(q));
        rows.replaceChildren();
        let count = 0;
        const more = () => {
          rows.querySelector('.faces-more')?.remove();
          const batch = found.slice(count, count + 24).map(face => row(null, face));
          rows.append(...batch);
          if (count) batch[0]?.focus();
          count += 24;
          if (count < found.length) rows.append(button('More', more, { class: 'faces-more' }));
        };
        more(); rows.scrollTop = 0;
        error.textContent = found.length ? '' : 'No matching faces.';
      };
      field.oninput();
    } catch { if (local && !closed) error.textContent = 'Installed faces are unavailable. You can add a font file.'; }
  }
  async function add(f) {
    if (!f) return;
    try { await pick(null, await (await import('./private-face.js')).dropped(f)); }
    catch { error.textContent = 'Choose a valid font file up to 16 MB.'; }
  }
  el.addEventListener('dragover', e => e.preventDefault());
  el.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files[0]); });
  el.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (local) back(); else close(); return; }
    if (e.target === field && e.key === 'Enter') { e.preventDefault(); rows.firstChild?.click(); return; }
    if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key) || (e.target === field && !e.key.startsWith('Arrow'))) return;
    e.preventDefault(); e.stopPropagation();
    const buttons = [...rows.children], i = buttons.indexOf(e.target);
    if (local && i === 0 && e.key === 'ArrowUp') return field.focus();
    const n = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: buttons.length - 1 }[e.key];
    buttons[Math.max(0, Math.min(n, buttons.length - 1))]?.focus();
  });
  const restore = () => tryFace(picked ? chosenFace(store, voice, book) : selected());
  el.addEventListener('pointerleave', restore);
  rows.addEventListener('focusout', e => { if (!busy && !rows.contains(e.relatedTarget)) restore(); });
  draw(); if (!picked) focus();
  return { el, close: () => close(), destroy: () => close(false, true) };
}
