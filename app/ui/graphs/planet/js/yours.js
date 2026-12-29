// yours.js — your notes are the ring of this world. The books are its land; what you write goes round it, on ruled lines,
// a stretch of the ring for each folder, and turns so that the note you ask for comes to the front.
const TILT = 0.345, ROLL = -0.2, INNER = 1.3, OUTER = 1.66, GAP = 0.055;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2, FRONT = -Math.PI / 2;
const turnBetween = (from, to) => { let d = (to - from) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

export const ring = ({ S, C, reduced, names = () => null, foot = () => null }) => (notes) => {   // names: the boxes the names of the land stand in
  const { count, folders, weight, x, y, r, seen, begun } = notes;
  const lanes = count <= 4 ? 2 : count <= 14 ? 3 : Math.max(4, Math.min(9, Math.round(2.6 + Math.sqrt(count) / 7)));
  const laneR = (l) => INNER + (OUTER - INNER) * (l + 0.5) / lanes;
  // With few notes, place them on the front-facing arc of the ring so none hide behind the globe; smoothly unfold to full TAU as the archive grows.
  const totalArc = count <= 16 ? TAU * 0.48 : count < 40 ? TAU * (0.48 + 0.52 * (count - 16) / 24) : TAU;
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 2), all = share.reduce((a, b) => a + b, 0);
  const gap = folders.length > 1 ? GAP : 0;
  const spans = folders.map((_, k) => totalArc * share[k] / all - gap);
  const angle = new Float32Array(count), lane = new Uint8Array(count), arcs = [];
  // Anchor folder 0 at FRONT and alternate the rest right and left so small archives sit on the front arc and growing to full TAU never jumps.
  let right = FRONT + (spans[0] || 0) / 2 + gap;
  let left = FRONT - (spans[0] || 0) / 2 - gap;
  folders.forEach((f, k) => {
    const span = spans[k], lines = Array.from({ length: lanes }, () => []);
    let from;
    if (k === 0) {
      from = FRONT - span / 2;
    } else if (k % 2 === 1) {
      from = right;
      right += span + gap;
    } else {
      left -= span;
      from = left;
      left -= gap;
    }
    arcs.push({ from, span, mid: from + span / 2, name: f.name, unnamed: Boolean(f.unnamed) });
    if (count <= 16) {
      // Spread few notes cleanly across distinct orbital angles so none stack vertically on the same meridian.
      f.notes.forEach((n, q) => {
        lane[n] = q % lanes;
        const frac = f.notes.length === 1 ? 0.5 : (q + 0.5) / f.notes.length;
        angle[n] = from + span * (0.12 + 0.76 * frac);
      });
    } else {
      f.notes.forEach((n, q) => lines[(q * 5 + Math.floor(q / lanes) * 2) % lanes].push(n));
      lines.forEach((line, l) => {
        // spaced as words are, wide and narrow, from one end of the line to the other
        const wide = line.map((n) => 0.45 + ((n * 0.7548776662) % 1) ** 2 * 1.9), full = wide.reduce((a, b) => a + b, 0) || 1; let s = 0;
        line.forEach((n, q) => { lane[n] = l; angle[n] = from + span * (0.02 + 0.96 * (s + wide[q] / 2) / full); s += wide[q]; });
      });
    }
  });
  let turn = 0, goal = 0, drift = 0, shown = 1, stood = '', last = '', after = null, drawnNames = [];   // after: what to bring, while the globe comes to rest
  let cx = 0, cy = 0, cz = 3, cc = 9;
  const e1 = [Math.cos(ROLL), Math.sin(ROLL), 0], e2 = [-Math.sin(ROLL) * TILT, Math.cos(ROLL) * TILT, Math.sqrt(1 - TILT * TILT)];
  // a place on the ring in the window: [x, y, how large, seen]
  const place = (a, R, out) => {
    const c = Math.cos(a + turn + drift) * R, s = Math.sin(a + turn + drift) * R;
    const px = cx + c * e1[0] + s * e2[0], py = cy + c * e1[1] + s * e2[1], pz = cz + s * e2[2];
    out[0] = S.vcx + px * C.fpx / pz; out[1] = S.vcy - py * C.fpx / pz; out[2] = cz / pz;
    const pc = px * cx + py * cy + pz * cz, pp = px * px + py * py + pz * pz, disc = pc * pc - pp * (cc - 1.012);
    out[3] = disc > 0 && (pc - Math.sqrt(disc)) / pp < 1 ? 0 : 1;
    return out;
  };
  const p = [0, 0, 1, 1], size = count <= 4 ? 5.6 : count <= 14 ? 4.0 : Math.max(0.9, Math.min(3.1, 13 / Math.pow(count, 0.36)));
  // where the names stand now, in whole pixels, four numbers each
  const taken = () => { const b = names(), out = []; for (let k = 0; b && k < b.n * 4; k++) out.push(Math.round(b.arr[k])); return out; };
  const behind = (k, b) => { for (let i = 0; i < b.length; i += 4) if (x[k] > b[i] - r[k] && x[k] < b[i + 2] + r[k] && y[k] > b[i + 1] - r[k] && y[k] < b[i + 3] + r[k]) return true; return false; };
  const back = (a) => Math.sin(a + turn + drift) > 0;
  // the turn that has the most of these notes in the free part of the window, nearest to its middle
  function aim({ list, free }) {
    const now = turn + drift; let best = -Infinity, to = now;
    for (let q = 0; q < 120; q++) {
      const t = TAU * q / 120; let score = 0;
      for (const k of list) {
        place(angle[k] + t - now, laneR(lane[k]), p);
        const dx = Math.abs(p[0] - free.x - free.w / 2) / free.w, dy = Math.abs(p[1] - free.y - free.h / 2) / free.h;
        score += (p[3] ? 1 : 0) + (p[3] && dx < 0.44 && dy < 0.46 ? 2 : 0) + p[2] - dx * 0.8;
      }
      if (score > best) { best = score; to = t; }
    }
    goal = turn + turnBetween(now, to);
  }
  function line(pen, R, a0, a1) {
    const steps = Math.max(6, Math.ceil((a1 - a0) / 0.03)); let on = false;
    for (let k = 0; k <= steps; k++) { place(a0 + (a1 - a0) * k / steps, R, p); if (!p[3]) { on = false; continue; } if (on) pen.lineTo(p[0], p[1]); else pen.moveTo(p[0], p[1]); on = true; }
  }
  return {
    ink: '#fffaf0', halo: 'rgba(14, 12, 20, .82)', thread: '#fff6df', titleSize: 20,
    font: (px) => `400 ${px}px "La Belle Aurore", "EB Garamond", cursive`,
    moving: () => !!after || Math.abs(goal - turn) > 1e-3 || (shown > 0 && taken().join() !== stood),
    step(dt, wind) {
      const E = C.Ew, d = (v) => -(v[0] * E[0] + v[1] * E[1] + v[2] * E[2]);
      cx = d(C.R); cy = d(C.U); cz = d(C.F); cc = cx * cx + cy * cy + cz * cz;
      if (after) { aim(after); if (reduced || (after.left -= dt) <= 0) after = null; }   // from where the globe stands now
      if (Math.abs(goal - turn) > 1e-3 && !reduced) turn += (goal - turn) * (1 - Math.exp(-dt / 0.28)); else turn = goal;
      if (!reduced) drift += dt * wind * 0.006;
      shown = (1 - ss(0.5, 1.15, C.rel)) * (1 - Math.min(1, S.morph * 3));
      const now = [cx.toFixed(4), cy.toFixed(4), cz.toFixed(4), C.fpx, S.vcx, S.vcy, shown.toFixed(3), (turn + drift).toFixed(5), stood = taken().join()].join();
      if (now === last) return false;
      last = now;
      for (let k = 0; k < count; k++) { place(angle[k], laneR(lane[k]), p); x[k] = p[0]; y[k] = p[1]; r[k] = size * (0.72 + 0.75 * Math.sqrt(weight[k])) * p[2]; seen[k] = p[3] * shown; }
      return true;
    },
    under(pen, dim) {
      if (shown <= 0) return;
      pen.strokeStyle = '#f3ead2'; pen.lineWidth = 0.7;
      // a folder's stretch is ruled when its first note comes, from its middle to both ends
      const to = (pen, R) => arcs.forEach((a, f) => { if (begun[f] > 0) line(pen, R, a.mid - a.span * begun[f] / 2, a.mid + a.span * begun[f] / 2); });
      for (let l = 0; l < lanes; l++) { pen.globalAlpha = shown * (0.3 - 0.16 * dim); pen.beginPath(); to(pen, laneR(l)); pen.stroke(); }
      pen.globalAlpha = shown * (0.62 - 0.3 * dim); pen.lineWidth = 1;
      pen.beginPath(); to(pen, INNER - 0.012); to(pen, OUTER + 0.012); pen.stroke();
      pen.globalAlpha = 1;
      // the lines stop at a name, as the routes on the land do
      const b = taken(); for (let k = 0; k < b.length; k += 4) pen.clearRect(b[k], b[k + 1], b[k + 2] - b[k], b[k + 3] - b[k + 1]);
    },
    dots(pen, shade) {
      // the ring turns, and a note goes by behind a name; but one that stands out is always in sight
      const b = angle.some((_, k) => shade(k) < 1) ? [] : taken(); pen.fillStyle = '#fffaf0';
      for (let k = 0; k < count; k++) {
        if (seen[k] <= 0.01) continue;
        const s = shade(k); pen.globalAlpha = seen[k] * s * (behind(k, b) ? 0.15 : back(angle[k]) ? 0.75 : 1);
        pen.beginPath(); pen.arc(x[k], y[k], r[k], 0, TAU); pen.fill();
      }
      pen.globalAlpha = 1;
    },
    /** Where names stand already, [left, top, right, bottom] each: yours.js writes none over them. */
    others: () => { const b = taken(); return [...(S.ringed || []), ...Array.from({ length: b.length / 4 }, (_, k) => b.slice(4 * k, 4 * k + 4))]; },
    drawn: () => drawnNames.slice(),
    names(pen, shade) {
      S.ringed = []; // where these stand in the window: the names on the land keep clear of them (labels.js)
      drawnNames = [];
      if (shown <= 0) return;
      const basePx = Math.round(21 * S.uiScale);
      pen.textBaseline = 'alphabetic'; pen.lineJoin = 'round';
      const fb = foot?.();
      const hitsFoot = (x0, y0, x1, y1) => fb && x0 < fb.right && x1 > fb.left && y0 < fb.bottom && y1 > fb.top;
      const margin = 8;
      const insideView = (b) => b[0] >= margin && b[2] <= S.W - margin && b[1] >= margin && b[3] <= S.H - margin;
      const tryArc = (a, anchor, px) => {
        const prePx = Math.max(12, Math.round(px * 0.78));
        const mainFont = this.font(px), preFont = this.font(prePx);
        const R = OUTER + 0.055;
        const atSep = a.name.indexOf(' · '), preEnd = atSep > 0 ? atSep + 3 : 0;
        const letters = [...a.name], widths = [], isPre = [];
        let seenChars = 0;
        for (let i = 0; i < letters.length; i++) {
          const pre = preEnd > 0 && seenChars < preEnd;
          isPre.push(pre); pen.font = pre ? preFont : mainFont;
          widths.push(pen.measureText(letters[i]).width);
          seenChars += letters[i].length;
        }
        const full = widths.reduce((s, w) => s + w, 0);
        const q = [0, 0, 0, 0]; place(anchor, R, q); const near = [0, 0, 0, 0]; place(anchor + 0.01, R, near);
        const speed = Math.hypot(near[0] - q[0], near[1] - q[1]) / 0.01, dir = near[0] < q[0] ? -1 : 1, above = q[1] < S.vcy - cy * C.fpx / cz;
        if (speed < 1) return null;
        let t = anchor - dir * full / speed / 2; const glyphs = [];
        for (let k = 0; k < letters.length; k++) {
          place(t, R, q); place(t + dir * 0.004, R, near); const v = Math.hypot(near[0] - q[0], near[1] - q[1]) / 0.004;
          const step = dir * widths[k] / Math.max(1, v); place(t + step / 2, R, q); place(t + step / 2 + dir * 0.004, R, near);
          if (!q[3]) return null;
          glyphs.push([letters[k], q[0], q[1], Math.atan2(near[1] - q[1], near[0] - q[0]), widths[k], isPre[k]]); t += step;
        }
        const drop = above ? 0 : px * 0.72;
        const boxes = glyphs.map(([, gx, gy, rot, w]) => { const bx = gx - Math.sin(rot) * drop, by = gy + Math.cos(rot) * drop; return [bx - w / 2 - 5, by - px * 0.8, bx + w / 2 + 5, by + px * 0.4]; });
        if (!boxes.every(insideView)) return null;
        if (fb && boxes.some((b) => hitsFoot(b[0], b[1], b[2], b[3]))) return null;
        if (S.ringed.length && boxes.some((b) => S.ringed.some((o) => b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3]))) return null;
        return { glyphs, boxes, drop, mainFont, preFont };
      };
      const offsets = [0, 0.22, -0.22, 0.38, -0.38];
      arcs.forEach((a, f) => {
        if (a.unnamed) return;
        let placed = null;
        for (const scale of [1, 0.86]) {
          const px = Math.max(13, Math.round(basePx * scale));
          for (const off of offsets) {
            placed = tryArc(a, a.mid + a.span * off, px);
            if (placed) break;
          }
          if (placed) break;
        }
        if (!placed) return;
        if (shown > 0.3) S.ringed.push(...placed.boxes);
        drawnNames.push(a.name);
        for (const pass of [0, 1]) for (const [c, gx, gy, rot, w, pre] of placed.glyphs) {
          pen.save(); pen.translate(gx, gy); pen.rotate(rot); pen.globalAlpha = shown * shade(f) * (pre ? 0.86 : 1);
          pen.font = pre ? placed.preFont : placed.mainFont;
          if (pass) { pen.fillStyle = '#fff4d8'; pen.fillText(c, -w / 2, placed.drop); } else { pen.strokeStyle = 'rgba(12, 10, 18, .7)'; pen.lineWidth = pre ? 3.5 : 4; pen.strokeText(c, -w / 2, placed.drop); }
          pen.restore();
        }
      });
      pen.globalAlpha = 1;
    },
    bring(list, free) { after = { list, free, left: reduced ? 0 : 1.2 }; },
    view: () => goal,
    giveBack: (v) => { after = null; if (v !== null) goal = v; },
  };
};
