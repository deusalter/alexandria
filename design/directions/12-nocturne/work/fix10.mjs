import fs from 'fs';
let f = 'js/ground.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a); s = s.split(a).join(b); };
rep(`night += toLinear(vec3(0.86, 0.85, 0.95)) * I * along * core * (0.25 + 1.4 * dif) * 0.22;
      night += toLinear(vec3(0.95, 0.65, 0.95)) * max(spec, 0.0) * I * along * 0.10;`,
`night += toLinear(vec3(0.90, 0.89, 0.98)) * I * along * core * (0.45 + 1.4 * dif) * 0.55;
      night += toLinear(vec3(1.0, 0.75, 1.0)) * max(spec, 0.0) * I * along * 0.30;
      night += toLinear(vec3(0.80, 0.80, 0.95)) * I * along * 0.05 * exp(-sq(across / (w * 6.0 + 12.0)));   // scatter in the air of the blade`);
fs.writeFileSync(f, s);
