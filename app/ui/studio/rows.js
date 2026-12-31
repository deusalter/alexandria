// The rows of a list that is drawn again while you go through it. One that says what it said stays the same element, so
// that a screen reader has nothing to say twice. Rows are known by their id; fresh: the rows as they are now, in order.
export function lay(list, fresh) {
  const had = new Map([...list.children].filter((el) => el.id).map((el) => [el.id, el]));
  const rows = fresh.map((el) => {
    const was = el.id && had.get(el.id);
    if (!was || was === el || was.textContent !== el.textContent || was.ariaLabel !== el.ariaLabel || was.ariaChecked !== el.ariaChecked) return el;
    if (was.innerHTML !== el.innerHTML) was.replaceChildren(...el.childNodes);   // the same words, set otherwise
    was.className = el.className; was._r = el._r; if (el._r) { el._r.el = was; if ('editBtn' in el._r) el._r.editBtn = was.querySelector('.pp-more'); } return was;
  });
  for (const el of [...list.children]) if (!rows.includes(el)) el.remove();
  rows.forEach((el, i) => { if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null); });
}
// Which one is chosen: only what changes is touched.
export function mark(rows, on) { rows.forEach((r, i) => { const yes = String(i === on); if (r.el.getAttribute('aria-selected') !== yes) r.el.setAttribute('aria-selected', yes); }); }
