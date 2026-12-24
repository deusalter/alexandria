/* A picture of a graph as it stands in its window: its drawing, and the names over it. An agent looks at one to see what it
   has made, and you leaf through them. Nothing leaves the page here: it gives a file to whoever asked. */

const fonts = new Map(); // address → the same as a data: address, for a picture loads nothing
async function inlined(url) {
  if (!fonts.has(url))
    fonts.set(
      url,
      fetch(url)
        .then(r => (r.ok ? r.blob() : Promise.reject(new Error(url))))
        .then(
          blob =>
            new Promise((done, no) => {
              const reader = new FileReader();
              reader.onload = () => done(reader.result);
              reader.onerror = no;
              reader.readAsDataURL(blob);
            }),
        )
        .catch(() => null),
    );
  return fonts.get(url);
}
/** The typefaces these families are written in, as rules that hold them whole. */
async function faces(families) {
  const rules = [...document.styleSheets].flatMap(s => {
    try {
      return [...s.cssRules].map(r => [r, s.href || location.href]);
    } catch {
      return []; // not a sheet of ours
    }
  });
  const used = rules.filter(
    ([r]) => r instanceof CSSFontFaceRule && families.has(r.style.getPropertyValue('font-family').replace(/["']/g, '')),
  );
  const written = await Promise.all(
    used.map(async ([r, from]) => {
      const url = /url\(["']?([^"')]+)/.exec(r.style.getPropertyValue('src'))?.[1],
        data = url && (url.startsWith('data:') ? url : await inlined(new URL(url, from).href));
      if (!data) return '';
      const said = ['font-family', 'font-weight', 'font-style', 'font-stretch', 'unicode-range']
        .map(k => [k, r.style.getPropertyValue(k)])
        .filter(([, v]) => v);
      return `@font-face{${said.map(([k, v]) => `${k}:${v}`).join(';')};src:url(${data})}`;
    }),
  );
  return written.join('');
}

const NAMES = '#labels, #captions, #names, #years'; // where the graphs write; a card or a page that is open is not in the picture
const PATIENCE = 20_000; // a window that is hidden draws nothing
const SKIP = new Set(['CANVAS', 'SCRIPT', 'STYLE', 'LINK', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'INPUT', 'BUTTON']);
/** What is written over the drawing, as it looks now: a copy with every style on it. */
function copyOf(el, families) {
  if (SKIP.has(el.tagName) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const style = getComputedStyle(el),
    copy = el.cloneNode(false);
  for (const { name } of [...copy.attributes]) if (/^on|^(id|class|style|href|src)$/i.test(name)) copy.removeAttribute(name);
  let said = '';
  for (const k of style) said += `${k}:${style.getPropertyValue(k)};`;
  copy.setAttribute('style', said + 'animation:none;transition:none;');
  let some = style.backgroundImage !== 'none' || !/^rgba\(.*, 0\)$/.test(style.backgroundColor) || el instanceof SVGElement;
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE && n.data.trim()) {
      style.fontFamily.split(',').forEach(f => families.add(f.trim().replace(/["']/g, '')));
      some = true;
      copy.append(n.data);
    } else if (n.nodeType === Node.TEXT_NODE) copy.append(n.data);
    else if (n.nodeType === Node.ELEMENT_NODE) {
      const inner = copyOf(n, families);
      if (!inner) continue;
      copy.append(inner);
      some = true;
    }
  }
  return some ? copy : null;
}
async function written(copies, families, width, height) {
  if (!copies.length) return null;
  const text = copies.map(c => new XMLSerializer().serializeToString(c)).join('');
  const image = new Image();
  image.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${innerWidth} ${innerHeight}"><style>${await faces(families)}</style><foreignObject width="${innerWidth}" height="${innerHeight}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${innerWidth}px;height:${innerHeight}px;overflow:hidden">${text}</div></foreignObject></svg>`,
    );
  await image.decode();
  return image;
}

/** The picture, as a JPEG so many pixels wide. names: false leaves out everything that is written. after(fn) of the
    scheduler (rest.js) runs when a picture has just been drawn: only then can the drawing be read. */
export function pictureOf(sched, { width = 1600, names = true, quality = 0.86 } = {}) {
  return new Promise((done, no) => {
    const late = setTimeout(() => no(new Error('The picture could not be made.')), PATIENCE);
    sched.after(() => {
      clearTimeout(late);
      const k = width / innerWidth,
        out = document.createElement('canvas');
      out.width = width;
      out.height = Math.round(innerHeight * k);
      const c = out.getContext('2d'),
        families = new Set();
      for (const layer of document.querySelectorAll('canvas')) {
        const r = layer.getBoundingClientRect(),
          whole = r.width > innerWidth * 0.9 && r.height > innerHeight * 0.9;
        if (!whole || !layer.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (!names && layer.id !== 'gl') continue;
        c.globalAlpha = Number(getComputedStyle(layer).opacity);
        c.drawImage(layer, r.left * k, r.top * k, r.width * k, r.height * k);
      }
      c.globalAlpha = 1;
      const copies = names ? [...document.querySelectorAll(NAMES)].map(el => copyOf(el, families)).filter(Boolean) : [];
      written(copies, families, out.width, out.height)
        .then(image => image && c.drawImage(image, 0, 0, out.width, out.height))
        .then(() => out.toBlob(blob => (blob ? done(blob) : no(new Error('The picture could not be made.'))), 'image/jpeg', quality))
        .catch(no);
    });
  });
}
