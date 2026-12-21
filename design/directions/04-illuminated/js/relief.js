/* Mordant — relief.js
   Display lettering that is itself relief-printed. Every h1 is set in type, then printed: the ink sits on
   the raised face of each letter and is squeezed out to its edges, so the rim prints darker than the
   face; the face is a little starved and speckled where the ink did not take; a faint halo of squeeze
   lies just outside; and the letter is pressed into the sheet, so the paper beside it catches light
   on one side and shadow on the other. The words stay in the DOM (selectable, read aloud); the canvas
   is only the impression. Ink comes from --rl-ink, so night and day print with their own inks.
*/
(function () {
  const MX = (window.MX = window.MX || {});
  const SEL = 'h1, #key h2';
  let noise = null;
  function speckle() {
    if (noise) return noise;
    const n = 192, c = document.createElement('canvas'); c.width = c.height = n;
    const x = c.getContext('2d'), d = x.createImageData(n, n);
    let s = 1234567;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let i = 0; i < n * n; i++) { const v = rnd(); d.data[i * 4 + 3] = v > 0.86 ? 255 * (v - 0.86) / 0.14 : 0; }
    x.putImageData(d, 0, 0); noise = c; return c;
  }
  function tinted(src, col, W, H) {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = col; x.fillRect(0, 0, W, H); return c;
  }
  function words(el, r0) {
    const out = [], walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      const re = /\S+/g; let m; const font = getComputedStyle(n.parentElement).font;
      while ((m = re.exec(n.data))) {
        const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
        const rs = rg.getClientRects(); if (!rs.length) continue;
        out.push({ s: m[0], x: rs[0].left - r0.left, y: rs[0].top - r0.top, font });
      }
    }
    return out;
  }
  MX.relief = function (el) {
    if (!el || !el.isConnected) return;
    const old = el.querySelector(':scope > canvas.rl-cv'); if (old) old.remove();
    el.classList.remove('rl');
    const r0 = el.getBoundingClientRect(); if (!r0.width || !r0.height) return;
    const cs = getComputedStyle(el), ink = (cs.getPropertyValue('--rl-ink') || cs.color).trim() || '#1f1b17';
    const night = document.body.classList.contains('night');
    const ws = words(el, r0); if (!ws.length) return;
    const fs = parseFloat(cs.fontSize) || 40, pad = Math.ceil(fs * 0.35), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.ceil((r0.width + pad * 2) * dpr), H = Math.ceil((r0.height + pad * 2) * dpr);
    const M = document.createElement('canvas'); M.width = W; M.height = H; const mx = M.getContext('2d');
    mx.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr); mx.fillStyle = '#000'; mx.textBaseline = 'alphabetic';
    const e = Math.max(0.7, fs * 0.022);
    for (const w of ws) { mx.font = w.font; const asc = mx.measureText(w.s).fontBoundingBoxAscent || fs * 0.8; w.b = w.y + asc; mx.fillText(w.s, w.x, w.b); }
    // the eroded face (where the ink is not squeezed)
    const E = document.createElement('canvas'); E.width = W; E.height = H; const ex = E.getContext('2d');
    ex.drawImage(M, 0, 0); ex.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr); ex.globalCompositeOperation = 'destination-out';
    ex.lineWidth = e * 2; ex.lineJoin = 'round'; ex.strokeStyle = '#000';
    for (const w of ws) { ex.font = w.font; ex.strokeText(w.s, w.x, w.b); }
    const cv = document.createElement('canvas'); cv.className = 'rl-cv'; cv.width = W; cv.height = H; cv.setAttribute('aria-hidden', 'true');
    Object.assign(cv.style, { position: 'absolute', left: -pad + 'px', top: -pad + 'px', width: W / dpr + 'px', height: H / dpr + 'px', pointerEvents: 'none' });
    const x = cv.getContext('2d');
    // 1. the bite into the sheet: a lit lip below-right, a shadow above-left
    x.globalAlpha = night ? 0.5 : 0.85; x.drawImage(tinted(M, night ? '#000' : '#ffffff', W, H), 1.3 * dpr, 1.5 * dpr);
    x.globalAlpha = night ? 0.25 : 0.12; x.drawImage(tinted(M, night ? '#000' : '#5a4a3a', W, H), -0.9 * dpr, -1 * dpr);
    // 2. squeeze: a soft halo of ink pressed just past the edge
    x.globalAlpha = 0.2; x.save(); x.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr); x.strokeStyle = ink; x.lineWidth = e * 1.6; x.lineJoin = 'round';
    for (const w of ws) { x.font = w.font; x.strokeText(w.s, w.x + 0.2, w.b + 0.2); } x.restore();
    // 3. the face: ink a little starved, speckled where it did not take
    const face = tinted(E, ink, W, H), fx = face.getContext('2d');
    fx.globalCompositeOperation = 'destination-out'; fx.fillStyle = fx.createPattern(speckle(), 'repeat');
    fx.save(); fx.scale(dpr * 0.75, dpr * 0.75); fx.globalAlpha = 0.75; fx.fillRect(0, 0, W * 2, H * 2); fx.restore();
    x.globalAlpha = 0.82; x.drawImage(face, 0, 0);
    // 4. the rim: where the ink was squeezed to the edge of the raised letter, full strength
    const rim = tinted(M, ink, W, H), rx = rim.getContext('2d'); rx.globalCompositeOperation = 'destination-out'; rx.drawImage(E, 0, 0);
    x.globalAlpha = 1; x.drawImage(rim, 0, 0); x.globalAlpha = 0.35; x.drawImage(rim, 0, 0);
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.append(cv); el.classList.add('rl'); el.dataset.rl = el.textContent + '|' + Math.round(r0.width) + '|' + (night ? 1 : 0);
  };
  let q = 0;
  MX.reliefAll = function (force) {
    const night = document.body.classList.contains('night') ? 1 : 0;
    for (const el of document.querySelectorAll(SEL)) {
      const w = Math.round(el.getBoundingClientRect().width);
      if (force || el.dataset.rl !== el.textContent + '|' + w + '|' + night) MX.relief(el);
    }
  };
  const schedule = () => { if (q) return; q = requestAnimationFrame(() => { q = 0; MX.reliefAll(); }); };
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if ([...m.addedNodes].some((n) => n.nodeType === 1 && !n.classList.contains('rl-cv') && (n.matches(SEL) || n.querySelector(SEL)))) { schedule(); return; }
    }
  });
  const mo2 = new MutationObserver(schedule);
  const start = () => { mo.observe(document.body, { childList: true, subtree: true }); mo2.observe(document.body, { attributes: true, attributeFilter: ['class'] }); schedule(); window.addEventListener('resize', schedule); document.addEventListener('transitionend', (e) => { if (e.target.querySelector && e.target.querySelector(SEL)) schedule(); }); document.fonts && document.fonts.ready.then(schedule); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
