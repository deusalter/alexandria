import fs from 'fs';
const f = 'js/app.js'; let s = fs.readFileSync(f, 'utf8');
const add = `
/* ---------- the agents' own light ----------
   When an agent answers, its kind of light falls on that part of the night, outside the words:
   Claude, moonlight (broad, cold, parallel); Codex, light through slits (hard blades with spectral edges);
   Antigravity, phosphor (the plate's own grains holding green). Stronger while the answer is arriving. */
function agentLights(W, H) {
  if (!current) return [];
  const out = [];
  for (const v of $$('.answer.open .ans-voice', current.el)) {
    const r = v.getBoundingClientRect(); if (r.bottom < -100 || r.top > H + 100 || r.width < 10) continue;
    const field = v.closest('.answer'), live = field.dataset.streaming ? 1.25 : 1;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (v.classList.contains('av-claude')) {
      out.push({ x: r.right + 40, y: r.top - 60, rx: Math.max(420, r.width * 1.7), ry: Math.max(360, r.height * 1.25), i: 1.7 * live, kind: 'moon' });
    } else if (v.classList.contains('av-codex')) {
      const a = -0.38, L = Math.max(W, H) * .9;
      [[-1, 9], [0, 4], [1, 14]].forEach(([k, w], j) => out.push({ x: cx + k * 64 * Math.sin(-a) + 40, y: cy + k * 64 * Math.cos(a) - 20, rx: L, ry: w, i: (j === 1 ? 1.4 : 1.1) * live, kind: 'slit', a }));
    } else if (v.classList.contains('av-anti')) {
      out.push({ x: cx, y: cy, rx: Math.max(380, r.width * 1.25), ry: Math.max(300, r.height * 1.1), i: 1.15 * live, kind: 'phosphor' });
    }
  }
  return out;
}
const lightsOf = (rg, W, H) => { const a = agentLights(W, H); return [...rg.lights(W, H).slice(0, 8 - Math.min(a.length, 5)), ...a].slice(0, 8); };
let agentSig = '';
function checkAgentLights() {
  if (!current || busy) return;
  const sig = $$('.answer.open .ans-voice', current.el).map(v => { const r = v.getBoundingClientRect(); return [v.className, Math.round(r.top / 24), Math.round(r.height / 24), v.closest('.answer').dataset.streaming || ''].join(':'); }).join('|');
  if (sig === agentSig) return; agentSig = sig;
  ground.set(lightsOf(current, innerWidth, innerHeight), 500);
}
`;
const anchor = "(function pollWells() { try { updateWells(wellsForce); } catch (e) { } wellsForce = false; setTimeout(pollWells, 180); })();";
if (!s.includes(anchor)) throw new Error('anchor');
s = s.split(anchor).join(add + "(function pollWells() { try { updateWells(wellsForce); checkAgentLights(); } catch (e) { } wellsForce = false; setTimeout(pollWells, 180); })();");
s = s.split('current.lights(innerWidth, innerHeight)').join('lightsOf(current, innerWidth, innerHeight)');
s = s.split('target.lights(W, H)').join('lightsOf(target, W, H)');
fs.writeFileSync(f, s);
