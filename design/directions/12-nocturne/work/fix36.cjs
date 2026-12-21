const fs=require('fs');const f='js/graph.js';let s=fs.readFileSync(f,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('missing '+a.slice(0,70));s=s.split(a).join(b)};
// ---- vertex shader: far light sizes
R(`uniform vec4 uCam; uniform vec2 uRes; uniform vec2 uLamp; uniform float uLampR; uniform float uSel; uniform float uHover; uniform float uZ;
out float vProv; out float vI; out vec2 vL; out float vType; out float vSel; out float vYear; out float vReal;`,
`uniform vec4 uCam; uniform vec2 uRes; uniform vec2 uLamp; uniform float uLampR; uniform float uSel; uniform float uHover; uniform float uZ; uniform float uFar; uniform float uBig;
out float vProv; out float vI; out vec2 vL; out float vType; out float vSel; out float vYear; out float vReal; out float vId; out float vFar;`);
R(`  if (vSel > 0.) sz += 8.;
  gl_PointSize = sz;`,
`  if (vSel > 0.) sz += 8.;
  // far off, a record is seen by the light it gives: her flame, the moon, the slit, the phosphor. The book's own things
  // give none, so a field the book alone fills stays dark until the lamp comes.
  float farSz = aProv < .5 ? sz : aProv < 1.5 ? 26. : aProv < 2.5 ? 34. : aProv < 3.5 ? 46. : 24.;
  sz = mix(sz, max(sz, farSz * uBig), uFar);
  gl_PointSize = sz;
  vId = id; vFar = uFar;`);
// ---- fragment shader: far emission
R(`in float vProv; in float vI; in vec2 vL; in float vType; in float vSel; in float vYear; in float vReal;
uniform float uDay;`,`in float vProv; in float vI; in vec2 vL; in float vType; in float vSel; in float vYear; in float vReal; in float vId; in float vFar;
uniform float uDay;`);
R(`  if (uDay > .5) { col = vProv < .5 ? vec3(.25,.22,.18) : col * .55; }`,
`  if (vFar > .01 && vProv > .5 && vSel <= 0.) {
    // the far light of one record, by its kind; the size of a field's light is the number of its records
    float fa = 0.; vec3 fc = col;
    if (vProv < 1.5) { fa = .07 * exp(-r*r*4.) + .22 * exp(-r*r*28.); }                                   // her flame
    else if (vProv < 2.5) { fa = .50 * smoothstep(.24, .17, r) + .10 * exp(-r*r*6.); fc = mix(col, vec3(.93,.96,1.), .35); }   // moon: a disc and its corona
    else if (vProv < 3.5) {                                                                                 // slit: a hard bar with its spectrum
      float ax = smoothstep(.95, .7, abs(c.x));
      float bar = smoothstep(.07, .03, abs(c.y)) * ax, up = smoothstep(.05, .0, abs(c.y - .11)) * ax, dn = smoothstep(.05, .0, abs(c.y + .11)) * ax;
      fa = max(bar * .65, max(up, dn) * .45); fc = bar > max(up, dn) ? mix(col, vec3(1.), .4) : (up > dn ? vec3(1., .45, .35) : vec3(.40, .58, 1.));
    } else {                                                                                                // phosphor: grains that hold their light
      vec2 cell = floor((c * .5 + .5) * 4.); vec2 f = fract((c * .5 + .5) * 4.) - .5;
      float hsh = fract(sin(dot(cell, vec2(12.9898, 78.233)) + vId * .618) * 43758.5453);
      fa = step(.55, hsh) * smoothstep(.30, .12, length(f)) * smoothstep(1., .7, r) * .6; fc = col * 1.15;
    }
    if (fa > a * (1. - vFar)) { col = mix(col, fc, vFar); }
    a = mix(a, max(a, fa), vFar);
  }
  if (uDay > .5) { col = vProv < .5 ? vec3(.25,.22,.18) : col * .55; }`);
// ---- layout: spread the fields across the width (each field keeps its own shape)
R(`  const pos = new Float32Array(n * 2), prov`,`  resize();
  FIT = H * .9 / 2000 / ZK.far;   // so that ZK.far fits the whole night top to bottom
  const kf = ZK.far * FIT; SX = clamp((W - 380) / (1.9 * SCALE * kf), 1, 2.4);
  G.clusters.forEach(c => { c.sx = c.x * SX; });
  const pos = new Float32Array(n * 2), prov`);
