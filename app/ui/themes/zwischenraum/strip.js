// The contents of a book in the Reader: under the name of each chapter lies its strip of film, as on a contact sheet. The
// longest chapter fills the width of the list and the others have as many frames as they are long. The frames are
// developed as far as you have come, and red where you marked something. It lies in the room below the name and is not read out.
import * as kit from '../../js/theme-kit.js';

const long = (t) => t.chars || (t.words || 0) * 6;
/** Where in its chapter each of your marks stands, 0 to 1: by the letters before it, or by the number of its paragraph while the words are not here. One whose paragraph is not known has no place. */
function marks(t) {
  const blocks = t._blocksLoaded === false ? [] : t.blocks || [], size = (b) => (b.text || '').length || 1, all = blocks.reduce((n, b) => n + size(b), 0);
  return (kit.A.annotationsOn(t.id) || []).filter((a) => a.quote || a.note).map((a) => {
    let before = 0; for (const b of blocks) { if (b.id === a.target) return (before + Math.min(size(b), a.start || 0)) / all; before += size(b); }
    const n = !blocks.length && Number(/:(\d+)$/.exec(a.target || '')?.[1]); return n && n <= t.blockCount ? (n - 0.5) / t.blockCount : null;
  }).filter((x) => x != null);
}

function strips(list) {
  const rows = [...list.querySelectorAll('.pp-row.chapter')], first = rows.length && kit.A.get(rows[0]._place?.textId), work = first && kit.A.get(first.workId); if (!work) return;
  const book = (work.anchorTexts?.length ? work.anchorTexts.map((id) => kit.A.get(id)) : kit.A.texts.filter((t) => t.workId === work.id)).filter(Boolean), most = Math.max(...book.map(long)), all = book.reduce((n, t) => n + long(t), 0); if (!most) return;
  const starts = new Map(); let sum = 0; for (const t of book) { starts.set(t.id, sum); sum += long(t); }
  const here = starts.get(list.querySelector('.pp-row.here')?._place?.textId), come = (Number(list.closest('.reading-host')?.querySelector('.read-thread')?.style.getPropertyValue('--at')) || 0) * all, look = getComputedStyle(rows[0]), room = list.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight), u = kit.scale, each = 7 * u, step = 8.7 * u, high = 5 * u, full = Math.max(1, Math.floor((room + step - each) / step));
  for (const row of rows) {
    const t = kit.A.get(row._place.textId); row.querySelector('.z-strip')?.remove(); if (!t || !starts.has(t.id)) continue;
    const n = Math.max(1, Math.round(long(t) / most * full)), from = starts.get(t.id), read = (from < here ? 1 : from > here ? 0 : Math.max(0, Math.min(1, (come - from) / Math.max(1, long(t))))) * n, red = new Set(marks(t).map((x) => Math.min(n - 1, Math.floor(x * n)))), svg = kit.shape('svg', { class: 'z-strip', width: n * step, height: high, 'aria-hidden': 'true' });
    const frames = (cls, list) => list.length && svg.append(kit.shape('path', { class: cls, d: list.map(([i, part]) => `M${(i * step).toFixed(1)} 0h${(each * part).toFixed(1)}v${high}h${(-each * part).toFixed(1)}z`).join('') })), all = Array.from({ length: n }, (_, i) => i);
    svg.dataset.frames = n; svg.dataset.read = read.toFixed(3); svg.dataset.red = [...red].sort((x, y) => x - y).join(' ');
    frames('z-latent', all.map((i) => [i, 1])); frames('z-seen', all.filter((i) => read > i && !red.has(i)).map((i) => [i, Math.min(1, read - i)])); frames('z-red', [...red].map((i) => [i, 1])); row.append(svg);
  }
}

const watched = new WeakMap(); // a list, and what draws its strips
/** Lays the strips into a panel that has just been opened, and again whenever its list is another. */
export function strip(panel) {
  const list = panel.querySelector('.pp-list'); if (!list) return; if (watched.has(list)) { watched.get(list)(); return; } let wide = 0;
  const draw = () => { if (kit.state.theme !== 'zwischenraum' || !list.clientWidth) return; wide = list.clientWidth; strips(list); }; watched.set(list, draw);
  new MutationObserver(draw).observe(list, { childList: true }); new ResizeObserver(() => { if (list.clientWidth !== wide) draw(); }).observe(list); draw();
}
