// Exhibition view: screen-native comparison for identities, graph visualizers,
// best ideas showcase, reading list, print sheets, and owner verdicts.
import { $, $$, esc, fmtBytes, markControls, noteLine, pathLine } from './util.js';
import { store } from './store.js';

const VERDICTS_URL = '/design/exhibition/owner-verdicts.json';
const VERDICTS_LS = 'alexandria.gallery.verdicts.fallback.v1';
const SHOWCASE_URL = '/design/exhibition/showcase.json';

const ID_SURFACES = [
  { id: 'library', prefix: '01-', label: 'Library' },
  { id: 'reader', prefix: '02-', label: 'Reader' },
  { id: 'studio', prefix: '03-', label: 'Writing studio' },
  { id: 'summon', prefix: '04-', label: 'Agent summon' },
  { id: 'human-memory', prefix: '05-', label: 'Human memory' },
  { id: 'agent-memory', prefix: '06-', label: 'Agent memory' },
  { id: 'discovery', prefix: '07-', label: 'Discovery' },
  { id: 'graph', prefix: '08-', label: 'Knowledge graph' },
];
const ID_SWITCH_ORDER = ['reader', 'library', 'studio', 'summon', 'human-memory', 'agent-memory', 'discovery', 'graph'];

const GRAPH_CONDS = [
  { id: 'far', prefix: '01-', exact: '01-far', label: 'Far' },
  { id: 'mid', prefix: '02-', exact: '02-mid', label: 'Middle' },
  { id: 'near', prefix: '03-', exact: '03-near', label: 'Near' },
  { id: 'selected', prefix: '04-', exact: '04-selected', label: 'A node selected' },
  { id: 'ambient', prefix: '05-', exact: '05-ambient', label: 'Ambient' },
  { id: 'decoration-off', prefix: '06-', exact: '06-decoration-off', label: 'Decoration off' },
];

const VERDICT_LABEL = { keep: 'Keep', maybe: 'Maybe', out: 'Out' };

// Remember chosen tabs within a browser session so returning from another view feels steady.
const viewState = {
  idMode: 'reader',  // surface id or 'all'
  gMode: 'far',      // condition id or 'all'
};

function thumbFor(src) {
  if (!src || !src.startsWith('/design/')) return src;
  return '/design/exhibition/thumbs/' + src.slice('/design/'.length).replace(/\.[^./]+$/, '.webp');
}

