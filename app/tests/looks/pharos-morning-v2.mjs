// 1920x1080 stills for the Morning & One Page design (Wish: 1):
//   1. pharos-sunrise.png         — the sun just over the edge of the sea (same Pharos tower & horizon)
//   2. pharos-morning-library.png — the real Library of frame/library-journal with Moby-Dick begun and marked
//   3. pharos-one-page.png        — "Make it yours" with 6 real live windows into 6 themes
export default async ({ page, shot }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });

  // ── 0. Seed Moby-Dick reading state + real Station 1 mark in the live archive ──
  await page.evaluate(async () => {
    const { A, api, refresh } = await import('/ui/js/archive.js');
    const { store } = await import('/ui/js/store.js');
    const moby = A.works.find(w => /moby/i.test(w.title || w.id));
    const walden = A.works.find(w => /walden/i.test(w.title || w.id));
    const dante = A.works.find(w => /divine|inferno/i.test(w.title || w.id));
    if (moby) {
      const ch = (moby.toc || []).find(c => /loomings/i.test(c.title || '')) || (moby.toc || [])[0];
      if (ch) {
        store.set('place.' + moby.id, { book: 0.14, textId: ch.textId });
        try {
          const text = await api('GET', '/api/texts/' + encodeURIComponent(ch.textId));
          const blk = (text.blocks || []).find(b => /Some years ago/i.test(b.text || '')) || (text.blocks || [])[0];
          const quote = 'Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';
          await api('POST', '/api/annotations', {
            workId: moby.id,
            textId: ch.textId,
            block: blk ? blk.id : undefined,
            quote,
            kind: 'highlight',
            note: '',
          });
        } catch {}
      }
      store.set('libSel', moby.id);
    }
    store.set('libSort', 'room');
    await refresh();
    if (moby) store.set('libSel', moby.id);
    (await import('/ui/js/router.js')).redraw();
  });

  await page.waitForSelector('.page.library .shelf', { timeout: 8000 });
  // Ensure Moby-Dick is selected so the real Library foot displays its mark
  await page.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    const moby = A.works.find(w => /moby/i.test(w.title || w.id));
    if (moby) {
      const btn = document.getElementById('book-' + moby.id);
      if (btn) btn.click();
    }
  });
  await page.waitForSelector('.lib-thread svg', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(950);

  // ── 1. Capture the REAL Library (frame/library-journal) in Mordant day ──
  await shot('pharos-morning-library');

  // ── 2. Capture 6 REAL live theme windows at 1280x800 (pure shelf art, no clipped chrome) ──
  await page.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    const { store } = await import('/ui/js/store.js');
    const walden = A.works.find(w => /walden/i.test(w.title || w.id));
    const dante = A.works.find(w => /divine|inferno/i.test(w.title || w.id));
    if (walden?.toc?.[0]) store.set('place.' + walden.id, { book: 0.42, textId: walden.toc[0].textId });
    if (dante?.toc?.[0]) store.set('place.' + dante.id, { book: 0.64, textId: dante.toc[0].textId });
  });

  const THEME_WINDOWS = [
    { id: 'mordant', name: 'Mordant', light: 'day' },
    { id: 'legenda', name: 'Legenda', light: 'day', showBeasts: true },
    { id: 'tacet', name: 'TACET', light: 'day' },
    { id: 'zwischenraum', name: 'Zwischenraum', light: 'night' },
    { id: 'proof', name: 'Progressive Proof', light: 'day' },
    { id: 'lucubration', name: 'Lucubration', light: 'night' },
  ];

  await page.setViewportSize({ width: 1280, height: 800 });
  const plates = [];
  for (const tw of THEME_WINDOWS) {
    await page.evaluate(async ({ id, light, showBeasts }) => {
      const { A } = await import('/ui/js/archive.js');
      const { userSetTheme, setLight } = await import('/ui/js/themes.js');
      const { redraw } = await import('/ui/js/router.js');
      // For Legenda, let facing books show their hand-drawn bestiary beasts (fish, worm, shell) rather than external cover photos
      if (showBeasts) {
        window.__savedCovers = A.works.map(w => [w.id, w.cover, w.coverPath]);
        for (const w of A.works) { w.cover = null; w.coverPath = null; }
      } else if (window.__savedCovers) {
        for (const [wid, c, cp] of window.__savedCovers) {
          const w = A.works.find(x => x.id === wid);
          if (w) { w.cover = c; w.coverPath = cp; }
        }
        window.__savedCovers = null;
      }
      userSetTheme(id, { quiet: true });
      await new Promise(r => setTimeout(r, 250));
      setLight(light, { transient: true });
      redraw();
    }, tw);
    await page.waitForTimeout(950);
    await page.evaluate(() => {
      const lead = document.querySelector('.page.library .lib-lead');
      const hand = document.querySelector('.page.library .lib-hand');
      if (lead) lead.style.visibility = 'hidden';
      if (hand) hand.style.visibility = 'hidden';
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const clip = await page.evaluate(() => {
      const head = document.querySelector('#head');
      const shelf = document.querySelector('.page.library .shelf');
      const hr = head ? head.getBoundingClientRect() : { bottom: 52 };
      const sr = shelf ? shelf.getBoundingClientRect() : { top: 100, bottom: 560 };
      const y = Math.max(Math.round(hr.bottom) + 8, Math.round(sr.top) - 22);
      const h = Math.min(800 - y, Math.max(440, Math.round(sr.bottom - y) + 32));
      return { x: 0, y, width: 1280, height: h };
    });
    const buf = await page.screenshot({ type: 'png', clip });
    plates.push({ ...tw, src: 'data:image/png;base64,' + buf.toString('base64') });
  }
  await page.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    if (window.__savedCovers) {
      for (const [wid, c, cp] of window.__savedCovers) {
        const w = A.works.find(x => x.id === wid);
        if (w) { w.cover = c; w.coverPath = cp; }
      }
      window.__savedCovers = null;
    }
  });

  // Restore Mordant day at 1920x1080
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(async () => {
    const { userSetTheme, setLight } = await import('/ui/js/themes.js');
    const { redraw } = await import('/ui/js/router.js');
    userSetTheme('mordant', { quiet: true });
    await new Promise(r => setTimeout(r, 200));
    setLight('day', { transient: true });
    redraw();
  });
  await page.waitForTimeout(600);

  // ── 3. Render Still 3: "Make it yours" with the 6 real live theme windows ──
  await page.evaluate((themePlates) => {
    const main = document.getElementById('main');
    main.innerHTML = '';
    const style = document.createElement('style');
    style.id = 'pharos-one-page-style';
    style.textContent = `
      .ph-setup {
        position: relative;
        height: calc(100vh - 54px);
        padding: 24px 96px 32px;
        background:
          radial-gradient(ellipse 68% 58% at 16% 10%, rgba(235, 200, 146, 0.24), transparent 68%),
          radial-gradient(ellipse 52% 44% at 88% 82%, rgba(196, 144, 128, 0.12), transparent 64%),
          var(--ground, #F3EDDD);
        color: var(--ink, #24201C);
        font-family: var(--f-text, 'Newsreader', Georgia, serif);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
      }
      .ph-setup h1 {
        font-family: var(--f-display, 'Newsreader', Georgia, serif);
        font-style: italic;
        font-weight: 400;
        font-size: 42px;
        line-height: 1.08;
        letter-spacing: -0.015em;
        margin: 0 0 18px;
        color: #1F1B17;
      }
      .ph-band {
        display: grid;
        grid-template-columns: 220px 1fr;
        gap: 28px;
        padding: 15px 0;
        border-top: 1px solid rgba(36, 32, 28, 0.14);
        align-items: start;
      }
      .ph-band-label {
        font-style: italic;
        font-size: 20px;
        color: #2B251F;
        padding-top: 3px;
      }
      .ph-sources { display: flex; flex-direction: column; }
      .ph-source-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        padding: 8px 0 10px;
        border-bottom: 1px solid rgba(36, 32, 28, 0.09);
      }
      .ph-source-row:first-child { padding-top: 0; }
      .ph-source-name {
        font-family: var(--f-display, 'Newsreader', Georgia, serif);
        font-style: italic;
        font-size: 25px;
        color: #1F1B17;
      }
      .ph-source-kind {
        margin-left: 12px;
        font-size: 16px;
        color: #6B6155;
      }
      .ph-bring {
        font-size: 17px;
        color: #A93E19;
        text-decoration: underline;
        text-underline-offset: 4px;
        text-decoration-thickness: 1px;
      }
      .ph-other {
        margin-top: 10px;
        font-size: 16px;
        color: #655B50;
        text-decoration: underline;
        text-underline-offset: 4px;
      }
      .ph-agents {
        display: flex;
        align-items: center;
        gap: 44px;
        padding-top: 2px;
      }
      .ph-agent {
        display: inline-flex;
        align-items: center;
        gap: 11px;
        font-size: 20px;
        color: #203A52;
      }
      .ph-box {
        width: 17px;
        height: 17px;
        border: 1.5px solid #4A433B;
        border-radius: 2px;
        background: rgba(255,255,255,0.35);
        display: inline-block;
      }
      .ph-agent small {
        font-size: 15px;
        color: #6B6155;
        margin-left: 2px;
      }
      .ph-looks {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 16px 24px;
      }
      .ph-win {
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .ph-win-view {
        position: relative;
        width: 100%;
        aspect-ratio: 16 / 8.5;
        overflow: hidden;
        background: #1B1815;
        box-shadow: 0 1px 0 rgba(36, 32, 28, 0.14), 0 6px 20px rgba(36, 32, 28, 0.08);
        outline: 1px solid rgba(36, 32, 28, 0.16);
      }
      .ph-win.is-on .ph-win-view {
        outline: 2.5px solid #A93E19;
        outline-offset: 3px;
        box-shadow: 0 8px 26px rgba(169, 62, 25, 0.16);
      }
      .ph-win-view img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 42%;
        display: block;
      }
      .ph-win-name {
        font-size: 18px;
        line-height: 1.2;
        color: #2A241E;
        letter-spacing: 0.005em;
      }
      .ph-win.is-on .ph-win-name {
        color: #A93E19;
        font-weight: 500;
      }
      .ph-foot {
        margin-top: auto;
        padding-top: 22px;
        display: flex;
        justify-content: flex-end;
      }
      .ph-open {
        background: #231E1A;
        color: #F4EFE3;
        border: none;
        padding: 13px 30px;
        font-family: var(--f-text, 'Newsreader', Georgia, serif);
        font-size: 18px;
        letter-spacing: 0.01em;
      }
    `;
    document.head.appendChild(style);

    const wrap = document.createElement('section');
    wrap.className = 'ph-setup';
    wrap.innerHTML = `
      <h1>Make it yours</h1>

      <div class="ph-band">
        <div class="ph-band-label">On this computer</div>
        <div class="ph-sources">
          <div class="ph-source-row">
            <div><span class="ph-source-name">Marrow Sound Vault</span><span class="ph-source-kind">Obsidian</span></div>
            <span class="ph-bring">Bring in</span>
          </div>
          <div class="ph-source-row">
            <div><span class="ph-source-name">Calibre Library</span><span class="ph-source-kind">Calibre</span></div>
            <span class="ph-bring">Bring in</span>
          </div>
          <div><span class="ph-other">Another folder</span></div>
        </div>
      </div>

      <div class="ph-band">
        <div class="ph-band-label">Who may help</div>
        <div class="ph-agents">
          <div class="ph-agent"><span class="ph-box"></span><span>Claude Code</span><small>Installed</small></div>
          <div class="ph-agent"><span class="ph-box"></span><span>Codex</span><small>Installed</small></div>
        </div>
      </div>

      <div class="ph-band">
        <div class="ph-band-label">The look</div>
        <div class="ph-looks">
          ${themePlates.map((p, i) => `
            <div class="ph-win${i === 0 ? ' is-on' : ''}">
              <div class="ph-win-view"><img src="${p.src}" alt="${p.name}"></div>
              <div class="ph-win-name">${p.name}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="ph-foot">
        <button type="button" class="ph-open">Open your library</button>
      </div>
    `;
    main.appendChild(wrap);
  }, plates);

  await page.waitForTimeout(450);
  await shot('pharos-one-page');

  // ── 4. Render Still 1: Sunrise — the sun just over the edge of the sea (EXACT Pharos tower & horizon) ──
  await page.evaluate(() => {
    document.getElementById('pharos-one-page-style')?.remove();
    const head = document.getElementById('head');
    if (head) head.style.display = 'none';
    const orn = document.getElementById('ornament');
    if (orn) orn.style.display = 'none';
    const main = document.getElementById('main');
    main.style.top = '0';
    main.innerHTML = '';

    const W = 1920, H = 1080;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block;';
    main.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    const mix = (a, b, t) => a + (b - a) * t;
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
    const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return s - Math.floor(s); };
    const vnoise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      return mix(mix(hash2(ix, iy), hash2(ix + 1, iy), ux), mix(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), ux), uy);
    };
    const fbm = (x, y) => 0.52 * vnoise(x, y) + 0.28 * vnoise(x * 2.03 + 11.7, y * 2.03 + 4.3) + 0.14 * vnoise(x * 4.1 + 3.1, y * 4.1 + 19.7) + 0.06 * vnoise(x * 8.2 + 7.4, y * 8.2 + 1.9);

    // Exact same geometry as app/ui/js/pharos/scene.js
    const horizonY = Math.round(H * 0.74);
    const s = (H * 0.695) / 788;
    const towerX = Math.round(W * 0.255);
    const quayY = horizonY + 11 * s;
    const baseW = 190 * s, podH = 66 * s, t1H = 382 * s, t2H = 160 * s, t3BaseH = 26 * s, colH = 54 * s, domeH = 44 * s, statueH = 56 * s;
    const podBottom = quayY, podTop = podBottom - podH, t1Top = podTop - t1H, t2Bottom = t1Top - 2 * s, t2Top = t2Bottom - t2H;
    const t3Bottom = t2Top - 2 * s, t3PlinthTop = t3Bottom - t3BaseH, colTop = t3PlinthTop - colH, colR = 29 * s;
    const domeBaseY = colTop - 4 * s, domeTopY = domeBaseY - domeH;
    const fireX = towerX, fireY = t3PlinthTop - 8 * s;

    // Sun just breaking over the horizon to the right of the tower
    const sunX = Math.round(W * 0.645);
    const sunY = horizonY + 10 * s;
    const sunR = 72 * s;

    // ── 1. Watercolour Sunrise Sky (black -> violet -> rose -> gold, painted as damp watercolour washes over laid paper) ──
    const skyCanvas = document.createElement('canvas');
    const sw = 960, sh = Math.ceil(horizonY / 2) + 2;
    skyCanvas.width = sw; skyCanvas.height = sh;
    const sctx = skyCanvas.getContext('2d');
    const img = sctx.createImageData(sw, sh);
    const d = img.data;

    // Colour stops from zenith (u=0) to horizon (u=1)
    const stops = [
      [0.00, [11, 10, 18]],    // deep night indigo-black
      [0.24, [24, 19, 36]],    // pre-dawn night violet
      [0.46, [64, 39, 64]],    // muted plum-violet
      [0.65, [138, 69, 76]],   // dusty madder rose
      [0.80, [206, 118, 86]],  // warm vermilion-apricot
      [0.92, [240, 179, 108]], // molten dawn gold
      [1.00, [249, 224, 166]], // pale sunlit cream-gold paper
    ];
    function skyAt(u) {
      u = clamp(u, 0, 1);
      for (let i = 0; i < stops.length - 1; i++) {
        const [u0, c0] = stops[i], [u1, c1] = stops[i + 1];
        if (u <= u1) {
          const t = smoothstep(u0, u1, u);
          return [mix(c0[0], c1[0], t), mix(c0[1], c1[1], t), mix(c0[2], c1[2], t)];
        }
      }
      return stops[stops.length - 1][1];
    }

    const sxSun = sunX / 2, sySun = sunY / 2;
    for (let py = 0; py < sh; py++) {
      const yFrac = py / sh;
      for (let px = 0; px < sw; px++) {
        // Paper tooth (laid fibres + fine cold-press granulation like Mordant's wash.js)
        const tooth = fbm(px * 0.14, py * 0.14) * 0.65 + vnoise(px * 0.62, py * 0.62) * 0.35;
        const laid = vnoise(px * 0.04, py * 0.95) * 0.5 + 0.5;

        // Watercolour wash warp: organic undulating horizontal washes bleeding downward
        const wx = fbm(px * 0.007 + 2.3, py * 0.011 + 5.1) - 0.5;
        const wy = fbm(px * 0.009 + 14.1, py * 0.008 + 1.7) - 0.5;
        const distSun = Math.hypot((px - sxSun) * 0.62, (py - sySun) * 1.15) / sh;
        const sunLift = Math.exp(-distSun * distSun * 2.6) * 0.28;

        // Soft wash bands with wet-edge pooling
        const uWash = clamp(yFrac + wy * 0.11 + wx * 0.04 + sunLift, 0, 1);
        let [r, g, b] = skyAt(uWash);

        // Two translucent watercolour cloud washes pooling in rose & plum across mid-sky
        const w1 = fbm(px * 0.0065 + wx * 1.8, py * 0.022 + 3.4);
        const band1 = smoothstep(0.32, 0.64, yFrac) * (1 - smoothstep(0.72, 0.96, yFrac));
        const edge1 = smoothstep(0.46, 0.56, w1) * (1 - smoothstep(0.56, 0.68, w1));
        const cloud1 = smoothstep(0.44, 0.72, w1) * band1;
        // Pigment pools subtly darker along wet watercolour edges
        r = mix(r, 176, cloud1 * 0.24) - edge1 * band1 * 18;
        g = mix(g, 88, cloud1 * 0.24) - edge1 * band1 * 14;
        b = mix(b, 84, cloud1 * 0.22) - edge1 * band1 * 10;

        // Lower golden watercolour bloom lifting above the rising sun
        const w2 = fbm(px * 0.009 + 8.2, py * 0.018 + 9.6);
        const goldBloom = Math.exp(-distSun * 2.15) * (0.68 + 0.32 * w2);
        r = mix(r, 255, clamp(goldBloom * 0.56, 0, 0.78));
        g = mix(g, 232, clamp(goldBloom * 0.52, 0, 0.74));
        b = mix(b, 168, clamp(goldBloom * 0.44, 0, 0.66));

        // Mordant damp-paper granulation (strongest where wash thins into rose & gold)
        const granAmt = mix(0.035, 0.075, smoothstep(0.25, 0.95, yFrac));
        const grain = 1 + (tooth - 0.5) * granAmt * 2.2 + (laid - 0.5) * 0.018;
        const idx = (py * sw + px) * 4;
        d[idx] = clamp(Math.round(r * grain), 0, 255);
        d[idx + 1] = clamp(Math.round(g * grain), 0, 255);
        d[idx + 2] = clamp(Math.round(b * grain), 0, 255);
        d[idx + 3] = 255;
      }
    }
    sctx.putImageData(img, 0, 0);
    ctx.drawImage(skyCanvas, 0, 0, W, horizonY + 2);

    // Subtle last fading morning stars high in the black-violet zenith
    for (let i = 0; i < 36; i++) {
      const sx = hash2(i + 1, 91.3) * W;
      const sy = hash2(i + 17, 42.1) * horizonY * 0.38;
      const fade = (1 - sy / (horizonY * 0.42)) * (0.14 + 0.34 * hash2(i, 7.7));
      ctx.fillStyle = `rgba(246, 232, 212, ${fade.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 0.55 + hash2(i, 3.1) * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // ── 2. The Rising Sun — just over the edge of the sea (clipped cleanly at horizonY) ──
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, horizonY);
    ctx.clip();

    // Wide soft atmospheric sunrise veil
    const veil = ctx.createRadialGradient(sunX, horizonY, sunR * 0.4, sunX, horizonY, W * 0.48);
    veil.addColorStop(0, 'rgba(255, 240, 198, 0.72)');
    veil.addColorStop(0.18, 'rgba(252, 204, 128, 0.42)');
    veil.addColorStop(0.45, 'rgba(222, 124, 96, 0.16)');
    veil.addColorStop(1, 'rgba(130, 62, 82, 0)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, horizonY);

    // Luminous sun disc melting seamlessly into its atmospheric corona (no hard outer ring)
    const disc = ctx.createRadialGradient(sunX, sunY - sunR * 0.12, 2, sunX, sunY, sunR * 1.45);
    disc.addColorStop(0, 'rgba(255, 253, 240, 1)');
    disc.addColorStop(0.46, 'rgba(255, 245, 214, 0.96)');
    disc.addColorStop(0.62, 'rgba(255, 224, 158, 0.72)');
    disc.addColorStop(0.80, 'rgba(248, 184, 114, 0.28)');
    disc.addColorStop(1, 'rgba(235, 146, 94, 0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR * 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ── 3. The Sea at Sunrise — deep twilight-indigo water catching a wide broken path of sunrise gold & rose ──
    const seaH = H - horizonY;
    const seaBg = ctx.createLinearGradient(0, horizonY, 0, H);
    seaBg.addColorStop(0, '#1B1622');
    seaBg.addColorStop(0.16, '#14111B');
    seaBg.addColorStop(0.55, '#0D0B13');
    seaBg.addColorStop(1, '#08070B');
    ctx.fillStyle = seaBg;
    ctx.fillRect(0, horizonY, W, seaH);

    // Subtle dawn sky reflection blush along the horizon water
    const hRefl = ctx.createLinearGradient(0, horizonY, 0, horizonY + seaH * 0.55);
    hRefl.addColorStop(0, 'rgba(234, 152, 102, 0.22)');
    hRefl.addColorStop(0.35, 'rgba(136, 72, 86, 0.09)');
    hRefl.addColorStop(1, 'rgba(24, 18, 30, 0)');
    ctx.fillStyle = hRefl;
    ctx.fillRect(0, horizonY, W, seaH * 0.55);

    // Sunlit glow pool on the water surface beneath the sun
    const wGlow = ctx.createRadialGradient(sunX, horizonY + 14, 18, sunX, horizonY + seaH * 0.34, W * 0.36);
    wGlow.addColorStop(0, 'rgba(255, 222, 152, 0.38)');
    wGlow.addColorStop(0.35, 'rgba(232, 142, 92, 0.16)');
    wGlow.addColorStop(1, 'rgba(40, 22, 34, 0)');
    ctx.fillStyle = wGlow;
    ctx.fillRect(0, horizonY, W, seaH);

    // Engraved water swells + rich fanning sunrise glitter (long varied broken strokes, dark water beside)
    const rowCount = 82;
    const swellY = (x, yBase, tp, seed) => yBase + Math.sin(x * (0.0085 - tp * 0.004) + seed) * mix(0.45, 3.6, tp) + Math.cos(x * 0.0045 - seed * 0.6) * mix(0.25, 2.0, tp);
    ctx.lineCap = 'round';
    for (let i = 1; i <= rowCount; i++) {
      const jitter = (hash2(i, 41.3) - 0.5) * 0.009;
      const tRow = clamp(i / rowCount + jitter, 0.002, 1);
      const tp = Math.pow(tRow, 1.98);
      const yBase = horizonY + tp * seaH;
      const seed = hash2(i, 9.7) * 80;

      // Quiet engraved contour lines across the dark water
      ctx.strokeStyle = `rgba(132, 104, 114, ${mix(0.08, 0.16, tp).toFixed(3)})`;
      ctx.lineWidth = mix(0.45, 1.15, tp);
      ctx.beginPath();
      let pen = false;
      for (let x = 0; x <= W; x += 24) {
        if (vnoise(x * 0.0055 + seed, i * 0.55) < 0.34) { pen = false; continue; }
        const y = swellY(x, yBase, tp, seed);
        if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Fanning sun-path glitter (narrow intense gold at horizon, fanning warmly towards foreground)
      const pathHalfW = mix(W * 0.08, W * 0.34, Math.pow(tp, 0.72));
      let x = -((seed * 2.3) % 160), segIdx = 0;
      while (x < W) {
        const shv = hash2(segIdx * 3.7 + seed, i * 4.1);
        const seg = shv < 0.24 ? mix(12, 34, tp) : shv < 0.68 ? mix(32, 92, tp) : mix(82, 200, tp);
        const xm = x + seg * 0.5;
        const dxSun = (xm - sunX) / pathHalfW;
        const sunEnv = Math.exp(-dxSun * dxSun * 1.45);
        // Secondary rose-gold blush wider across horizon swells
        const wideEnv = Math.exp(-Math.pow((xm - sunX) / (pathHalfW * 2.1), 2)) * (1 - tp * 0.55) * 0.32;
        const env = Math.max(sunEnv, wideEnv);
        if (env > 0.04) {
          const patch = fbm(xm * 0.0045 + 1.7, yBase * 0.015 + 3.2);
          const mask = smoothstep(0.26, 0.68, patch + env * 0.24);
          if (mask > 0.04) {
            const gAmt = clamp(env * mask * (0.72 + 0.45 * hash2(i * 1.9, segIdx * 5.3)), 0, 1);
            const r = Math.round(mix(216, 255, gAmt));
            const g = Math.round(mix(124, 242, gAmt));
            const b = Math.round(mix(96, 194, gAmt));
            const a = clamp(0.16 + gAmt * 0.82, 0.14, 0.96).toFixed(3);
            const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
            gx.addColorStop(0, `rgba(${r},${g},${b},0)`);
            gx.addColorStop(0.20, `rgba(${r},${g},${b},${a})`);
            gx.addColorStop(0.80, `rgba(${r},${g},${b},${a})`);
            gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
            ctx.strokeStyle = gx;
            ctx.lineWidth = mix(0.8, 2.75, tp) * (0.65 + gAmt * 0.62);
            ctx.beginPath();
            const steps = seg > 70 ? 4 : 2;
            for (let k = 0; k <= steps; k++) {
              const px = x + (seg * k) / steps;
              const py = swellY(px, yBase, tp, seed);
              if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
        }
        x += seg + mix(10, 62, tp) * (0.35 + hash2(i * 5.1, segIdx * 2.7) * 0.95);
        segIdx++;
      }
    }

    // Crisp sunlit horizon thread
    const hl = ctx.createLinearGradient(0, 0, W, 0);
    hl.addColorStop(0, 'rgba(130, 96, 98, 0.16)');
    hl.addColorStop(0.45, 'rgba(232, 168, 118, 0.34)');
    hl.addColorStop(0.645, 'rgba(255, 246, 212, 0.82)');
    hl.addColorStop(0.85, 'rgba(232, 168, 118, 0.34)');
    hl.addColorStop(1, 'rgba(130, 96, 98, 0.16)');
    ctx.strokeStyle = hl;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(W, horizonY + 0.5);
    ctx.stroke();

    // ── 4. Monumental Pharos of Alexandria in Morning Backlight + Warm Rose-Gold Eastern Rim-Light ──
    const stoneFill = (x0, x1) => {
      const g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, '#120E14');
      g.addColorStop(0.52, '#1C161D');
      g.addColorStop(0.86, '#2E2226');
      g.addColorStop(0.96, '#5A3A34');
      g.addColorStop(1, '#986048');
      return g;
    };
    const hatchMasonry = (topY, botY, topHalf, botHalf, rows, cols) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(towerX - topHalf, topY); ctx.lineTo(towerX + topHalf, topY);
      ctx.lineTo(towerX + botHalf, botY); ctx.lineTo(towerX - botHalf, botY);
      ctx.closePath();
      ctx.clip();
      ctx.strokeStyle = 'rgba(242, 186, 138, 0.10)';
      ctx.lineWidth = 0.72 * s;
      for (let r = 1; r < rows; r++) {
        const y = mix(topY, botY, r / rows);
        ctx.beginPath(); ctx.moveTo(towerX - botHalf - 4, y); ctx.lineTo(towerX + botHalf + 4, y); ctx.stroke();
        const step = (botHalf * 2) / cols, off = (r % 2) * step * 0.5;
        const yNext = mix(topY, botY, (r + 1) / rows);
        for (let c = 0; c <= cols; c++) {
          const x = towerX - botHalf + c * step + off;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, yNext); ctx.stroke();
        }
      }
      ctx.restore();
    };

    // Solid stone causeway (Heptastadion) with morning rim-light on right inner arches
    const cwTop = quayY - 26 * s, cwBot = quayY + 6 * s, cwLeft = -20, cwRight = towerX - baseW * 0.52 + 8 * s;
    const archSpan = 60 * s, archW = 36 * s, archH = 21 * s, archCount = Math.ceil((cwRight - cwLeft) / archSpan) + 1;
    ctx.save();
    ctx.fillStyle = '#141016';
    ctx.beginPath();
    ctx.moveTo(cwLeft, cwTop); ctx.lineTo(cwRight, cwTop); ctx.lineTo(cwRight, cwBot); ctx.lineTo(cwLeft, cwBot); ctx.closePath();
    for (let i = 0; i < archCount; i++) {
      const cx = cwRight - 28 * s - i * archSpan, rx = archW * 0.5;
      ctx.moveTo(cx + rx, cwBot); ctx.lineTo(cx + rx, cwTop + 14 * s);
      ctx.ellipse(cx, cwTop + 14 * s, rx, archH * 0.55, 0, 0, Math.PI, true);
      ctx.lineTo(cx - rx, cwBot); ctx.closePath();
    }
    ctx.fill('evenodd');
    // Warm morning parapet line along top of causeway
    ctx.strokeStyle = 'rgba(232, 168, 122, 0.34)';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.moveTo(cwLeft, cwTop + 0.5); ctx.lineTo(cwRight, cwTop + 0.5); ctx.stroke();
    for (let i = 0; i < archCount; i++) {
      const cx = cwRight - 28 * s - i * archSpan, rx = archW * 0.5;
      ctx.strokeStyle = 'rgba(232, 164, 118, 0.24)';
      ctx.lineWidth = 1.0 * s;
      ctx.beginPath();
      ctx.ellipse(cx, cwTop + 14 * s, rx, archH * 0.55, 0, -Math.PI * 0.9, -Math.PI * 0.1, false);
      ctx.stroke();
    }
    ctx.restore();

    // Harbour quay, breakwater & tiny classical stoa
    const quayR = towerX + baseW * 0.5 + 114 * s;
    ctx.fillStyle = '#151016';
    ctx.fillRect(towerX - baseW * 0.5 - 40 * s, quayY - 8 * s, baseW + 154 * s, 14 * s);
    ctx.strokeStyle = 'rgba(236, 174, 126, 0.38)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath(); ctx.moveTo(towerX - baseW * 0.5 - 40 * s, quayY - 8 * s); ctx.lineTo(quayR, quayY - 8 * s); ctx.stroke();
    const sx = towerX + baseW * 0.5 + 24 * s, swStoa = 48 * s, shStoa = 15 * s;
    ctx.fillStyle = '#181219';
    ctx.fillRect(sx, quayY - 8 * s - shStoa, swStoa, shStoa);
    ctx.beginPath(); ctx.moveTo(sx - 4 * s, quayY - 8 * s - shStoa); ctx.lineTo(sx + swStoa * 0.5, quayY - 8 * s - shStoa - 9 * s); ctx.lineTo(sx + swStoa + 4 * s, quayY - 8 * s - shStoa); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 176, 126, 0.34)'; ctx.lineWidth = 0.9 * s; ctx.stroke();
    ctx.strokeStyle = 'rgba(238, 182, 134, 0.36)'; ctx.lineWidth = 1.1 * s;
    ctx.beginPath(); ctx.moveTo(quayR - 2 * s, quayY - 4 * s); ctx.quadraticCurveTo(quayR + 48 * s, quayY + 2 * s, quayR + 28 * s, quayY + 13 * s); ctx.stroke();

    // Podium
    const podHW = baseW * 0.57;
    ctx.fillStyle = stoneFill(towerX - podHW, towerX + podHW);
    ctx.fillRect(towerX - podHW, podTop, podHW * 2, podH);
    ctx.strokeStyle = 'rgba(246, 186, 134, 0.42)'; ctx.lineWidth = 1.0 * s;
    ctx.strokeRect(towerX - podHW, podTop, podHW * 2, podH);
    ctx.fillStyle = '#09070B';
    ctx.beginPath(); ctx.arc(towerX - 38 * s, podBottom - 18 * s, 11 * s, Math.PI, 0);
    ctx.lineTo(towerX - 27 * s, podBottom); ctx.lineTo(towerX - 49 * s, podBottom); ctx.closePath(); ctx.fill();

    // Tier 1: Great tapering square storey
    const t1BotHW = baseW * 0.47, t1TopHW = baseW * 0.37;
    ctx.fillStyle = stoneFill(towerX - t1BotHW, towerX + t1BotHW);
    ctx.beginPath();
    ctx.moveTo(towerX - t1TopHW, t1Top); ctx.lineTo(towerX + t1TopHW, t1Top);
    ctx.lineTo(towerX + t1BotHW, podTop); ctx.lineTo(towerX - t1BotHW, podTop); ctx.closePath(); ctx.fill();
    hatchMasonry(t1Top, podTop, t1TopHW, t1BotHW, 26, 8);
    // Warm sunlit eastern edge of Tier 1
    ctx.strokeStyle = 'rgba(255, 212, 152, 0.58)'; ctx.lineWidth = 1.6 * s;
    ctx.beginPath(); ctx.moveTo(towerX + t1TopHW, t1Top); ctx.lineTo(towerX + t1BotHW, podTop); ctx.stroke();
    ctx.strokeStyle = 'rgba(186, 146, 138, 0.22)'; ctx.lineWidth = 0.9 * s;
    ctx.beginPath(); ctx.moveTo(towerX - t1TopHW, t1Top); ctx.lineTo(towerX - t1BotHW, podTop); ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const wy = mix(podTop - 42 * s, t1Top + 34 * s, i / 4), wx = towerX + (i % 2 === 0 ? 14 : -12) * s;
      ctx.fillStyle = '#0D090E'; ctx.fillRect(wx - 3.2 * s, wy - 7.5 * s, 6.4 * s, 15 * s);
    }

    // Balcony + corner Tritons
    ctx.fillStyle = '#241B20';
    ctx.fillRect(towerX - t1TopHW - 8 * s, t1Top - 11 * s, (t1TopHW + 8 * s) * 2, 11 * s);
    ctx.strokeStyle = 'rgba(248, 192, 138, 0.55)'; ctx.lineWidth = 1.0 * s;
    ctx.strokeRect(towerX - t1TopHW - 8 * s, t1Top - 11 * s, (t1TopHW + 8 * s) * 2, 11 * s);
    [-1, 1].forEach(side => {
      const tx = towerX + side * (t1TopHW + 5 * s), ty = t1Top - 11 * s;
      ctx.fillStyle = side > 0 ? '#362528' : '#1E171D';
      ctx.beginPath();
      ctx.moveTo(tx - 4 * s, ty); ctx.lineTo(tx - 2.5 * s, ty - 22 * s);
      ctx.lineTo(tx + side * 6 * s, ty - 27 * s); ctx.lineTo(tx + 3.5 * s, ty - 14 * s); ctx.lineTo(tx + 4 * s, ty);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = side > 0 ? 'rgba(255, 204, 148, 0.58)' : 'rgba(182, 148, 144, 0.30)';
      ctx.lineWidth = 0.85 * s; ctx.stroke();
    });

    // Tier 2: Octagonal storey
    const t2BotHW = t1TopHW * 0.78, t2TopHW = t2BotHW * 0.88;
    ctx.fillStyle = stoneFill(towerX - t2BotHW, towerX + t2BotHW);
    ctx.beginPath();
    ctx.moveTo(towerX - t2TopHW, t2Top); ctx.lineTo(towerX + t2TopHW, t2Top);
    ctx.lineTo(towerX + t2BotHW, t2Bottom); ctx.lineTo(towerX - t2BotHW, t2Bottom); ctx.closePath(); ctx.fill();
    hatchMasonry(t2Top, t2Bottom, t2TopHW, t2BotHW, 12, 6);
    ctx.strokeStyle = 'rgba(255, 212, 152, 0.58)'; ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(towerX + t2TopHW, t2Top); ctx.lineTo(towerX + t2BotHW, t2Bottom); ctx.stroke();
    ctx.strokeStyle = 'rgba(220, 172, 138, 0.20)'; ctx.lineWidth = 0.85 * s;
    ctx.beginPath(); ctx.moveTo(towerX - t2TopHW * 0.42, t2Top); ctx.lineTo(towerX - t2BotHW * 0.42, t2Bottom);
    ctx.moveTo(towerX + t2TopHW * 0.42, t2Top); ctx.lineTo(towerX + t2BotHW * 0.42, t2Bottom); ctx.stroke();

    // Tier 3: Lantern plinth, empty morning colonnade (fire gone out), dying ember + thin dawn smoke wisp
    ctx.fillStyle = '#241B21';
    ctx.fillRect(towerX - t2TopHW - 5 * s, t2Top - 7 * s, (t2TopHW + 5 * s) * 2, 7 * s);
    ctx.fillStyle = stoneFill(towerX - colR - 6 * s, towerX + colR + 6 * s);
    ctx.fillRect(towerX - colR - 6 * s, t3PlinthTop, (colR + 6 * s) * 2, t3BaseH);

    // Back sky showing cleanly through the open lantern peristyle
    ctx.save();
    ctx.fillStyle = 'rgba(248, 198, 134, 0.14)';
    ctx.fillRect(towerX - colR, colTop + 4 * s, colR * 2, colH - 6 * s);
    // Faint cooling coal glow on the bronze tripod (fire has gone out)
    const coal = ctx.createRadialGradient(fireX, fireY + 3 * s, 1, fireX, fireY, 16 * s);
    coal.addColorStop(0, 'rgba(242, 136, 74, 0.42)');
    coal.addColorStop(0.5, 'rgba(182, 76, 52, 0.14)');
    coal.addColorStop(1, 'rgba(140, 56, 44, 0)');
    ctx.fillStyle = coal;
    ctx.beginPath(); ctx.arc(fireX, fireY, 16 * s, 0, Math.PI * 2); ctx.fill();
    // Delicate thin ribbon of morning smoke drifting right from the extinguished brazier
    for (let i = 0; i < 8; i++) {
      const u = i / 7;
      const sxm = fireX + (6 + u * 96 + Math.sin(u * 4.2) * 8) * s;
      const sym = fireY - (14 + u * 84) * s;
      const sr = (7 + u * 26) * s;
      const sg = ctx.createRadialGradient(sxm, sym, 1, sxm, sym, sr);
      sg.addColorStop(0, `rgba(218, 186, 176, ${(0.11 * (1 - u)).toFixed(3)})`);
      sg.addColorStop(1, 'rgba(180, 150, 148, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(sxm, sym, sr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Peristyle columns silhouetted against the rose-gold dawn
    [-0.96, -0.66, -0.26, 0.26, 0.66, 0.96].forEach((fl, idx) => {
      const cx = towerX + colR * fl, cw = (idx === 0 || idx === 5 ? 5.2 : 4.1) * s;
      ctx.fillStyle = idx === 0 || idx === 5 ? '#151017' : 'rgba(22, 16, 22, 0.90)';
      ctx.fillRect(cx - cw * 0.5, colTop + 5 * s, cw, colH - 9 * s);
      // Warm golden morning rim on the eastern edge of each column
      ctx.fillStyle = 'rgba(255, 212, 154, 0.45)';
      ctx.fillRect(cx + cw * 0.25, colTop + 6 * s, 1.15 * s, colH - 11 * s);
      ctx.fillStyle = '#251C21';
      ctx.fillRect(cx - cw * 0.82, colTop + 1 * s, cw * 1.64, 4.5 * s);
      ctx.fillRect(cx - cw * 0.80, t3PlinthTop - 4.5 * s, cw * 1.60, 4.5 * s);
    });
    ctx.fillStyle = '#231A20';
    ctx.fillRect(towerX - colR - 8 * s, colTop - 4 * s, (colR + 8 * s) * 2, 7.5 * s);
    ctx.strokeStyle = 'rgba(252, 200, 144, 0.50)'; ctx.lineWidth = 1.0 * s;
    ctx.strokeRect(towerX - colR - 8 * s, colTop - 4 * s, (colR + 8 * s) * 2, 7.5 * s);

    // Conical ribbed dome + Zeus/Poseidon statue with morning rim-light
    ctx.fillStyle = stoneFill(towerX - colR - 4 * s, towerX + colR + 4 * s);
    ctx.beginPath();
    ctx.moveTo(towerX - colR - 4 * s, domeBaseY);
    ctx.quadraticCurveTo(towerX - colR * 0.62, domeTopY + 8 * s, towerX, domeTopY);
    ctx.quadraticCurveTo(towerX + colR * 0.62, domeTopY + 8 * s, towerX + colR + 4 * s, domeBaseY);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 214, 156, 0.54)'; ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.moveTo(towerX, domeTopY); ctx.quadraticCurveTo(towerX + colR * 0.62, domeTopY + 8 * s, towerX + colR + 4 * s, domeBaseY); ctx.stroke();

    const stY = domeTopY - 2 * s;
    ctx.fillStyle = '#20181E';
    ctx.fillRect(towerX - 8 * s, stY - 7 * s, 16 * s, 8 * s);
    ctx.beginPath();
    ctx.moveTo(towerX - 5.5 * s, stY - 7 * s); ctx.lineTo(towerX - 4.5 * s, stY - 36 * s);
    ctx.lineTo(towerX - 2.5 * s, stY - 46 * s); ctx.lineTo(towerX + 2.5 * s, stY - 46 * s);
    ctx.lineTo(towerX + 5.5 * s, stY - 34 * s); ctx.lineTo(towerX + 5.5 * s, stY - 7 * s);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(towerX, stY - 50 * s, 4.3 * s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 214, 156, 0.56)'; ctx.lineWidth = 1.15 * s;
    ctx.beginPath(); ctx.moveTo(towerX + 7.5 * s, stY - 8 * s); ctx.lineTo(towerX + 7.5 * s, stY - 58 * s);
    ctx.moveTo(towerX + 4.8 * s, stY - 54 * s); ctx.lineTo(towerX + 4.8 * s, stY - 60 * s);
    ctx.moveTo(towerX + 10.2 * s, stY - 54 * s); ctx.lineTo(towerX + 10.2 * s, stY - 60 * s);
    ctx.moveTo(towerX + 4.8 * s, stY - 54 * s); ctx.lineTo(towerX + 10.2 * s, stY - 54 * s); ctx.stroke();

    // Smallest boat at the foot of the Pharos (scale anchor, silhouetted against the golden morning water)
    const bx = towerX + baseW * 0.5 + 88 * s, by = quayY + 13 * s;
    ctx.fillStyle = '#140F16';
    ctx.beginPath();
    ctx.moveTo(bx - 16 * s, by - 4 * s);
    ctx.quadraticCurveTo(bx - 12 * s, by + 5 * s, bx, by + 5 * s);
    ctx.quadraticCurveTo(bx + 14 * s, by + 5 * s, bx + 18 * s, by - 6 * s);
    ctx.lineTo(bx + 12 * s, by - 2 * s); ctx.lineTo(bx - 11 * s, by - 2 * s);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(252, 202, 142, 0.62)'; ctx.lineWidth = 1.0 * s; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - 1 * s, by - 2 * s); ctx.lineTo(bx - 1 * s, by - 19 * s);
    ctx.moveTo(bx - 8 * s, by - 13 * s); ctx.lineTo(bx + 11 * s, by - 16 * s);
    ctx.stroke();
  });

  await page.waitForTimeout(300);
  await shot('pharos-sunrise');
};
