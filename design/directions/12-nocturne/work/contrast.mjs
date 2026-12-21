// WCAG 2 contrast for the Lucubration palette, round two.  node work/contrast.mjs
// Night text sits on a burnished well whose luminance is capped at Y = 0.020 by the ground shader (it carries the
// light's hue but never more than that): #272727 is that worst case. Lamp-black #15120E is the darkest well.
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const L = h => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const cr = (a, b) => { const x = L(a), y = L(b); return ((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)); };
const worst = '#272727', black = '#15120E', day = '#DCD7CA', dayLit = '#E7E4DB';
const rows = [
  ['night body (book)', '#D3CAB7', 7], ['night Ines', '#E0CFAE', 7], ['night Claude', '#B7C3D3', 7], ['night Codex', '#CBC6DC', 7], ['night Antigravity', '#A2C8B5', 7],
  ['night book-2 (secondary)', '#B4AC9B', 4.5], ['night dim (labels)', '#A39B8A', 4.5], ['night faint (hints)', '#9C9483', 4.5], ['night latent gloss', '#9A958C', 4.5],
  ['night flame (dates, marks)', '#E9A95B', 4.5], ['night occultation as text', '#E0805F', 4.5], ['graph grown-node label', '#A39B8A', 4.5]];
const drows = [['day body', '#28231C', 7], ['day Ines', '#3B2A16', 7], ['day Claude', '#2C4360', 7], ['day Codex', '#463C63', 7], ['day Antigravity', '#1B4436', 7],
  ['day book-2', '#4A4337', 4.5], ['day dim', '#5A5446', 4.5], ['day faint', '#5E5749', 4.5], ['day latent', '#605A4E', 4.5], ['day flame', '#8A4614', 4.5], ['day occultation as text', '#8E3220', 4.5]];
console.log('night, on the worst well (#272727, Y 0.020) and on lamp-black #15120E');
for (const [n, f, min] of rows) { const a = cr(f, worst), b = cr(f, black); console.log(n.padEnd(28), f, a.toFixed(2).padStart(6), b.toFixed(2).padStart(6), a >= min ? 'ok' : 'FAIL <' + min); }
console.log('day, on the shade well #DCD7CA and on north light #E7E4DB');
for (const [n, f, min] of drows) { const a = cr(f, day), b = cr(f, dayLit); console.log(n.padEnd(28), f, a.toFixed(2).padStart(6), b.toFixed(2).padStart(6), a >= min ? 'ok' : 'FAIL <' + min); }