R(`G.nodes.forEach((d, i) => { pos[i * 2] = d.x * SCALE;`,`G.nodes.forEach((d, i) => { const c = G.clusters[d.cluster]; pos[i * 2] = (d.x - c.x + c.sx) * SCALE;`);
R(`  resize();
  FIT = Math.min(W, H) / 2350 / ZK.far;   // so that ZK.far fits the whole night
  const z = ZK[Q.get('zoom')] ?? ZK.far;`,`  const z = ZK[Q.get('zoom')] ?? ZK.far;
  cam.x = cam.tx = -170 / kf;   // the night to the right of the key`);
R(`let FIT = .42;`,`let FIT = .42, SX = 1;`);
// per-field counts for labels
R(`  bundles = [...pair.values()]`,`  G.clusters.forEach(c => { c.her = 0; c.ag = 0; }); G.nodes.forEach(d => { const c = G.clusters[d.cluster]; if (d.provenance === 'human') c.her++; else if (d.provenance !== 'book') c.ag++; });
  bundles = [...pair.values()]`);
// ---- frame: uniforms, the field under the lamp
R(`  const kk = cam.k / FIT, showAll`,`  const kk0 = cam.k / FIT, farU = clamp((ZK.mid * .8 - kk0) / (ZK.mid * .45), 0, 1);
  S.field = -1;
  if (S.sel >= 0) S.field = G.nodes[S.sel].cluster;
  else if (farU > .2 && (S.mouse || S.ambient)) { const [mx, my] = S.mouse || S.lamp; let bd = 1e9; G.clusters.forEach((c, j) => { const x = (c.sx * SCALE - cam.x) * cam.k + W / 2, y = (c.y * SCALE - cam.y) * cam.k + H / 2, d = Math.hypot(x - mx, y - my) / (c.r * SCALE * cam.k + 30); if (d < 1 && d < bd) { bd = d; S.field = j; } }); }
  const kk = cam.k / FIT, showAll`);
R(`gl.uniform1f(PN.u('uZ'), kk / ZK.mid);`,`gl.uniform1f(PN.u('uZ'), kk / ZK.mid); gl.uniform1f(PN.u('uFar'), farU); gl.uniform1f(PN.u('uBig'), W >= 2200 ? 1.3 : 1);`);
// ---- bundles quiet far, strong near or under the lamp
R(`  const CP = c => [(c.x * SCALE - cam.x) * k + W / 2, (c.y * SCALE - cam.y) * k + H / 2];`,`  const CP = c => [(c.sx * SCALE - cam.x) * k + W / 2, (c.y * SCALE - cam.y) * k + H / 2];`);
R(`  const bA = clamp(1 - showAll * 1.8, 0, 1) * (S.sel >= 0 ? .5 : 1);   // a held hub pushes the bundles back`,
`  // far off the bundles are quiet, so the fields' own light can be seen; they strengthen as you come closer, and a
  // field under the lamp shows all of its own at full strength
  const bA = clamp(1 - showAll * 1.8, 0, 1) * (S.sel >= 0 ? .5 : 1) * lerp(1, .22, far);
  const bAF = clamp(1 - showAll * 1.8, 0, 1);`);
R(`      if (b.n < 3) continue;`,`      if (b.n < 3) continue;
      const mine = S.field >= 0 && (b.a === S.field || b.b === S.field), al = mine ? bAF : bA; if (al < .02) continue;`);
R(`(.06 + .08 * herShare) * bA})`,`(.06 + .08 * herShare) * al})`);
R(`(.10 + .10 * herShare) * bA})`,`(.10 + .10 * herShare) * al * (mine ? 1.6 : 1)})`);
R(`  if (bA > .02) {`,`  if (bAF > .02) {`);
// ---- field labels: who lit it
R("lctx.strokeText(c.size + ' things', x, ty + 16 * big); lctx.fillText(c.size + ' things', x, ty + 16 * big);",
"const sub = `${c.size} things · ${c.her} hers · ${c.ag} the agents’`; lctx.strokeText(sub, x, ty + 16 * big); lctx.fillText(sub, x, ty + 16 * big);");
fs.writeFileSync(f,s);console.log('ok');
