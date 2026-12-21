import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/ground.js'; s = fs.readFileSync(f, 'utf8');
rep(`  vec3 day = lime * (0.70 + 0.22 * dd) + toLinear(vec3(0.99, 0.985, 0.96)) * 0.13 * pane * bars;`,
`  // the sash's shadow: the bars of the window fall across the wall as two soft dark lines inside the pane
  vec3 day = lime * (0.66 + 0.24 * dd) + toLinear(vec3(1.0, 0.985, 0.95)) * 0.24 * pane * bars;`);
rep(`    if (kind == 0 || kind == 1 || kind == 5){ day *= 1.0 - 0.10 * I * smoothstep(1.0, 0.45, r) * vec3(0.9, 1.0, 1.15); }`,
`    if (kind == 0 || kind == 1){ day *= 1.0 - 0.10 * I * smoothstep(1.0, 0.45, r) * vec3(0.9, 1.0, 1.15); }
    else if (kind == 5){
      // by day a burning point is what it is: sunlight gathered by a lens, a hot spot with the lens's shade around it
      day *= 1.0 - 0.16 * I * smoothstep(0.9, 0.15, r) * smoothstep(0.0, 0.12, r);
      day += toLinear(vec3(1.0, 0.86, 0.58)) * I * (exp(-r * r * 260.0) * 1.4 + exp(-r * r * 30.0) * 0.10);
    } else if (kind == 6 || kind == 7){
      vec2 A0 = L.xy, ab = L.zw - L.xy; float len = max(length(ab), 1.0); vec2 u = ab / len, nr = vec2(-u.y, u.x);
      float t = dot(q - A0, u) / len, ac = dot(q - A0, nr), inside = smoothstep(-0.03, 0.05, t) * smoothstep(1.03, 0.985, t);
      float tc = clamp(t, 0.0, 1.0), w = mix(max(K.z, 2.0), 1.6, tc), ab2 = K.w * tc;
      vec3 prof = vec3(exp(-sq((ac - ab2) / w)), exp(-sq(ac / w)), exp(-sq((ac + ab2) / w)));
      vec3 rc = kind == 6 ? toLinear(vec3(1.0, 0.88, 0.62)) : toLinear(vec3(0.62, 0.95, 0.80));
      day += rc * prof * I * inside * (0.05 + 0.05 * sqrt(max(K.z, 2.0) / w));
      day *= 1.0 - 0.06 * I * inside * exp(-sq(ac / (w * 4.0 + 14.0))) * (1.0 - prof.g);   // the beam's edge is a little shade
    }`);
fs.writeFileSync(f, s);
f = 'js/graph.js'; s = fs.readFileSync(f, 'utf8');
rep("lctx.strokeStyle = day ? `rgba(70,60,45,${(.16 + .14 * herShare) * bA})`", "lctx.strokeStyle = day ? `rgba(70,60,45,${(.06 + .08 * herShare) * bA})`");
fs.writeFileSync(f, s);
