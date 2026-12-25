// The pencil globe by itself, over the library, whole and in parts.
export default async ({ page, shot }) => {
  const put = how => page.evaluate(async how => {
    const { sketch, booksOf } = await import('/ui/js/mind/graph-sketch.js'), { A } = await import('/ui/js/archive.js');
    document.querySelector('#try')?.remove();
    const s = sketch(how.graph || 'planet', booksOf(A), 1280, 736);
    if (how.no) s.querySelectorAll(how.no).forEach(e => e.remove());
    if (how.flat) s.querySelectorAll('g[opacity]').forEach(e => e.removeAttribute('opacity'));
    const d = document.createElement('div'); d.id = 'try'; d.style.cssText = 'position:fixed;inset:64px 0 0 0;z-index:9999;background:#0f0c0a;color:#c9b99c;' + (how.css || ''); d.append(s); document.body.append(d);
    if (how.op) s.style.opacity = how.op;
  }, how);
  for (const [name, how] of Object.entries({ whole: {}, 'no-ellipse': { no: 'ellipse' }, 'no-names': { no: 'text' }, flat: { flat: true, op: '1' }, layer: { css: 'will-change:transform' }, isles: { graph: 'pixelfield' } })) { await put(how); await page.waitForTimeout(120); await shot(name); }
};
