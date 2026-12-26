/* The pictures of a folder lie on its page as prints, the newest first, in rows of one height; its other files stand there by name. */
import { h, picture } from '../dom.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i,
  MANY = 60, // so many at a time
  shapes = new Map(), // path → how wide it is for its height: drawn again, a page has its shape at once
  come = new Map(); // folder → how many of them you had come to
const nameOf = f => f.path.split('/').pop();

function print(f, href, near) {
  const a = h('a', { class: 'fp-print', href, title: nameOf(f), 'aria-label': nameOf(f) }),
    shape = r => a.style.setProperty('--r', r.toFixed(3));
  shape(shapes.get(f.path) || 1);
  a.come = () =>
    a.replaceChildren(
      picture('/api/notes/raw?path=' + encodeURIComponent(f.path), {
        onload: e => {
          const r = Math.min(3, Math.max(0.4, e.target.naturalWidth / e.target.naturalHeight || 1));
          shapes.set(f.path, r);
          shape(r);
        },
        onerror: () => (a.classList.add('lost'), a.replaceChildren(nameOf(f))),
      }),
    );
  near.observe(a);
  return a;
}

/** What lies in a folder besides its notes. to(path) is where one opens. -> what stands on its page */
export function besides(P, files, to) {
  const mine = files.filter(f => PICTURE.test(f.path)).sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0)),
    others = files.filter(f => !PICTURE.test(f.path));
  const near = new IntersectionObserver(
    seen => {
      for (const x of seen) if (x.isIntersecting) near.unobserve(x.target), x.target.come();
    },
    { scrollMargin: '300px' },
  );
  if (P.prints) P.prints.disconnect();
  else P.stop.push(() => P.prints.disconnect());
  P.prints = near; // the page before this one is taken off
  const some = (from, till) => mine.slice(from, till).map(f => print(f, to(f.path), near)),
    first = Math.max(MANY, come.get(P.folder) || 0),
    sheet = h('div', { class: 'fp-prints' }, some(0, first));
  let there = Math.min(first, mine.length);
  const label = () => `${(mine.length - there).toLocaleString()} more`,
    more = h(
      'button',
      {
        type: 'button',
        class: 'mbt',
        onclick: () => {
          const next = some(there, there + MANY);
          there += next.length;
          come.set(P.folder, there);
          sheet.append(...next);
          if (there < mine.length) more.textContent = label();
          else more.remove();
          next[0].focus({ preventScroll: true });
        },
      },
      label(),
    );
  return [
    others.length ? h('div', { class: 'fp-files' }, others.map(f => h('a', { class: 'fp-file', href: to(f.path) }, nameOf(f).replace(/\.(canvas|base)$/i, '')))) : null,
    mine.length ? sheet : null,
    there < mine.length ? more : null,
  ].filter(Boolean);
}
