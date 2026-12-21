/* agents.js — Sheet 1, Reports (agent memory).
   Three lights and what each has reported. Nothing on this sheet was surveyed by Ines unless it is drawn in firm line.
   The chart: east is time, north is the confidence the light itself states. A hypothesis is a track, re-surveyed at each notice. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  const KINDS = [['hypotheses', 'hypotheses'], ['understanding', 'understanding'], ['interpretations', 'readings'], ['research', 'research'], ['audit', 'what it believes of you']];
  // ── the audit, from design/studies/interaction (memory lab, VI): what each light believes of the surveyor ──
  // Each belief: how it was learned (she said / counted / inferred) and what the light does because of it.
  const BELIEFS = [
    { id: 'b1', who: 'claude', src: 'cl-u-08', basis: 'said', conf: 0.9, text: 'You do not want to be interpreted. You want to be told what a passage is doing.', how: 'You said so on 4 March 2025, and sharpened it after the argument of 2 November.', does: 'When I have an inference about your life I give the observations separately and leave them unjoined unless you join them.' },
    { id: 'b2', who: 'claude', src: 'cl-u-02', basis: 'inferred', conf: 0.6, text: 'You record a loss by its effect on the records, and step around the scene of it.', how: 'Inferred from the manuscripts: deaths off the page, Len only as handwriting; and your entry for 27 February 2016.', does: 'I do not propose scenes in which somebody is simply lost.' },
    { id: 'b3', who: 'claude', src: 'cl-u-03', basis: 'inferred', conf: 0.7, text: 'Your jokes are how you test whether a sentence about grief is true.', how: 'Inferred from your annotations first, then from the fiction.', does: 'I never mark a comic line near grief for cutting.' },
    { id: 'b4', who: 'claude', src: 'cl-u-09', basis: 'inferred', conf: 0.65, text: 'Tobias is the standard you hold us to, and you have not answered his last letter.', how: 'Inferred from his letters, the title essay, and your list for today.', does: 'I mention the brush only if you do.' },
    { id: 'b5', who: 'codex', src: 'cx-u-10', basis: 'said', conf: 0.99, text: 'You want counts without interpretation.', how: '“Do not interpret. Count.” Your first instruction, 15 March 2025, kept at the head of my file.', does: 'When you ask why, I answer when.' },
    { id: 'b6', who: 'codex', src: 'cx-u-05', basis: 'counted', conf: 0.91, text: 'You write fiction before one o’clock and essays after four. Sundays are for letters.', how: 'Counted from commit timestamps: 91% and 84%.', does: 'I hold long reports until the afternoon, and send nothing about the novels on a Sunday.' },
    { id: 'b7', who: 'codex', src: 'cx-u-02', basis: 'counted', conf: 0.95, text: 'You revise by subtraction. No revised chapter is longer than its first draft.', how: 'Counted: median change −18% across revised chapters.', does: 'I tell you when a chapter has grown since its draft.' },
    { id: 'b8', who: 'codex', src: 'cx-h-02', basis: 'counted', conf: 0.93, text: 'Your long gaps begin within a week of three dates in the year.', how: 'Counted from the Datum repository; you acknowledged it on 21 June 2025.', does: 'I report the dates as dates. I do not ask what they are.' },
    { id: 'b9', who: 'antigravity', src: 'ag-u-06', basis: 'inferred', conf: 0.7, text: 'Going there works on you: when you handle the thing, something moves.', how: 'Inferred from three cases: the Bell Rock, the plateau, the ping-pong ball.', does: 'I propose journeys and rank them. On 10 November I moved Taunton to the top of the list and did not tell you why.' },
    { id: 'b10', who: 'antigravity', src: 'ag-u-01', basis: 'inferred', conf: 0.75, text: 'You think with instruments. An abstraction is not real to you until it has a handle.', how: 'Inferred from the Christmas 2012 entry onwards; confirmed, I think, by the experiment of September 2025.', does: 'I bring you apparatus before theories.' },
    { id: 'b11', who: 'antigravity', src: 'ag-u-05', basis: 'inferred', conf: 0.6, text: 'You trust a single lit point, not a lit field: you abandon synoptic books.', how: 'Inferred from reading progress: Humboldt at 12 per cent, Lucretius at 40.', does: 'I recommend books that work from one instrument before books that survey everything.' },
    { id: 'b12', who: 'antigravity', src: 'ag-u-08', basis: 'said', conf: 0.8, text: 'You dismiss my connections when they are made of resemblance, not of fact.', how: 'From your verdicts: Thule, the Fresnel lens, the salted vellum.', does: 'I check the facts under an emblem before I bring it to you.' },
  ];
  const BASIS = { said: 'she said so', counted: 'counted', inferred: 'inferred' };
  const REPLY = {
    revoke: { claude: b => `Extinguished. I no longer hold that ${b.text.charAt(0).toLowerCase() + b.text.slice(1).replace(/\.$/, '')}. I will stop: ${b.does.charAt(0).toLowerCase() + b.does.slice(1)} The record that I once held it stays on this notice, struck through.`, codex: () => 'Deleted from my working file, 14 December 2026. The behaviour that depended on it is switched off. The entry remains on the notice as extinguished.', antigravity: b => `Gone. That was doing more work than I admitted. ${b.id === 'b9' ? 'I have put Taunton back where it was, and next time I rank a journey I will say why.' : 'I will not use it again.'}` },
    correct: { claude: () => 'I have replaced my sentence with yours. It is held as something you said, in your words; I will not paraphrase it.', codex: () => 'Replaced. Basis changed from inferred to stated by you, 14 December 2026.', antigravity: () => 'Yours is better. I have kept it as you wrote it.' },
    confirm: { claude: () => 'Thank you. I will still say it is mine when I use it.', codex: () => 'Recorded as confirmed by you, 14 December 2026.', antigravity: () => 'Good. Then I can lean on it.' },
  };
  const bel = {}, auditLog = [];   // her answers this session
  BELIEFS.forEach(b => { b.kind = 'belief'; b.agent = b.who; });
  const T0 = new Date(A.meta.alexandriaSince + 'T00:00'), T1 = new Date(E.DATUM + 'T00:00'), SPAN = T1 - T0;
  let root, chartEl, listEl, mainEl, sideEl, lightsEl, agent = 'claude', kind = 'hypotheses', cur = null, timer = 0;
  const verd = {};   // verdicts given this session
  const mem = ag => A.agent(ag).memory;
  const itemsOf = (ag, k) => k === 'audit' ? BELIEFS.filter(b => b.who === ag) : mem(ag)[k];
  const getX = id => BELIEFS.find(b => b.id === id) || A.get(id);
  const human = x => verd[x.id] || x.human || null;
  const status = x => verd[x.id] ? ({ confirmed: 'confirmed-by-human', rejected: 'rejected-by-human' }[verd[x.id].stance] || x.status) : x.status;

  // the hydrographer's abbreviations
  function grade(x) {
    switch (status(x)) {
      case 'confirmed-by-human': return { ab: 'surveyed', long: 'surveyed: confirmed by I.V.', firm: true };
      case 'rejected-by-human': return { ab: 'struck off', long: 'struck off the chart by I.V.', dead: true };
      case 'abandoned': return { ab: 'E.D.', long: 'existence doubtful: withdrawn by the light itself', dead: true };
      case 'supported': return { ab: 'P.A.', long: 'position approximate: supported, unexamined' };
      case 'weakened': return { ab: 'P.D.', long: 'position doubtful: weakened' };
      default: return { ab: 'Rep.', long: 'reported: open, unexamined' };
    }
  }
  const dash = { claude: '6 4', codex: '1.5 3.2', antigravity: '7 3 1.5 3' };
  const cf = c => c >= .995 ? '1·0' : '·' + String(Math.round(c * 100)).padStart(2, '0');
  const no = x => x.kind === 'belief' ? BELIEFS.filter(b => b.who === x.who).indexOf(x) + 1 : +x.id.split('-').pop();
  const titleOf = x => x.claim || x.title || x.question || (bel[x.id] && bel[x.id].text) || x.text;
  const dateOf = x => x.created || x.updated || x.date;

  // ── the chart of dangers ──────────────────────────────────────────────────
  // Her coast runs along the foot of the sheet; the three lights stand on it. Each light's reports lie in its own
  // sector as dangers: BEARING is when it reported (the beam sweeps from its first report to its latest), RANGE is the
  // confidence the light states (a sure light claims to carry far). Every danger is drawn at the size of its doubt.
  // Open reports are pecked magenta rocks with a dotted danger line; what she surveyed is firm black; what she
  // struck off, or the light withdrew, lies as a wreck. Shoal tints gather where a light's open reports crowd.
  const LX = { claude: .2, codex: .5, antigravity: .8 };
  const SPANDEG = 128;
  let coastKey = '', coastSvg = '';
  function geom(W, H) {
    const R = Math.min(H - 100, W * .3), foot = H - 40;
    return { R, foot, at: ag => [W * LX[ag], foot] };
  }
  // bearing is the order of reporting: the beam turns one step for each new report
  const order = {};
  E.agentIds.forEach(ag => { const hs = A.agent(ag).memory.hypotheses.slice().sort((p, q) => p.history[0].date < q.history[0].date ? -1 : 1); hs.forEach((x, i) => order[x.id] = (i + .5) / hs.length); });
  function place(ag, id, conf, g) {
    const t = order[id], deg = -SPANDEG / 2 + t * SPANDEG;
    const [lx, ly] = g.at(ag), r = 26 + E.clamp(conf, 0, 1) * (g.R - 26);
    return E.polar(lx, ly, r, deg);
  }
  function drawChart() {
    const W = chartEl.clientWidth, H = chartEl.clientHeight; if (W < 200 || H < 120) return;
    const svg = chartEl.querySelector('svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const g = geom(W, H);
    let o = '';
    // the shoals: where open reports crowd
    const cell = 8, gw = Math.ceil(W / cell) + 1, gh = Math.ceil(H / cell) + 1, pts = [];
    E.agentIds.forEach(ag => mem(ag).hypotheses.forEach(x => { const gr = grade(x); if (gr.dead) return; const [px, py] = place(ag, x.id, x.confidence, g); pts.push([px / cell, py / cell, ag === agent ? 1 : .55]); }));
    const fld = E.densityField(pts, gw, gh, 4.2, p => p[2]);
    const iso = lv => E.isolines(fld, gw, gh, lv).map(l => E.pathD(E.chaikin(l.pts.map(p => [p[0] * cell, p[1] * cell]), l.closed, 2), l.closed)).join('');
    o += `<path class="tint t1" d="${iso(.5)}" fill-rule="evenodd"/><path class="tint t2" d="${iso(1.15)}" fill-rule="evenodd"/><path class="iso dot" d="${iso(.25)}"/><path class="iso" d="${iso(.5)}"/>`;
    // her coast, with the three lights on its headlands
    const ck = W + 'x' + H;
    if (ck !== coastKey) { coastKey = ck; const nz = E.noise(29);
      coastSvg = E.coast(W, H, (x, y) => { let hd = 0; E.agentIds.forEach(ag => { const [lx] = g.at(ag); hd = Math.max(hd, Math.exp(-(((x - lx) / 70) ** 2)) * 30); });
        return (y - (g.foot - 2 - hd)) / 14 + (nz(x / 70, y / 70) - .5) * 1.2 + (nz(x / 18, y / 18, 2) - .5) * .3; }, { cell: 5, seed: 5, lines: 3 }); }
    o += '<g class="coastg">' + coastSvg + '</g>';
    o += `<text class="coastn" x="${W * .35}" y="${H - 9}" text-anchor="middle">THE SURVEYOR’S COAST</text>`;
    // the current light's sector: range arcs at quarters of confidence, and the limits of its beam
    { const [lx, ly] = g.at(agent);
      [.25, .5, .75, 1].forEach(c => { const r = 26 + c * (g.R - 26), [ax, ay] = E.polar(lx, ly, r, -SPANDEG / 2), [bx, by] = E.polar(lx, ly, r, SPANDEG / 2);
        o += `<path class="arc" stroke-dasharray="${dash[agent]}" d="M${E.f1(ax)} ${E.f1(ay)}A${E.f1(r)} ${E.f1(r)} 0 0 1 ${E.f1(bx)} ${E.f1(by)}"/><text class="arcl" x="${E.f1(bx + 5)}" y="${E.f1(by + 3)}">${cf(c)}</text>`; });
      [-SPANDEG / 2, SPANDEG / 2].forEach((d, i) => { const [ex, ey] = E.polar(lx, ly, g.R + 12, d); o += `<line class="lim" x1="${lx}" y1="${ly}" x2="${E.f1(ex)}" y2="${E.f1(ey)}"/><text class="arcl i" x="${E.f1(i ? Math.min(ex, W - 44) : Math.max(ex, 84))}" y="${E.f1(Math.max(ey - 6, 14))}" text-anchor="${i ? 'start' : 'end'}">${i ? 'latest' : 'first report'}</text>`; }); }
    // the dangers
    const labs = [], boxes = [];
    E.agentIds.forEach(ag => { E.lights[ag]; mem(ag).hypotheses.forEach(x => {
      const gr = grade(x), hm = human(x), near = ag === agent, hist = x.history;
      const P = hist.map(n => place(ag, x.id, n.confidence, g));
      // its re-surveys walk it in and out along its bearing; after her word the line is firm
      let trk = '', firm = '';
      for (let i = 1; i < P.length; i++) { const seg = `M${E.f1(P[i - 1][0])} ${E.f1(P[i - 1][1])}L${E.f1(P[i][0])} ${E.f1(P[i][1])}`; if (hm && hist[i].date >= hm.date) firm += seg; else trk += seg; }
      const [cx, cy] = P[P.length - 1], doubt = 3 + (1 - x.confidence) * 15;
      let gg = `<g class="dz ${near ? 'near' : 'far'}${cur === x.id ? ' sel' : ''}${gr.dead ? ' dead' : ''}${gr.firm ? ' firm' : ''}" data-id="${x.id}" data-agent="${ag}"><circle class="hit" cx="${E.f1(cx)}" cy="${E.f1(cy)}" r="${E.f1(Math.max(doubt, 9))}"/>`;
      if (trk) gg += `<path class="trk" stroke-dasharray="${dash[ag]}" d="${trk}"/>`;
      if (firm) gg += `<path class="trkf" d="${firm}"/>`;
      if (gr.dead) gg += `<path class="wreck" transform="translate(${E.f1(cx)} ${E.f1(cy)})" d="M-8 0H8M-4.5 -4V4M0 -5.5V5.5M4.5 -4V4"/>`;
      else if (gr.firm) gg += `<circle class="dl firm" cx="${E.f1(cx)}" cy="${E.f1(cy)}" r="${E.f1(doubt)}"/><path class="rock firm" transform="translate(${E.f1(cx)} ${E.f1(cy)})" d="M-4 0H4M0 -4V4M-2.8 -2.8L2.8 2.8M2.8 -2.8L-2.8 2.8"/>`;
      else gg += `<circle class="dl" cx="${E.f1(cx)}" cy="${E.f1(cy)}" r="${E.f1(doubt)}"/><path class="rock" transform="translate(${E.f1(cx)} ${E.f1(cy)})" d="M-3.5 0H3.5M0 -3.5V3.5"/>`;
      if (hm) { gg += `<path class="iv" d="M${E.f1(cx - 4)} ${E.f1(cy - doubt - 9)}L${E.f1(cx + 4)} ${E.f1(cy - doubt + 1)}"/>`; }
      gg += '</g>';
      o += gg;
      if (near) labs.push({ x, gr, cx, cy, doubt });
      boxes.push([cx - doubt, cy - doubt, cx + doubt, cy + doubt]);
    }); });
    // lettering for this light's dangers: number and grade at the danger, the claim where it fits
    const hit = b => boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) || b[0] < 4 || b[2] > W - 4 || b[1] < 2 || b[3] > g.foot - 30;
    labs.sort((p, q) => (q.x.id === cur) - (p.x.id === cur) || q.x.confidence - p.x.confidence).forEach(L => {
      const t = titleOf(L.x), short = t.length > 34 ? t.slice(0, 34).replace(/\s+\S*$/, '') + '…' : t;
      const g1 = `${no(L.x)} ${L.gr.ab}`, w1 = g1.length * 6.6 + 4, w2 = short.length * 6.9;
      for (const [dx, anc] of [[L.doubt + 6, 'start'], [-L.doubt - 6, 'end']]) {
        const x0 = anc === 'start' ? L.cx + dx : L.cx + dx - Math.max(w1, w2), b = [x0, L.cy - 12, x0 + Math.max(w1, w2), L.cy + 17];
        const b1 = [x0, L.cy - 12, x0 + w1, L.cy + 3];
        if (!hit(b)) { boxes.push(b); o += `<g class="dlab${L.x.id === cur ? ' sel' : ''}" data-id="${L.x.id}" data-agent="${agent}"><text class="dg1${L.gr.firm ? ' firm' : ''}${L.gr.dead ? ' dead' : ''}" x="${E.f1(L.cx + dx)}" y="${E.f1(L.cy)}" text-anchor="${anc}">${g1}</text><text class="dg2${L.gr.dead ? ' dead' : ''}" x="${E.f1(L.cx + dx)}" y="${E.f1(L.cy + 15)}" text-anchor="${anc}">${E.esc(short)}</text></g>`; return; }
        if (!hit(b1)) { boxes.push(b1); o += `<g class="dlab${L.x.id === cur ? ' sel' : ''}" data-id="${L.x.id}" data-agent="${agent}"><text class="dg1${L.gr.firm ? ' firm' : ''}${L.gr.dead ? ' dead' : ''}" x="${E.f1(L.cx + dx)}" y="${E.f1(L.cy + 4)}" text-anchor="${anc}">${g1}</text></g>`; return; }
      }
    });
    // the lights themselves: tower, flare, name and character (the flare is lit by the light's own rhythm, in js)
    E.agentIds.forEach(ag => { const [lx, ly] = g.at(ag), L = E.lights[ag];
      o += `<g class="lh${ag === agent ? ' on' : ''}" data-agent="${ag}" transform="translate(${E.f1(lx)} ${E.f1(ly)})"><circle class="beam" r="26"/><path class="flr" d="M0 0C-3 -8 -3 -14 0 -22C3 -14 3 -8 0 0Z" transform="rotate(22)"/><circle class="tw" r="3.2"/><circle class="twd" r="1"/><text class="lhn" x="9" y="16">${L.name}</text><text class="lhc" x="9" y="29">${L.code}</text></g>`; });
    o += `<text class="band" x="6" y="14">Range is the confidence a light states; bearing is when it reported. Each danger is drawn at the size of its doubt.</text>`;
    svg.innerHTML = o;
    svg.dataset.agent = agent;
  }

  // ── the three lights ──────────────────────────────────────────────────────
  function drawLights() {
    lightsEl.innerHTML = '';
    E.agentIds.forEach(id => {
      const ag = A.agent(id), L = E.lights[id], M = ag.memory, n = M.hypotheses.length + M.understanding.length + M.interpretations.length + M.research.length;
      const b = h('button', { class: 'lt' + (id === agent ? ' on' : ''), 'data-agent': id, onclick: () => go(id) },
        h('span', { class: 'lt-fl', html: E.flare() }),
        h('span', { class: 'lt-nm', text: L.name }),
        h('span', { class: 'lt-ch', html: `${L.code}&ensp;${E.charStrip(id, 3.2, 6)}` }),
        h('span', { class: 'lt-sub ital', text: `${ag.temperament}. ${L.gloss}. ${n} reports.` }));
      lightsEl.append(b);
      if (id === agent) {
        const self = h('div', { class: 'lt-self', 'data-agent': id }, h('span', { class: 'rule-v' }), h('div', { class: 'caps', text: 'Of itself' }), h('p', { class: 'agent-voice', text: ag.self }),
          h('p', { class: 'ital', text: 'Manner: ' + ag.manner.join('; ') + '.' }));
        lightsEl.append(self);
      }
    });
  }
  function blink() {
    const t = Math.floor(performance.now() / 1000);
    lightsEl.querySelectorAll('.lt').forEach(b => { b.querySelector('.lt-fl').style.opacity = E.lit(b.dataset.agent, t) ? 1 : .16; });
    chartEl.querySelectorAll('.lh').forEach(b => b.classList.toggle('lit', !!E.lit(b.dataset.agent, t)));
  }

  // ── the list, and the plan of one report ──────────────────────────────────
  function drawList() {
    listEl.innerHTML = '';
    const tabs = h('div', { class: 'rp-tabs ital' });
    KINDS.forEach(([k, name], i) => { tabs.append(h('button', { class: 'lnk' + (k === kind ? ' on' : ''), text: `${name} ${itemsOf(agent, k).length}`, onclick: () => { kind = k; go(agent, itemsOf(agent, k)[0].id); } }), i < KINDS.length - 1 ? ' · ' : ''); });
    const body = h('div', { class: 'rp-items', 'data-agent': agent });
    itemsOf(agent, kind).forEach(x => {
      const g = kind === 'hypotheses' ? grade(x) : null;
      const b = h('button', { class: 'rp-it' + (x.id === cur ? ' on' : '') + (g && g.dead ? ' dead' : '') + (g && g.firm ? ' firm' : ''), 'data-id': x.id, onclick: () => go(agent, x.id) },
        h('span', { class: 'no', text: no(x) }), h('span', { class: 't', text: titleOf(x) }),
        h('span', { class: 'gr' + (g && g.firm ? ' firm' : ''), html: g ? `${g.ab}` : kind === 'audit' ? (bel[x.id] ? { confirmed: 'true', corrected: 'hers', revoked: 'ext.' }[bel[x.id].state] : BASIS[x.basis]) : x.confidence != null ? cf(x.confidence) : E.snd(dateOf(x)) }));
      if (kind === 'audit' && bel[x.id] && bel[x.id].state === 'revoked') b.classList.add('dead');
      body.append(b);
    });
    listEl.append(tabs, body);
    const on = body.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }

  function notices(list, withConf) {
    const el = h('div', { class: 'ntm' });
    let prev = null;
    list.forEach((n, i) => {
      el.append(h('div', { class: 'ntm-row' },
        h('span', { class: 'ntm-no', text: `${String(i + 1).padStart(2, '0')}/${n.date.slice(2, 4)}` }),
        h('span', { class: 'ntm-d', html: `${A.formatDate(n.date)} ${E.snd(n.date)}` + (withConf ? `<span class="ntm-c">${prev != null ? cf(prev) + ' → ' : ''}${cf(n.confidence)}</span>` : '') }),
        h('p', { class: 'agent-voice', text: n.note })));
      prev = n.confidence;
    });
    return el;
  }
  function head(x, what) {
    const L = E.lights[agent];
    return h('div', { class: 'rp-head' }, h('span', { html: E.flare() }), h('span', { class: 'light-name', html: `<b>${L.name}</b> · ${L.code}` }),
      h('span', { class: 'ital', html: `${what} ${no(x)} · ${A.formatDate(dateOf(x))} ${E.snd(dateOf(x))}` }));
  }
  function drawItem() {
    if (kind === 'audit') return drawAudit();
    const x = A.get(cur); mainEl.innerHTML = ''; sideEl.innerHTML = ''; mainEl.scrollTop = 0; sideEl.scrollTop = 0;
    mainEl.dataset.agent = sideEl.dataset.agent = agent;
    if (kind === 'hypotheses') {
      const g = grade(x), hm = human(x);
      mainEl.append(head(x, 'Hypothesis'),
        h('div', { class: 'rp-claim' + (g.dead ? ' dead' : '') + (g.firm ? ' firm' : '') }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice big', text: x.claim })),
        h('div', { class: 'rp-grade' }, h('span', { class: 'grade' + (g.firm ? ' firm' : ''), text: g.ab }), h('span', { class: 'ital', text: `${g.long}. Confidence ${cf(x.confidence)}${x.history.length > 1 ? ', first stated at ' + cf(x.history[0].confidence) : ''}.` })));
      if (hm) mainEl.append(h('blockquote', { class: 'rp-hers' }, h('p', { class: 'hers', html: '“' + E.md(hm.text) + '”' }), h('div', { class: 'ital', html: `I.V., ${A.formatDate(hm.date)} ${E.snd(hm.date)} · ${E.esc(hm.stance)}` })));
      else if (!g.dead) {
        const vb = h('div', { class: 'verbs' });
        [['survey it', 'Enter', 'confirmed'], ['contest', 'c', 'contested'], ['strike off', 'x', 'rejected']].forEach(([t, k, st]) => vb.append(h('button', { class: 'verb', html: `${t}<kbd>${k}</kbd>`, onclick: () => verdict(st) })));
        mainEl.append(h('div', { class: 'ital unex', text: 'Unexamined. She has not replied.' }), vb);
      }
      mainEl.append(h('div', { class: 'caps sec', text: 'Notices to Mariners' }), h('div', { class: 'ital', text: 'Each re-survey of this report, by the light that made it.' }), notices(x.history, true));
      sideEl.append(h('div', { class: 'caps', text: 'Soundings taken' }), h('div', { class: 'ital', text: 'What it rests on. The places are hers or the books’; the remarks are the light’s.' }));
      x.evidence.forEach(ev => {
        const row = h('div', { class: 'ev ' + (ev.weight > 0 ? 'for' : ev.weight < 0 ? 'against' : 'nil') },
          h('span', { class: 'ev-w', text: ev.weight > 0 ? '+' : ev.weight < 0 ? '−' : '○', title: ev.weight > 0 ? 'bears it out' : ev.weight < 0 ? 'tells against' : 'does not bear either way' }),
          h('div', {}, h('p', { class: 'agent-voice', text: ev.note }), A.get(ev.ref) || FS.sheet(ev.ref) ? FS.brg(ev.ref) : h('span', { class: 'ital', text: ev.ref })));
        sideEl.append(row);
      });
      const fx = A.discoveries.filter(d => (d.nodes || []).includes(x.id) || JSON.stringify(d).includes('"' + x.id + '"'));
      if (fx.length) { sideEl.append(h('div', { class: 'caps sec', text: 'Fixes it enters' })); fx.slice(0, 3).forEach(d => sideEl.append(FS.brg(d.id, d.title))); }
    } else if (kind === 'understanding') {
      mainEl.append(head(x, 'Understanding'), h('div', { class: 'rp-claim' }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice big', text: x.title }), h('p', { class: 'agent-voice body', html: E.md(x.text) })),
        h('div', { class: 'rp-grade' }, h('span', { class: 'grade', text: 'Rep.' }), h('span', { class: 'ital', text: `What the light believes it knows of her. Last corrected ${A.formatDate(x.updated)}. Unexamined.` })));
      sideEl.append(h('div', { class: 'caps', text: 'Notices to Mariners' }), h('div', { class: 'ital', text: 'How this understanding has been corrected.' }), notices(x.revisions, false));
    } else if (kind === 'interpretations') {
      mainEl.append(head(x, 'Reading'), h('div', { class: 'rp-claim' }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice big', text: x.title }), h('p', { class: 'agent-voice body', html: E.md(x.text) })),
        h('div', { class: 'rp-grade' }, h('span', { class: 'grade', text: x.confidence >= .8 ? 'P.A.' : x.confidence >= .5 ? 'Rep.' : 'P.D.' }), h('span', { class: 'ital', text: `A reading, laid beside the passage and never on it. Confidence ${cf(x.confidence)}.` })));
      sideEl.append(h('div', { class: 'caps', text: 'The place read' }), FS.brg(x.target));
      const txt = (A.textOf(x.target) || '').trim();
      if (txt) { const prov = A.provenanceOf(x.target); sideEl.append(h('p', { class: 'place ' + (prov === 'human' ? 'hers-long' : 'plate'), text: txt.length > 520 ? txt.slice(0, 520).replace(/\s+\S*$/, '') + ' …' : txt })); }
    } else {
      mainEl.append(head(x, 'Research'), h('div', { class: 'rp-claim' }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice big', text: x.question }), h('p', { class: 'agent-voice body', html: E.md(x.summary) }),
        h('ol', { class: 'agent-voice findings' }, x.findings.map(f => h('li', { html: E.md(f) })))),
        h('div', { class: 'rp-grade' }, h('span', { class: 'grade', text: 'Rep.' }), h('span', { class: 'ital', text: 'Compiled from the sources named. Not verified by her.' })));
      sideEl.append(h('div', { class: 'caps', text: 'Authorities' }));
      x.sources.forEach(sr => sideEl.append(h('div', { class: 'src' }, sr.ref && A.get(sr.ref) ? FS.brg(sr.ref, `${sr.author}, ${sr.title}`) : h('span', { class: 'ital', text: `${sr.author}, ${sr.title}` }), h('span', { class: 'ital yr', text: ` ${sr.year || ''}${sr.ref && A.get(sr.ref) ? '' : ' · not on her shelves'}` }))));
    }
    const back = A.backlinks(cur).filter(b => A.provenanceOf(b.from) === 'human');
    if (back.length) { sideEl.append(h('div', { class: 'caps sec', text: 'Where she mentions it' })); back.slice(0, 4).forEach(b => sideEl.append(FS.brg(b.from))); }
  }
  // ── Notice to Mariners: what each light believes of the surveyor ─────────
  let writing = false;
  function drawAudit() {
    const x = getX(cur), st = bel[x.id] || {}, L = E.lights[agent];
    mainEl.innerHTML = ''; sideEl.innerHTML = ''; mainEl.dataset.agent = sideEl.dataset.agent = agent;
    mainEl.append(h('div', { class: 'rp-head' }, h('span', { html: E.flare() }), h('span', { class: 'light-name', html: `<b>${L.name}</b> · ${L.code}` }), h('span', { class: 'ital', text: `believes of you, ${no(x)} of ${itemsOf(agent, 'audit').length}` })));
    const claim = h('div', { class: 'rp-claim' + (st.state === 'revoked' ? ' dead' : '') + (st.state ? ' firm' : '') }, h('span', { class: 'rule-v' }));
    if (st.state === 'corrected') claim.append(h('p', { class: 'hers big-hers', html: '“' + E.esc(st.text) + '”' }), h('p', { class: 'agent-voice struck', text: x.text }));
    else claim.append(h('p', { class: 'agent-voice big', text: x.text }));
    mainEl.append(claim,
      h('div', { class: 'rp-grade' }, h('span', { class: 'grade', text: BASIS[x.basis] }), h('span', { class: 'ital', text: `${x.how} Confidence ${cf(x.conf)}.` })),
      h('div', { class: 'caps sec', text: 'What the light does because of it' }), h('p', { class: 'agent-voice does', text: x.does }));
    if (st.reply) mainEl.append(h('div', { class: 'rp-reply' }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice', text: st.reply })));
    if (writing) {
      const inp = h('p', { class: 'hers reply-in', contenteditable: 'true', 'data-ph': 'Say it as it is. Enter keeps it; Esc leaves it.' });
      inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const t = inp.textContent.trim(); writing = false; if (t) answer('corrected', t); else drawAudit(); } if (e.key === 'Escape') { writing = false; drawAudit(); } });
      mainEl.append(h('div', { class: 'ital unex', text: 'In your own words. The light will hold them as yours.' }), inp);
      requestAnimationFrame(() => inp.focus());
    } else if (!st.state) {
      const vb = h('div', { class: 'verbs' });
      [['true', 'y', 'confirmed'], ['correct it', 'c', 'corrected'], ['extinguish', 'r', 'revoked']].forEach(([t, k, a]) => vb.append(h('button', { class: 'verb', html: `${t}<kbd>${k}</kbd>`, onclick: () => a === 'corrected' ? (writing = true, drawAudit()) : answer(a) })));
      mainEl.append(h('div', { class: 'ital unex', text: 'Unexamined. Confirm it, put it in your words, or put the light out on it.' }), vb);
    }
    // the notice itself: all three lights, what each holds now
    sideEl.append(h('div', { class: 'caps ntm-t', text: 'Notice to Mariners' }), h('div', { class: 'ital ntm-st', html: 'No. 1 of 2026 · <b>what each light believes of the surveyor</b>. Not about the work: about you. Extinguishing a belief switches off what the light does because of it; the notice keeps the record that it was held.' }));
    E.agentIds.forEach(a => { const all = BELIEFS.filter(b => b.who === a), rv = all.filter(b => (bel[b.id] || {}).state === 'revoked').length, cr = all.filter(b => (bel[b.id] || {}).state === 'corrected').length, cn = all.filter(b => (bel[b.id] || {}).state === 'confirmed').length;
      const row = h('button', { class: 'ntm-l' + (a === agent ? ' on' : ''), 'data-agent': a, onclick: () => go(a, all[0].id) }, h('span', { html: E.flare() }), h('span', { class: 'light-name', html: `<b>${E.lights[a].name}</b> · ${E.lights[a].code}` }),
        h('span', { class: 'ital', text: `${all.length - rv} held${cn ? ` · ${cn} true` : ''}${cr ? ` · ${cr} in your words` : ''}${rv ? ` · ${rv} extinguished` : ''}` }));
      sideEl.append(row); });
    if (auditLog.length) { sideEl.append(h('div', { class: 'caps sec', text: 'Corrections, this sitting' }));
      auditLog.slice().reverse().forEach(l => sideEl.append(h('div', { class: 'ntm-row' }, h('span', { class: 'ntm-no', text: l.no }), h('span', { class: 'ntm-d', html: `${E.lights[l.who].name}: <i>${E.esc(l.what)}</i>` }), h('p', { class: 'agent-voice', 'data-agent': l.who, text: l.text })))); }
  }
  function answer(state, text) {
    const x = getX(cur);
    bel[x.id] = { state, text, reply: REPLY[{ confirmed: 'confirm', corrected: 'correct', revoked: 'revoke' }[state]][x.who](x) };
    auditLog.push({ no: String(auditLog.length + 1).padStart(2, '0') + '/26', who: x.who, what: { confirmed: 'confirmed', corrected: 'corrected in her words', revoked: 'extinguished' }[state], text: x.text });
    FS.say(`${E.lights[x.who].name}: belief ${no(x)} ${{ confirmed: 'confirmed', corrected: 'corrected in her words', revoked: 'extinguished' }[state]}.`);
    drawList(); drawAudit();
  }
  function verdict(stance) {
    const x = A.get(cur); if (kind !== 'hypotheses' || human(x) || grade(x).dead) return;
    verd[x.id] = { stance, date: E.DATUM, text: { confirmed: 'Surveyed. It holds.', contested: 'Not as stated.', rejected: 'No.' }[stance] };
    FS.notice && FS.notice(`${E.lights[agent].name}: hypothesis ${no(x)} ${stance} by I.V.`);
    render();
  }

  function render() { drawLights(); drawChart(); drawList(); drawItem(); FS.margins(); FS.relabelRoute(); }
  function go(ag, id) {
    if (ag !== agent && !id) { kind = 'hypotheses'; }
    const hsh = '#agent-memory/' + ag + (id ? '/' + id : '');
    if (location.hash !== hsh) history.replaceState(null, '', hsh);
    set(ag, id); render();
  }
  function set(ag, id) {
    agent = E.lights[ag] ? ag : 'claude';
    if (id === 'audit') { kind = 'audit'; cur = itemsOf(agent, 'audit')[0].id; return; }
    const b = id && BELIEFS.find(q => q.id === id); if (b && b.who === agent) { kind = 'audit'; cur = id; return; }
    const x = id && A.get(id);
    if (x && x.agent === agent) { kind = { hypothesis: 'hypotheses', understanding: 'understanding', interpretation: 'interpretations', research: 'research' }[x.kind]; cur = id; }
    else { const def = { claude: 'cl-h-03', codex: 'cx-h-01', antigravity: 'ag-h-01' }[agent]; cur = kind === 'hypotheses' ? def : itemsOf(agent, kind)[0].id; }
    writing = false;
  }

  const view = {
    init(el) {
      root = el; el.classList.add('reports');
      const cart = h('div', { class: 'rp-cart' },
        h('div', { class: 'caps big', text: 'Reports' }),
        h('div', { class: 'ct-sub', html: 'Compiled from the reports of three lights, 2 Mar 2025 to date. <b>Unexamined except where shown in firm line.</b>' }),
        h('div', { class: 'rp-key' },
          ...[['Rep.', 'reported; open'], ['P.A.', 'position approximate; supported'], ['P.D.', 'position doubtful; weakened'], ['E.D.', 'existence doubtful; withdrawn']].map(([a, b]) => h('div', { class: 'k' }, h('span', { class: 'grade', text: a }), h('span', { class: 'ital', text: b }))),
          h('div', { class: 'k' }, h('span', { class: 'grade firm', text: 'firm' }), h('span', { class: 'ital', text: 'surveyed by I.V.' })),
          h('div', { class: 'k' }, h('span', { class: 'kp', html: '<svg width="16" height="12"><path d="M4 0L11 12" stroke="currentColor" fill="none"/></svg>' }), h('span', { class: 'ital', text: 'her pencil across a track' }))));
      lightsEl = h('div', { class: 'rp-lights' });
      const left = h('div', { class: 'rp-left scroll' }, cart, lightsEl);
      chartEl = h('div', { class: 'rp-chart' }); chartEl.append(s('svg', {}));
      listEl = h('div', { class: 'rp-list' }); mainEl = h('div', { class: 'rp-main scroll' }); sideEl = h('div', { class: 'rp-side scroll' });
      el.append(left, chartEl, h('div', { class: 'rp-pane' }, listEl, mainEl, sideEl));
      const svg = chartEl.querySelector('svg');
      svg.addEventListener('click', e => { const g = e.target.closest('.dz, .dlab'); if (g) { kind = 'hypotheses'; go(g.dataset.agent, g.dataset.id); return; } const l = e.target.closest('.lh'); if (l) go(l.dataset.agent); });
    },
    show(arg) {
      const [ag, id] = (arg || '').split('/');
      const x = id && id !== 'audit' && A.get(id) ? A.get(id) : (ag && A.get(ag) && A.get(ag).agent ? A.get(ag) : null);
      if (id === 'audit' || (id && BELIEFS.some(b => b.id === id))) { set(ag, id); } else if (x) { set(x.agent, x.id); } else { if (ag && ag !== agent) kind = 'hypotheses'; set(ag || agent, cur && A.get(cur).agent === (ag || agent) ? cur : null); }
      render();
      clearInterval(timer); timer = setInterval(blink, 250); blink();
    },
    hide() { clearInterval(timer); },
    resize() { drawChart(); },
    recolor() { drawChart(); },
    title() { return `${E.lights[agent].name} — ${kind === 'interpretations' ? 'readings' : kind === 'audit' ? 'what it believes of you' : kind}`; },
    short() { const x = cur && getX(cur); return x ? E.lights[agent].name.split(' ')[0] + ': ' + titleOf(x).slice(0, 30) + '…' : 'Reports'; },
    pos() { const x = cur && getX(cur); if (kind === 'audit') return 'Notice to Mariners · what the lights believe of you'; return x && x.confidence != null ? `confidence ${cf(x.confidence)} · ${kind === 'hypotheses' ? grade(x).ab : 'Rep.'}` : 'compiled from reports'; },
    key(e) {
      if (e.target && (e.target.isContentEditable || e.target.tagName === 'INPUT') || e.ctrlKey || e.metaKey || e.altKey) return false;
      const items = itemsOf(agent, kind), i = items.findIndex(x => x.id === cur);
      if (e.key === 'ArrowDown' || e.key === 'j') { go(agent, items[Math.min(items.length - 1, i + 1)].id); return true; }
      if (e.key === 'ArrowUp' || e.key === 'k') { go(agent, items[Math.max(0, i - 1)].id); return true; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const a = E.agentIds, n = a[(a.indexOf(agent) + (e.key === 'ArrowRight' ? 1 : 2)) % 3]; kind = 'hypotheses'; cur = null; go(n); return true; }
      if (e.key === '.' || e.key === ',') { const ks = KINDS.map(k => k[0]); kind = ks[(ks.indexOf(kind) + (e.key === '.' ? 1 : 3)) % 4]; go(agent, itemsOf(agent, kind)[0].id); return true; }
      if (kind === 'audit' && !writing && !(bel[cur] || {}).state) { if (e.key === 'y') { answer('confirmed'); return true; } if (e.key === 'c') { writing = true; drawAudit(); return true; } if (e.key === 'r') { answer('revoked'); return true; } }
      if (kind === 'hypotheses') { if (e.key === 'Enter') { verdict('confirmed'); return true; } if (e.key === 'c') { verdict('contested'); return true; } if (e.key === 'x') { verdict('rejected'); return true; } }
      return false;
    },
  };
  FS.view('agent-memory', view);
})();
