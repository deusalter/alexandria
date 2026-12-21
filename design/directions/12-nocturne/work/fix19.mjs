import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/graph.js'; s = fs.readFileSync(f, 'utf8');
rep(`  FIT = Math.min(W, H) / 2350 / .3 * .42 / .42 * .3 / .3;   // the scale at which the whole night fits\n`, ``);
rep(`  FIT = Math.min(W, H) / 2350 / ZK.far;`, `  FIT = Math.min(W, H) / 2350 / ZK.far;   // so that ZK.far fits the whole night`);
rep(`  const lr = lampR(), z = cam.k / FIT / ZK.far * .3 / .42;`, `  const lr = lampR();`);
rep(`if (i >= 0) { select(i); if (k) cam.tk = k * FIT / .42; }`, `if (i >= 0) { select(i); if (k) cam.tk = k * FIT; }`);
rep(`zoom(k) { cam.tk = k * FIT / .42; }`, `zoom(k) { cam.tk = typeof k === 'string' ? ZK[k] * FIT : k * FIT; }`);
fs.writeFileSync(f, s);

f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`  const target = byId[ROUTES[route]];
`, `  const target = byId[ROUTES[route]];
  if (current && current !== target && current.here) window.LUC.lastRef = current.here();   // the graph opens on what was being read
`);
rep(`  if (!prev || instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    ground.set(lightsOf(target, W, H), prev ? 150 : 0);
    if (prev) { prev.el.classList.remove('on'); prev.leave && prev.leave(); }`,
`  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prev || instant || reduced || opts.fall) {
    ground.set(lightsOf(target, W, H), prev ? 150 : 0);
    if (prev) { prev.el.classList.remove('on'); prev.leave && prev.leave(); }
    // fallen into from the graph: the page comes up out of the star it was
    if (opts.fall && !reduced) target.el.animate([{ opacity: 0, transform: 'scale(.9)', filter: 'blur(5px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }], { duration: 480, easing: 'cubic-bezier(.2,.7,.3,1)' });`);
fs.writeFileSync(f, s);

f = 'css/surfaces.css'; s = fs.readFileSync(f, 'utf8');
rep(`.gr-key::before { content: ""; position: absolute; inset: -70px -110px -70px -80px; z-index: -1; background: radial-gradient(closest-side, var(--far) 74%, transparent); pointer-events: none; }`, ``);
rep(`.gr-info::before { content: ""; position: absolute; inset: -30px -40px; z-index: -1; background: radial-gradient(closest-side, var(--ground) 55%, transparent); }`,
`.gr-rest { list-style: none; padding: 0; margin: 8px 0 0; font-size: 13.5px; line-height: 1.45; color: var(--book-2); }
.gr-rest .num { color: var(--book); }
.gr-real.is-real { color: var(--flame); }
.gr-ans { margin-top: 14px; font-size: 15px; line-height: 1.5; color: var(--book); }
.gr-ans .gr-go { display: block; text-align: left; margin-top: 8px; }
.gr-cap { position: absolute; left: 50%; bottom: 112px; transform: translateX(-50%); width: min(720px, 70vw); text-align: center; opacity: 0; transition: opacity 1.6s; z-index: 3; pointer-events: none; }
.gr-cap.on { opacity: 1; }
.gr-cap p { font-size: 20px; line-height: 1.45; margin: 0 0 8px; color: var(--book); }
body.nohud #chart, body.nohud #furniture, body.nohud .gr-key, body.nohud .gr-zoom, body.nohud .gr-info { display: none; }`);
rep(`.gr-kr .sc { font-size: 11.5px; line-height: 1.3; }`, `.gr-kr .sc { font-size: 13px; line-height: 1.3; }`);
rep(`.gr-keys { font-size: 11.5px; color: var(--faint); line-height: 1.9; }`, `.gr-keys { font-size: 13px; color: var(--dim); line-height: 1.9; }`);
rep(`.gr-rays, .gr-real { color: var(--dim); font-size: 11.5px; line-height: 1.5; }`, `.gr-rays, .gr-real { color: var(--dim); font-size: 13px; line-height: 1.5; }`);
rep(`.gr-zoom { position: absolute; right: 44px; bottom: 60px; color: var(--faint); font-size: 11.5px; z-index: 3; }`, `.gr-zoom { position: absolute; right: 44px; bottom: 60px; color: var(--dim); font-size: 13px; z-index: 3; }`);
rep(`.gr-walk .sc { color: var(--faint); }`, `.gr-walk .sc { color: var(--dim); }`);
fs.writeFileSync(f, s);
