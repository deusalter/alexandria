import fs from 'fs';
let f = 'js/ground.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a); s = s.split(a).join(b); };
rep(`export const KIND = { lamp: 0, flame: 1, moon: 2, slit: 3, phosphor: 4, burn: 5 };`,
`export const KIND = { lamp: 0, flame: 1, moon: 2, slit: 3, phosphor: 4, burn: 5, ray: 6, coldray: 7 };
// a ray is given as { kind:'ray', x, y (its source), rx, ry (where it ends), a: width at the source, b: aberration in px }`);
rep(`uniform vec4 uK[\${MAXL}];   // intensity, kind, angle, spare`, `uniform vec4 uK[\${MAXL}];   // intensity, kind, angle (ray: width), spare (ray: aberration)`);
rep(`    } else if (kind == 4){
      // phosphor: the plate's own grains holding light, sea-green, densest at the centre`,
`    } else if (kind == 6 || kind == 7){
      // a ray to a burning point: a beam narrowing as it goes, so it grows brighter (the same light in less width);
      // aberration splits it into its colours, which is what a contested focus looks like
      vec2 A0 = L.xy, ab = L.zw - L.xy; float len = max(length(ab), 1.0);
      vec2 u = ab / len, nr = vec2(-u.y, u.x);
      float t = dot(q - A0, u) / len, ac = dot(q - A0, nr);
      float inside = smoothstep(-0.03, 0.05, t) * smoothstep(1.03, 0.985, t);
      float tc = clamp(t, 0.0, 1.0), w = mix(max(K.z, 2.0), 1.6, tc), conc = max(K.z, 2.0) / w, ab2 = K.w * tc;
      vec3 prof = vec3(exp(-sq((ac - ab2) / w)), exp(-sq(ac / w)), exp(-sq((ac + ab2) / w)));
      vec3 rc = kind == 6 ? toLinear(vec3(1.0, 0.80, 0.52)) : toLinear(vec3(0.45, 0.90, 0.70));
      vec3 bd = normalize(vec3(u, 0.45)); float dif = max(dot(n, bd), 0.0);
      night += rc * prof * I * inside * (0.05 + 0.075 * sqrt(conc)) * (0.6 + 0.8 * dif);
      night += rc * I * inside * 0.018 * exp(-sq(ac / (w * 3.5 + 10.0)));                 // the beam in the dust
    } else if (kind == 4){
      // phosphor: the plate's own grains holding light, sea-green, densest at the centre`);
rep(`K.set([l.i, l.kind, l.a, 0], k * 4)`, `K.set([l.i, l.kind, l.a, l.b], k * 4)`);
rep(`kind: KN(l.kind), a: l.a ?? 0 })); while (a.length < MAXL) a.push({ x: 0, y: 0, rx: 1, ry: 1, i: 0, kind: 0, a: 0 });`,
`kind: KN(l.kind), a: l.a ?? 0, b: l.b ?? 0 })); while (a.length < MAXL) a.push({ x: 0, y: 0, rx: 1, ry: 1, i: 0, kind: 0, a: 0, b: 0 });`);
rep(`kind: sameKind ? kind : (e < .5 ? a.kind : b.kind), a: a.a + (b.a - a.a) * e }; });`, `kind: sameKind ? kind : (e < .5 ? a.kind : b.kind), a: a.a + (b.a - a.a) * e, b: a.b + (b.b - a.b) * e }; });`);
fs.writeFileSync(f, s);

f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`bus.on('relight', () => current &&`, `bus.on('relight-now', () => current && !busy && ground.set(lightsOf(current, innerWidth, innerHeight), 0));\nbus.on('relight', () => current &&`);
fs.writeFileSync(f, s);

f = 'js/discovery.js'; s = fs.readFileSync(f, 'utf8');
rep(`  lights(W, H) { const f = focus(); return [{ x: f[0], y: f[1], rx: 420, ry: 420, i: .9, w: 1.2 }, { x: W * .26, y: H * .5, rx: W * .3, ry: H * .55, i: .7, w: .4 }, { x: W * .5, y: H * .92, rx: W * .5, ry: 120, i: .4, w: .3 }]; },`,
`  // Real light, focused: each source sends a beam across the plate that narrows (and so brightens) toward the focus.
  // Kept: they meet and the plate burns there. Contested: they cross in several places and split into colours.
  // New: cold phosphor beams that stop short. Dismissed: almost nothing.
  lights(W, H) {
    const d = A.get(S.id), st = S.status[S.id], [fx, fy] = focus(), out = [];
    const warm = S.aim.length ? S.aim.reduce((s, a) => s + a.warm, 0) / S.aim.length : 0;
    rays().slice(0, 6).forEach(r => out.push({ x: r.sx, y: r.sy, rx: r.ex, ry: r.ey, kind: st === 'new' ? 'coldray' : 'ray', a: 30, b: st === 'contested' ? 9 : 0, i: st === 'dismissed' ? .18 : st === 'new' ? .9 : 1.25 }));
    if (st !== 'dismissed' && st !== 'new') out.push({ x: fx, y: fy, rx: st === 'contested' ? 520 : 380, ry: st === 'contested' ? 420 : 380, i: .45 + 1.1 * warm, kind: 'burn' });
    out.push({ x: W * .3, y: H * .5, rx: W * .34, ry: H * .6, i: .22, kind: 'lamp' });
    return out.slice(0, 8);
  },`);
rep(`function draw() {
  const d = A.get(S.id); if (!d || !S.aim.length) return;`,
`function rays() {
  const d = A.get(S.id); if (!d || !S.aim.length) return [];
  const [fx, fy] = focus();
  return d.nodes.map((n, i) => { const [x, y] = nodePos(d.nodes.length, i), a = S.aim[i] || S.aim[0], sx = x + 160, sy = y, tx = fx + a.dx, ty = fy + a.dy;
    return { sx, sy, ex: sx + (tx - sx) * a.reach, ey: sy + (ty - sy) * a.reach }; });
}
function draw() {
  const d = A.get(S.id); if (!d || !S.aim.length) return;
  if (R.classList.contains('on')) bus.emit('relight-now');`);
fs.writeFileSync(f, s);