function normalizeUrl(p) {
  if (!p) return '';
  if (p.startsWith('/')) return p;
  return '/' + p.replace(/^\.?\//, '');
}

function identityCapture(M, d, surf, primaryFn) {
  const folder = 'originals/captures-2x/' + d.id;
  const origs = (M.exhibition?.originals || []).filter(o => o.folder === folder);
  const byPrefix = origs.find(o => o.file.toLowerCase().startsWith(surf.prefix));
  if (byPrefix) return byPrefix;
  const byName = origs.find(o => o.file.toLowerCase().includes('-' + surf.id));
  if (byName) return byName;
  return primaryFn ? primaryFn(d, surf.id) : null;
}

function graphCapture(g, cond) {
  const eligible = (g.shots || []).filter(s => {
    const f = (s.file || '').toLowerCase();
    return !s.tour && f.startsWith(cond.prefix) && !f.includes('10k') && !f.includes('@2x');
  });
  if (!eligible.length) return null;
  const exact = eligible.find(s => (s.file || '').toLowerCase().replace(/\.[^.]+$/, '') === cond.exact);
  return exact || eligible[0];
}

function plateImg(origSrc, { w = 1600, h = 1000, alt = '', eager = false } = {}) {
  const th = thumbFor(origSrc);
  return `<img src="${esc(th)}" data-fallback="${esc(origSrc)}" width="${w}" height="${h}" alt="${esc(alt)}"${eager ? '' : ' loading="lazy"'} decoding="async">`;
}

function plateAnchor(im, { group, label, cap = '', pick, cls = '', style = '', eager = false } = {}) {
  const src = im.src;
  const p = pick || src;
  const marked = store.marked(p);
  const w = im.w || 1600;
  const h = im.h || 1000;
  const dens = im.density || 1;
  return `<a class="pl ${cls}" href="${esc(src)}" data-src="${esc(src)}" data-lb="${esc(group)}" data-label="${esc(label)}" data-cap="${esc(cap)}" data-w="${w}" data-h="${h}" data-density="${dens}" data-pick="${esc(p)}"${style ? ` style="${style}"` : ''}>` +
    plateImg(src, { w, h, alt: label, eager }) + (marked ? '<i class="badge"></i>' : '') + `</a>`;
}

// ---------- Verdicts persistence ----------
let saveChain = Promise.resolve();

function readFallbackLS() {
  try {
    const raw = localStorage.getItem(VERDICTS_LS);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}

async function loadVerdicts() {
  let fileData = null;
  try {
    const r = await fetch(VERDICTS_URL, { cache: 'no-store' });
    if (r.ok) {
      const parsed = await r.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fileData = parsed;
    }
  } catch { /* fall through to fallback */ }

  const lsFallback = readFallbackLS();
  const base = lsFallback || fileData || {};
  if (!base.graphs || typeof base.graphs !== 'object' || Array.isArray(base.graphs)) base.graphs = {};
  if (!base.directions || typeof base.directions !== 'object' || Array.isArray(base.directions)) base.directions = {};
  return base;
}

function persistVerdicts(data) {
  const payload = JSON.stringify(data, null, 2) + '\n';
  saveChain = saveChain.then(async () => {
    try {
      const r = await fetch(VERDICTS_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      if (r.ok) {
        try { localStorage.removeItem(VERDICTS_LS); } catch { /* ignore */ }
        return;
      }
    } catch { /* offline / read-only server */ }
    try { localStorage.setItem(VERDICTS_LS, payload); } catch { /* ignore */ }
  });
  return saveChain;
}

async function loadShowcase() {
  try {
    const r = await fetch(SHOWCASE_URL, { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

function getEntry(verdicts, kind, id) {
  const e = verdicts?.[kind]?.[id];
  return e && typeof e === 'object' ? e : null;
}

function getVerdict(verdicts, kind, id) {
  const v = getEntry(verdicts, kind, id)?.verdict;
  return v === 'keep' || v === 'maybe' || v === 'out' ? v : '';
}

function tally(verdicts, kind, list) {
  let keep = 0, maybe = 0, out = 0, rest = 0;
  for (const item of list) {
    const v = getVerdict(verdicts, kind, item.id);
    if (v === 'keep') keep++;
    else if (v === 'maybe') maybe++;
    else if (v === 'out') out++;
    else rest++;
  }
  return { keep, maybe, out, rest };
}

function tallyText(label, t) {
  return `${label}: <b>${t.keep}</b> keep · <b>${t.maybe}</b> maybe · <b>${t.out}</b> out · <b>${t.rest}</b> to see`;
}

function verdictButtons(kind, id, current) {
  return `<div class="v-bar lbl" role="group" aria-label="Verdict">` +
    ['keep', 'maybe', 'out'].map(v =>
      `<button type="button" class="v-btn${current === v ? ' on is-' + v : ''}" data-verdict="${v}" data-v-kind="${kind}" data-v-id="${esc(id)}" aria-pressed="${current === v}">${VERDICT_LABEL[v]}</button>`
    ).join('') + `</div>`;
}

function verdictWord(v) {
  if (v !== 'keep' && v !== 'maybe') return '';
  return `<span class="ex-state is-${v} lbl">${v === 'keep' ? 'Keep' : 'Maybe'}</span>`;
}

function ruledOutHTML(kind, items, verdicts, titleFn, hrefFn) {
  if (!items.length) return '';
  return `<div class="ex-ruled">
    <div class="ex-ruled-h lbl mute">Ruled out · ${items.length}</div>
    <ul class="ex-ruled-list">${items.map(it => {
      const said = getEntry(verdicts, kind, it.id)?.said || '';
      return `<li class="ex-ruled-row">
        <a class="ex-ruled-name" href="${esc(hrefFn(it))}">${titleFn(it)}</a>
        ${said ? `<span class="ex-ruled-said">“${esc(said)}”</span>` : '<span class="ex-ruled-said"></span>'}
        <button type="button" class="ex-undo lbl" data-verdict="clear" data-v-kind="${kind}" data-v-id="${esc(it.id)}">Undo</button>
      </li>`;
    }).join('')}</ul>
  </div>`;
}

// ---------- Section 1: Identities ----------
function renderIdentities(M, verdicts, primaryFn) {
  const mode = viewState.idMode;
  const active = M.directions.filter(d => getVerdict(verdicts, 'directions', d.id) !== 'out');
  const ruled = M.directions.filter(d => getVerdict(verdicts, 'directions', d.id) === 'out');

  const switcher = `<div class="ex-switch lbl" role="tablist" aria-label="Identity surface">
    <div class="ex-switch-group">${ID_SWITCH_ORDER.map(sid => {
      const s = ID_SURFACES.find(x => x.id === sid);
      return `<button type="button" role="tab" aria-selected="${mode === sid}" class="${mode === sid ? 'on' : ''}" data-ex-id-mode="${sid}">${esc(s.label)}</button>`;
    }).join('')}</div>
    <span class="ex-switch-sep" aria-hidden="true">|</span>
    <button type="button" role="tab" aria-selected="${mode === 'all'}" class="${mode === 'all' ? 'on' : ''}" data-ex-id-mode="all">All surfaces</button>
  </div>`;

  let body = '';
  if (!active.length) {
    body = `<p class="empty ex-all-out">All identities are ruled out. Use Undo below to bring any back.</p>`;
  } else if (mode === 'all') {
    body = `<div class="ex-matrix cols-8" data-lb-scope>
      <div class="ex-mx-head">
        <div class="lbl mute">Identity</div>
        ${ID_SURFACES.map(s => `<button type="button" class="ex-mx-col lbl" data-ex-id-mode="${s.id}" title="View all identities on ${esc(s.label)}">${esc(s.label)}</button>`).join('')}
      </div>
      ${active.map(d => {
        const v = getVerdict(verdicts, 'directions', d.id);
        const said = getEntry(verdicts, 'directions', d.id)?.said || '';
        return `<div class="ex-mx-row${v ? ' is-' + v : ''}" data-ex-dir="${esc(d.id)}">
          <div class="ex-mx-meta">
            <div class="ex-mx-title"><span class="num">${esc(d.num)}</span><a href="#/d/${esc(d.id)}">${esc(d.name)}</a>${verdictWord(v)}</div>
            ${said ? `<p class="ex-said ex-said-sm">“${esc(said)}”</p>` : ''}
            ${verdictButtons('directions', d.id, v)}
            <div class="ex-mx-links lbl">
              ${d.prototype ? `<a href="${esc(d.prototype)}" target="_blank" rel="noopener">live ↗</a>` : ''}
              <a href="#/d/${esc(d.id)}">all ›</a>
            </div>
          </div>
          ${ID_SURFACES.map(s => {
            const im = identityCapture(M, d, s, primaryFn);
            if (!im) return `<div class="pl ex-mx-shot ex-missing"><span class="lbl mute">—</span></div>`;
            return plateAnchor(im, {
              group: 'ex-id-matrix',
              label: `${d.num ? d.num + ' ' : ''}${d.name} · ${s.label}`,
              cap: d.tagline,
              cls: 'ex-mx-shot',
            });
          }).join('')}
        </div>`;
      }).join('')}
    </div>`;
  } else {
    const surf = ID_SURFACES.find(s => s.id === mode) || ID_SURFACES[1];
    body = `<div class="ex-grid" data-lb-scope>${active.map((d, i) => {
      const im = identityCapture(M, d, surf, primaryFn);
      const v = getVerdict(verdicts, 'directions', d.id);
      const said = getEntry(verdicts, 'directions', d.id)?.said || '';
      const protoUrl = d.routes?.[surf.id] || d.prototype;
      const label = `${d.num ? d.num + ' ' : ''}${d.name} · ${surf.label}`;
      return `<article class="ex-plate${v ? ' is-' + v : ''}" data-ex-dir="${esc(d.id)}">
        ${im ? plateAnchor(im, { group: 'ex-id-plates', label, cap: d.tagline, cls: 'ex-shot', eager: i < 4 }) : `<div class="pl ex-shot ex-missing"><span class="lbl mute">No ${esc(surf.label.toLowerCase())} plate yet</span></div>`}
        <div class="ex-plate-h">
          <h3><span class="num">${esc(d.num)}</span><a href="#/d/${esc(d.id)}">${esc(d.name)}</a></h3>
          ${verdictWord(v)}
        </div>
        ${d.tagline ? `<p class="ex-tagline" title="${esc(d.tagline)}">${esc(d.tagline)}</p>` : ''}
        ${said ? `<p class="ex-said">“${esc(said)}”</p>` : ''}
        <div class="ex-foot">
          ${verdictButtons('directions', d.id, v)}
          <div class="ex-links lbl">
            ${protoUrl ? `<a href="${esc(protoUrl)}" target="_blank" rel="noopener">open the live prototype ↗</a>` : ''}
            <a href="#/d/${esc(d.id)}">all of this identity ›</a>
          </div>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  const ruledHTML = ruledOutHTML(
    'directions', ruled, verdicts,
    d => `<span class="num">${esc(d.num)}</span> ${esc(d.name)}`,
    d => '#/d/' + d.id,
  );
  return switcher + body + ruledHTML;
}

// ---------- Section 2: Graph visualizers ----------
function renderGraphs(M, verdicts) {
  const mode = viewState.gMode;
  const active = M.graphs.filter(g => getVerdict(verdicts, 'graphs', g.id) !== 'out');
  const ruled = M.graphs.filter(g => getVerdict(verdicts, 'graphs', g.id) === 'out');

  const switcher = `<div class="ex-switch lbl" role="tablist" aria-label="Graph condition">
    <div class="ex-switch-group">${GRAPH_CONDS.map(c =>
      `<button type="button" role="tab" aria-selected="${mode === c.id}" class="${mode === c.id ? 'on' : ''}" data-ex-g-mode="${c.id}">${esc(c.label)}</button>`
    ).join('')}</div>
    <span class="ex-switch-sep" aria-hidden="true">|</span>
    <button type="button" role="tab" aria-selected="${mode === 'all'}" class="${mode === 'all' ? 'on' : ''}" data-ex-g-mode="all">All conditions</button>
  </div>`;

  let body = '';
  if (!active.length) {
    body = `<p class="empty ex-all-out">All graph visualizers are ruled out. Use Undo below to bring any back.</p>`;
  } else if (mode === 'all') {
    body = `<div class="ex-matrix cols-6" data-lb-scope>
      <div class="ex-mx-head">
        <div class="lbl mute">Visualizer</div>
        ${GRAPH_CONDS.map(c => `<button type="button" class="ex-mx-col lbl" data-ex-g-mode="${c.id}" title="View all visualizers on ${esc(c.label)}">${esc(c.label)}</button>`).join('')}
      </div>
      ${active.map(g => {
        const v = getVerdict(verdicts, 'graphs', g.id);
        const said = getEntry(verdicts, 'graphs', g.id)?.said || '';
        return `<div class="ex-mx-row${v ? ' is-' + v : ''}" data-ex-graph="${esc(g.id)}">
          <div class="ex-mx-meta">
            <div class="ex-mx-title"><a href="#/g/${esc(g.id)}">${esc(g.title)}</a>${verdictWord(v)}</div>
            ${said ? `<p class="ex-said ex-said-sm">“${esc(said)}”</p>` : ''}
            ${verdictButtons('graphs', g.id, v)}
            <div class="ex-mx-links lbl">
              ${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">live ↗</a>` : ''}
              ${g.ambientUrl ? `<a href="${esc(g.ambientUrl)}" target="_blank" rel="noopener">ambient ↗</a>` : ''}
            </div>
          </div>
          ${GRAPH_CONDS.map(c => {
            const im = graphCapture(g, c);
            if (!im) return `<div class="pl ex-mx-shot ex-missing"><span class="lbl mute">—</span></div>`;
            return plateAnchor(im, {
              group: 'ex-g-matrix',
              label: `${g.title} · ${c.label}`,
              cap: g.tagline,
              cls: 'ex-mx-shot',
            });
          }).join('')}
        </div>`;
      }).join('')}
    </div>`;
  } else {
    const cond = GRAPH_CONDS.find(c => c.id === mode) || GRAPH_CONDS[0];
    body = `<div class="ex-grid" data-lb-scope>${active.map(g => {
      const im = graphCapture(g, cond);
      const v = getVerdict(verdicts, 'graphs', g.id);
      const said = getEntry(verdicts, 'graphs', g.id)?.said || '';
      const label = `${g.title} · ${cond.label}`;
      return `<article class="ex-plate${v ? ' is-' + v : ''}" data-ex-graph="${esc(g.id)}">
        ${im ? plateAnchor(im, { group: 'ex-g-plates', label, cap: g.tagline, cls: 'ex-shot' }) : `<div class="pl ex-shot ex-missing"><span class="lbl mute">In progress — no ${esc(cond.label.toLowerCase())} still yet</span></div>`}
        <div class="ex-plate-h">
          <h3><a href="#/g/${esc(g.id)}">${esc(g.title)}</a></h3>
          ${verdictWord(v)}
        </div>
        ${g.tagline ? `<p class="ex-tagline" title="${esc(g.tagline)}">${esc(g.tagline)}</p>` : (!im ? `<p class="ex-tagline mute">Building in <code>design/graphs/${esc(g.id)}/</code> — stills will appear here on reload.</p>` : '')}
        ${said ? `<p class="ex-said">“${esc(said)}”</p>` : ''}
        <div class="ex-foot">
          ${verdictButtons('graphs', g.id, v)}
          <div class="ex-links lbl">
            ${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">open it live ↗</a>` : ''}
            ${g.ambientUrl ? `<a href="${esc(g.ambientUrl)}" target="_blank" rel="noopener">ambient ↗</a>` : ''}
          </div>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  const ruledHTML = ruledOutHTML(
    'graphs', ruled, verdicts,
    g => esc(g.title),
    g => '#/g/' + g.id,
  );
  return switcher + body + ruledHTML;
}

// ---------- Section 3: Best ideas ----------
function parseAspect(a) {
  const m = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(String(a || ''));
  if (!m) return { w: 1600, h: 1000, ratio: 1.6 };
  const w = parseFloat(m[1]), h = parseFloat(m[2]);
  return { w: Math.round(w), h: Math.round(h), ratio: h ? w / h : 1.6 };
}

function renderIdeas(showcase) {
  if (!showcase || !Array.isArray(showcase.sections) || !showcase.sections.length) {
    return `<p class="empty">No showcase data found at <code>design/exhibition/showcase.json</code>.</p>`;
  }
  return `<div class="ex-ideas" data-lb-scope>${showcase.sections.map((sec, si) => `
    <div class="ex-idea-sec">
      <div class="ex-idea-head">
        <span class="lbl mute">${String(si + 1).padStart(2, '0')} · ${(sec.items || []).length}</span>
        <h3>${esc(sec.title)}</h3>
        ${sec.note ? `<p class="ex-idea-note">${esc(sec.note)}</p>` : ''}
      </div>
      <div class="ex-ideas-grid">${(sec.items || []).map(item => {
        const fullSrc = normalizeUrl(item.src);
        const { w, h, ratio } = parseAspect(item.aspect);
        const spanCls = (ratio >= 4.2 && w >= 4000) ? ' span-full' : (ratio >= 2.6 && w >= 2000) ? ' span-2' : '';
        const info = { label: `${item.label} (${item.tag})`, caption: item.caption || '', thumb: fullSrc, href: '#/exhibition' };
        const im = { src: fullSrc, w, h, density: 2 };
        return `<figure class="ex-idea${spanCls}">
          ${plateAnchor(im, {
            group: 'ex-ideas',
            label: `${item.label} · ${item.tag}`,
            cap: item.caption || '',
            pick: fullSrc,
            cls: 'ex-idea-pl',
            style: `aspect-ratio:${w}/${h}`,
          })}
          <figcaption>
            <div class="row ex-idea-top">
              <span class="ex-idea-lbl">${esc(item.label)}</span>
              ${item.tag ? `<span class="ex-idea-tag lbl mute">${esc(item.tag)}</span>` : ''}
              ${markControls(fullSrc, info)}
            </div>
            ${item.caption ? `<p class="cap">${esc(item.caption)}</p>` : ''}
            <div class="row">${pathLine(fullSrc, w, h)}</div>
            ${noteLine(fullSrc)}
          </figcaption>
        </figure>`;
      }).join('')}</div>
    </div>`).join('')}</div>`;
}

// ---------- Section 4: Reading ----------
function renderReading(X) {
  if (!X.docs?.length) return `<p class="empty">No texts filed yet.</p>`;
  return `<div class="index-list">${X.docs.map(d =>
    `<a class="item" href="#/doc${esc(d.src)}"><span class="t">${esc(d.title)}</span><span class="m lbl">${esc(d.rel)} · ${fmtBytes(d.bytes)}</span><span class="d">${esc(d.lede)}</span></a>`
  ).join('')}</div>`;
}

// ---------- Section 5: Print sheets ----------
function renderPrintSheets(M, dirById) {
  const sheets = (M.exhibition?.sheets || []).filter(s => s.folder !== 'showcase');
  if (!sheets.length) return `<p class="empty">No print sheets found.</p>`;
  // Root contact sheets first, then direction sheets.
  const ordered = [
    ...sheets.filter(s => !s.folder),
    ...sheets.filter(s => s.folder === 'directions'),
    ...sheets.filter(s => s.folder && s.folder !== 'directions'),
  ];
  return `<div class="ex-sheets-grid" data-lb-scope>${ordered.map(s => {
    const d = dirById(s.direction);
    const title = d ? `${d.num} ${d.name}` : s.title;
    const dims = s.w && s.h ? `${s.w}×${s.h}` : '';
    return `<figure class="ex-sheet">
      ${plateAnchor(s, { group: 'ex-sheets', label: 'Print sheet · ' + title, cap: dims ? `${dims} px — composed for print or a very large screen.` : '', cls: 'ex-sheet-pl' })}
      <figcaption>
        <div class="row"><span class="cap-l">${esc(title)}</span>${dims ? `<span class="px mute">${esc(dims)}</span>` : ''}</div>
        <div class="row">${pathLine(s.src, s.w, s.h)}</div>
      </figcaption>
    </figure>`;
  }).join('')}</div>`;
}

// ---------- Main entry ----------
export async function renderExhibition({ M, main, dirById, primary, sectionH, colophon, refreshMarks, isStale, onCleanup }) {
  const X = M.exhibition;
  const [verdicts, showcase] = await Promise.all([loadVerdicts(), loadShowcase()]);
  if (isStale?.()) return;

  const head = `<header class="head">
    <div class="num lbl">Exhibition<b>${M.directions.length}</b></div>
    <div>
      <h1>The <i>exhibition</i></h1>
      <p class="tag">Every identity and graph visualizer hung at screen size so you can judge typography, compare surfaces side by side, mark favourite ideas, and narrow down with Keep, Maybe and Out.</p>
    </div>
  </header>`;

  const subnav = `<nav class="subnav ex-subnav lbl" aria-label="Exhibition sections">
    <div class="ex-subnav-links">
      <a href="javascript:void 0" data-anchor="ex-identities">Identities</a>
      <a href="javascript:void 0" data-anchor="ex-graphs">Graphs</a>
      <a href="javascript:void 0" data-anchor="ex-ideas">Best ideas</a>
      <a href="javascript:void 0" data-anchor="ex-reading">Reading</a>
      <a href="javascript:void 0" data-anchor="ex-sheets">Print sheets</a>
    </div>
    <div class="ex-tallies">
      <span class="ex-tally" data-tally="directions"></span>
      <span class="sep" aria-hidden="true">·</span>
      <span class="ex-tally" data-tally="graphs"></span>
    </div>
  </nav>`;

  const showcaseCount = (showcase?.sections || []).reduce((a, s) => a + (s.items?.length || 0), 0);
  const printCount = (X.sheets || []).filter(s => s.folder !== 'showcase').length;

  main.innerHTML = `<div class="ex-page">` + head + subnav +
    sectionH('I · Identities', 'Choose', `Compare all ${M.directions.length} identities on one surface at a time, or open All surfaces for the full matrix. Click any plate to inspect it at full resolution.`, '', 'ex-identities') +
    `<div id="ex-id-body"></div>` +
    sectionH('II · Graphs', 'Graph visualizers', 'Standalone visualizers of the archive across six conditions. Notes you have already recorded appear under each visualizer.', '', 'ex-graphs') +
    `<div id="ex-g-body"></div>` +
    sectionH('III · Best ideas', 'Innovation showcase', showcase?.subtitle || `${showcaseCount} cropped details across the exploration. Mark the ones you want to carry forward.`, '', 'ex-ideas') +
    `<div id="ex-ideas-body">${renderIdeas(showcase)}</div>` +
    sectionH('IV · Reading', 'Texts', 'The comparative critique and the full-resolution originals index.', '', 'ex-reading') +
    `<div id="ex-reading-body">${renderReading(X)}</div>` +
    sectionH('V · Print sheets', 'Large contact sheets', `${printCount} full contact sheets composed for print or a very large screen. Click any thumbnail to open the full sheet in the viewer.`, '', 'ex-sheets') +
    `<div id="ex-sheets-body">${renderPrintSheets(M, dirById)}</div>` +
    `</div>` + colophon();

  const pageEl = $('.ex-page', main);
  const idBody = $('#ex-id-body', main);
  const gBody = $('#ex-g-body', main);
  const subnavEl = $('.ex-subnav', main);

  function updateTallies() {
    const dt = tally(verdicts, 'directions', M.directions);
    const gt = tally(verdicts, 'graphs', M.graphs);
    const de = $('[data-tally="directions"]', subnavEl);
    const ge = $('[data-tally="graphs"]', subnavEl);
    if (de) de.innerHTML = tallyText('Identities', dt);
    if (ge) ge.innerHTML = tallyText('Graphs', gt);
  }

  function drawIdentities() {
    idBody.innerHTML = renderIdentities(M, verdicts, primary);
    refreshMarks();
  }

  function drawGraphs() {
    gBody.innerHTML = renderGraphs(M, verdicts);
    refreshMarks();
  }

  // Thumbnail fallback: if a thumbnail file does not exist on disk yet, swap to the full-res original.
  const onImgError = e => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && el.dataset.fallback) {
      const fb = el.dataset.fallback;
      delete el.dataset.fallback;
      el.src = fb;
    }
  };
  pageEl.addEventListener('error', onImgError, true);

  // Measure sticky subnav height so sticky matrix column headers sit flush underneath it.
  const syncSubnavHeight = () => {
    if (subnavEl) pageEl.style.setProperty('--ex-subnav-h', Math.ceil(subnavEl.getBoundingClientRect().height) + 'px');
  };
  const ro = new ResizeObserver(syncSubnavHeight);
  if (subnavEl) ro.observe(subnavEl);
  syncSubnavHeight();
  onCleanup(() => {
    ro.disconnect();
    pageEl.removeEventListener('error', onImgError, true);
  });

  // Delegated interactions inside the Exhibition page (surface tabs, condition tabs, verdicts).
  pageEl.addEventListener('click', e => {
    const idTab = e.target.closest('[data-ex-id-mode]');
    if (idTab) {
      const next = idTab.dataset.exIdMode;
      if (next !== viewState.idMode) {
        viewState.idMode = next;
        drawIdentities();
      }
      return;
    }
    const gTab = e.target.closest('[data-ex-g-mode]');
    if (gTab) {
      const next = gTab.dataset.exGMode;
      if (next !== viewState.gMode) {
        viewState.gMode = next;
        drawGraphs();
      }
      return;
    }
    const vBtn = e.target.closest('[data-verdict]');
    if (vBtn) {
      const kind = vBtn.dataset.vKind;
      const id = vBtn.dataset.vId;
      const action = vBtn.dataset.verdict;
      if (!kind || !id) return;
      const bucket = (verdicts[kind] ||= {});
      const prev = bucket[id] && typeof bucket[id] === 'object' ? { ...bucket[id] } : {};
      if (action === 'clear' || prev.verdict === action) {
        delete prev.verdict;
      } else {
        prev.verdict = action;
      }
      if (Object.keys(prev).length === 0) delete bucket[id];
      else bucket[id] = prev;
      verdicts.updated = new Date().toISOString().slice(0, 10);
      persistVerdicts(verdicts);
      updateTallies();
      if (kind === 'directions') drawIdentities();
      else if (kind === 'graphs') drawGraphs();
    }
  });

  drawIdentities();
  drawGraphs();
  updateTallies();
}
