/* The face of somebody you have a note on: the picture in it, or a medallion with their letter. */
import { h, picture } from '../dom.js';

/** file: the path of the picture in your notes, or null. */
export function face(name, file) {
  const drawn = () => h('span', { class: 'cs-plate', 'aria-hidden': 'true', html: engraved(name) });
  if (!file) return drawn();
  const plate = h('span', { class: 'cs-plate' });
  // Fetched when it comes near: they can be many, and large.
  const near = new IntersectionObserver(([x]) => {
    if (!x.isIntersecting) return;
    near.disconnect();
    plate.append(picture('/api/notes/raw?path=' + encodeURIComponent(file), { decoding: 'async', onerror: () => plate.replaceWith(drawn()) }));
  }, { rootMargin: '600px', scrollMargin: '600px' });
  near.observe(plate);
  return plate;
}

/** The first letter by which someone is called. */
const letterOf = name => {
  const called = name.replace(/^(?:the|an?)\s+(?=\S)/i, ''),
    at = called.search(/[\p{L}\p{N}]/u);
  return at < 0 ? '' : [...new Intl.Segmenter().segment(called.slice(at))][0].segment.toLocaleUpperCase();
};
const escaped = s => s.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`);
/** A medallion with that letter, in lines like those of an engraving. The same name is always drawn alike. */
export function engraved(name) {
  let k = 2166136261;
  for (const c of name) k = Math.imul(k ^ c.codePointAt(0), 16777619) >>> 0;
  const of = n => ((k = Math.imul(k ^ (k >>> 15), 2246822519) >>> 0) / 4294967296) * n,
    [W, H, x0, y0, rx, ry] = [90, 120, 45, 60, 27, 36],
    r = n => Math.round(n * 10) / 10,
    out = [],
    kind = Math.floor(of(3));
  if (kind === 0) {
    // Lines like water, which leave the medallion free.
    const long = 16 + of(16), high = 1.2 + of(2), lean = of(6), step = 5;
    for (let y = -4; y < H + 4; y += 2.6) {
      let pen = false, d = '';
      for (let x = 0; x <= W; x += step / 2) {
        const at = y + high * Math.sin(x / (long / 6.3) + lean + y / 40);
        if (((x - x0) / (rx + 2)) ** 2 + ((at - y0) / (ry + 2)) ** 2 < 1) pen = false;
        else (d += (pen ? 'L' : 'M') + r(x) + ' ' + r(at)), (pen = true);
      }
      out.push(d);
    }
  } else if (kind === 1) {
    const many = 72 + 12 * Math.floor(of(4));
    for (let i = 0; i < many; i++) {
      const a = (i / many) * 2 * Math.PI, far = i % 2 ? 1.25 + of(0.2) : 3.4;
      out.push(`M${r(x0 + (rx + 2.5) * Math.cos(a))} ${r(y0 + (ry + 2.5) * Math.sin(a))}L${r(x0 + rx * far * Math.cos(a))} ${r(y0 + ry * far * Math.sin(a))}`);
    }
  } else {
    const turns = 6 + Math.floor(of(7)), deep = 0.03 + of(0.05), lean = of(6);
    for (let g = 1.12; g < 3.2; g += 0.085) {
      let d = '';
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * 2 * Math.PI, far = g * (1 + deep * Math.min(g - 1, 0.7) * 2 * Math.cos(turns * a + lean));
        d += (i ? 'L' : 'M') + r(x0 + rx * far * Math.cos(a)) + ' ' + r(y0 + ry * far * Math.sin(a));
      }
      out.push(d + 'Z');
    }
  }
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><path d="${out.join('')}"/><ellipse cx="${x0}" cy="${y0}" rx="${rx}" ry="${ry}"/><ellipse cx="${x0}" cy="${y0}" rx="${rx - 2}" ry="${ry - 2}"/><text x="${x0}" y="${y0}" dy=".34em">${escaped(letterOf(name))}</text></svg>`;
}
