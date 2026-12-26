/* Lazy offline renderers for Obsidian mathematics (Temml -> MathML) and diagrams (Mermaid -> sanitized SVG).
   Neither library is requested until a sheet actually holds math or a mermaid block. */
import { h } from '../dom.js';

const TEMML_BASE = '/ui/vendor/temml/';
const MERMAID_BASE = '/ui/vendor/mermaid/';
const MAX_MATH_LEN = 8000;
const MAX_MATH_DEPTH = 40;
const MAX_MERMAID_LEN = 40000;
const MAX_MERMAID_LINES = 800;
const DEFAULT_MERMAID_TIMEOUT_MS = 4000;

const MATHML_TAGS = new Set([
  'math',
  'semantics',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'msqrt',
  'mroot',
  'mfrac',
  'msup',
  'msub',
  'msubsup',
  'mover',
  'munder',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'mphantom',
  'menclose',
  'mstyle',
  'merror',
  'mmultiscripts',
  'mprescripts',
  'none',
  'span',
]);

const SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'clippath',
  'mask',
  'pattern',
  'lineargradient',
  'radialgradient',
  'stop',
  'title',
  'desc',
  'style',
  'symbol',
  'use',
  'switch',
]);

const UNSAFE_CSS_RE = /(@import|expression\s*\(|javascript:|vbscript:|behavior\s*:)/i;
const LOCAL_URL_RE = /^url\(\s*['"]?#[A-Za-z_][\w:.-]*['"]?\s*\)$/i;
const LOCAL_REF_RE = /^#[A-Za-z_][\w:.-]*$/;

let temmlPromise = null;
let mermaidPromise = null;
let temmlCssLoaded = false;
let themeWatcherInstalled = false;
let renderSeq = 0;
let mermaidQueue = Promise.resolve();
let redrawFrame = 0;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.addEventListener(
      'load',
      () => {
        s.dataset.loaded = '1';
        resolve();
      },
      { once: true },
    );
    s.addEventListener(
      'error',
      () => {
        s.remove();
        reject(new Error(`Failed to load ${src}`));
      },
      { once: true },
    );
    document.head.append(s);
  });
}

function loadTemml() {
  if (!temmlCssLoaded && !document.querySelector(`link[href="${TEMML_BASE}Temml-Local.css"]`)) {
    temmlCssLoaded = true;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = TEMML_BASE + 'Temml-Local.css';
    document.head.append(link);
  }
  return (temmlPromise ??= loadScript(TEMML_BASE + 'temml.min.js').then(
    () => {
      if (!window.temml) throw new Error('Temml did not initialize');
      return window.temml;
    },
    err => {
      temmlPromise = null;
      throw err;
    },
  ));
}

function loadMermaid() {
  return (mermaidPromise ??= loadScript(MERMAID_BASE + 'mermaid.min.js').then(
    () => {
      if (!window.mermaid) throw new Error('Mermaid did not initialize');
      installThemeWatcher();
      return window.mermaid;
    },
    err => {
      mermaidPromise = null;
      throw err;
    },
  ));
}

function exceedsMathDepth(expr) {
  let brace = 0;
  let env = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '\\') {
      if (expr.startsWith('\\begin', i) || expr.startsWith('\\left', i)) {
        env++;
        if (brace + env > MAX_MATH_DEPTH) return true;
      } else if (expr.startsWith('\\end', i) || expr.startsWith('\\right', i)) {
        if (env > 0) env--;
      }
      i++;
      continue;
    }
    if (ch === '{') {
      brace++;
      if (brace + env > MAX_MATH_DEPTH) return true;
    } else if (ch === '}' && brace > 0) {
      brace--;
    }
  }
  return false;
}

function sanitizeStyleValue(val) {
  if (!val || UNSAFE_CSS_RE.test(val)) return null;
  // Block any url(...) unless it strictly targets an internal #id fragment.
  const urls = val.match(/url\([^)]*\)/gi);
  if (urls && urls.some(u => !LOCAL_URL_RE.test(u))) return null;
  return val;
}

function sanitizeMathNode(node) {
  if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.nodeValue || '');
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = node.localName.toLowerCase();
  if (!MATHML_TAGS.has(tag)) return null;
  const ns = tag === 'span' ? 'http://www.w3.org/1999/xhtml' : 'http://www.w3.org/1998/Math/MathML';
  const out = document.createElementNS(ns, tag);
  for (const attr of node.attributes) {
    const name = attr.name.toLowerCase();
    if (name.startsWith('on') || name === 'href' || name === 'xlink:href' || name === 'actiontype' || name === 'selection') continue;
    if (name === 'style') {
      const cleanStyle = sanitizeStyleValue(attr.value);
      if (cleanStyle) out.setAttribute('style', cleanStyle);
      continue;
    }
    if (/javascript:|vbscript:|data:text\/html/i.test(attr.value)) continue;
    out.setAttribute(attr.name, attr.value);
  }
  for (const child of node.childNodes) {
    const clean = sanitizeMathNode(child);
    if (clean) out.append(clean);
  }
  return out;
}

function renderMathWith(temml, el) {
  const expr = (el.dataset.math ?? el.textContent ?? '').trim();
  el.dataset.math = expr;
  const displayMode = el.tagName === 'PRE' || el.classList.contains('md-math-block') || el.classList.contains('md-math-display');
  const fallback = () => {
    el.textContent = expr;
    el.classList.remove('is-rendered');
    el.classList.add('md-math-fallback');
    el.dataset.mathDone = '1';
    el.dataset.mathError = '1';
  };
  if (!expr || expr.length > MAX_MATH_LEN || exceedsMathDepth(expr)) return fallback();
  try {
    const html = temml.renderToString(expr, {
      displayMode,
      throwOnError: true,
      trust: false,
      strict: false,
      maxExpand: 100,
      maxSize: [10, 10],
      colorIsTextColor: true,
      annotate: false,
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const math = doc.querySelector('math');
    if (!math) return fallback();
    const clean = sanitizeMathNode(math);
    if (!clean) return fallback();
    el.replaceChildren(clean);
    el.classList.add('is-rendered');
    el.classList.remove('md-math-fallback');
    delete el.dataset.mathError;
    el.dataset.mathDone = '1';
    if (displayMode) attachScrollFade(el);
  } catch {
    fallback();
  }
}

function rgbToHex(color, fallback) {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color || '');
  if (!m) return fallback;
  return (
    '#' +
    [m[1], m[2], m[3]]
      .map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function hexToRgb(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [36, 32, 28];
}

function mixHex(hexA, hexB, weightA) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightA));
  const ch = (a, b) =>
    Math.round(a * w + b * (1 - w))
      .toString(16)
      .padStart(2, '0');
  return '#' + ch(r1, r2) + ch(g1, g2) + ch(b1, b2);
}

function isDarkHex(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45;
}

function readThemeTokens(host) {
  const root = host?.closest('.mind') || document.body || document.documentElement;
  const probe = document.createElement('span');
  probe.style.cssText =
    'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;font-size:var(--t-2,14px);';
  root.append(probe);
  const pick = (token, fallback) => {
    probe.style.color = '';
    probe.style.color = `var(${token})`;
    return rgbToHex(getComputedStyle(probe).color, fallback);
  };
  const ink = pick('--ink', '#24201c');
  const inkSoft = pick('--ink-soft', '#6e5e4c');
  const accent = pick('--accent', '#a93e19');
  const leaf = pick('--leaf', '#f3eddd');
  const fontSize = getComputedStyle(probe).fontSize || '14px';
  const styles = getComputedStyle(root);
  // Mermaid takes a list as long as ours, with a face for each script of the world, for none, and writes in Arial. It is
  // told the face of the theme to measure with, and the whole list is put back in what it drew (polishDiagramSvg).
  const letters = styles.getPropertyValue('--f-label').trim() || styles.fontFamily || 'serif';
  const faces = letters.split(',').map(f => f.trim());
  const fontFamily = [...new Set([faces.find(f => !/^["']the /.test(f)), faces.at(-1)])].join(', ');
  probe.remove();

  // Derive secondary surfaces and group rules strictly from --ink mixed into --leaf
  // (never --ground-2 or --rule, which belong to the ground outside the leaf).
  const tint = mixHex(ink, leaf, 0.07);
  const tint10 = mixHex(ink, leaf, 0.1);
  const tint15 = mixHex(ink, leaf, 0.15);
  const tint20 = mixHex(ink, leaf, 0.2);
  const groupRule = mixHex(ink, leaf, 0.24);
  const tint28 = mixHex(ink, leaf, 0.28);
  const tint32 = mixHex(ink, leaf, 0.32);
  const tint38 = mixHex(ink, leaf, 0.38);
  const tint48 = mixHex(ink, leaf, 0.48);
  const tint62 = mixHex(ink, leaf, 0.62);
  const darkMode = document.documentElement.dataset.light === 'night' || isDarkHex(leaf);
  const key = `${document.documentElement.dataset.theme || ''}:${document.documentElement.dataset.light || ''}:${ink}:${leaf}:${accent}:${fontSize}`;
  return {
    key,
    palette: { ink, inkSoft, accent, leaf, tint, groupRule, letters },
    themeVariables: {
      darkMode,
      fontFamily,
      fontSize,
      strokeWidth: '1px',
      clusterStrokeWidth: '1px',
      background: leaf,
      mainBkg: leaf,
      primaryColor: leaf,
      primaryTextColor: ink,
      primaryBorderColor: inkSoft,
      secondaryColor: tint,
      secondaryTextColor: ink,
      secondaryBorderColor: inkSoft,
      tertiaryColor: tint,
      tertiaryTextColor: ink,
      tertiaryBorderColor: groupRule,
      lineColor: inkSoft,
      arrowheadColor: inkSoft,
      textColor: ink,
      nodeTextColor: ink,
      nodeBorder: inkSoft,
      clusterBkg: 'transparent',
      clusterBorder: groupRule,
      defaultLinkColor: inkSoft,
      titleColor: ink,
      edgeLabelBackground: leaf,
      flowchartEdgeLabelBackground: leaf,
      flowchartEdgeLabelColor: inkSoft,
      actorBkg: leaf,
      actorBorder: inkSoft,
      actorTextColor: ink,
      actorLineColor: groupRule,
      signalColor: inkSoft,
      signalTextColor: ink,
      labelBoxBkgColor: tint,
      labelBoxBorderColor: groupRule,
      labelTextColor: ink,
      noteBkgColor: tint,
      noteBorderColor: inkSoft,
      noteTextColor: ink,
      sectionBkgColor: tint,
      altSectionBkgColor: leaf,
      gridColor: groupRule,
      todayLineColor: accent,
      doneTaskBkgColor: tint,
      doneTaskBorderColor: inkSoft,
      activeTaskBkgColor: leaf,
      activeTaskBorderColor: accent,
      taskBkgColor: leaf,
      taskBorderColor: inkSoft,
      taskTextColor: ink,
      taskTextOutsideColor: ink,
      taskTextDarkColor: ink,
      pie1: tint62,
      pie2: tint38,
      pie3: tint20,
      pie4: tint10,
      pie5: tint28,
      pie6: tint48,
      pie7: tint15,
      pie8: tint32,
      pie9: tint20,
      pie10: tint38,
      pie11: tint10,
      pie12: tint48,
      pieStrokeColor: leaf,
      pieStrokeWidth: '1px',
      pieOuterStrokeWidth: '0px',
      pieOuterStrokeColor: 'transparent',
      pieOpacity: '1',
      pieTitleTextColor: ink,
      pieSectionTextColor: ink,
      pieLegendTextColor: ink,
      git0: accent,
      git1: inkSoft,
      git2: groupRule,
      git3: ink,
      git4: tint62,
      git5: tint38,
      git6: tint28,
      git7: tint48,
      gitBranchLabel0: leaf,
      gitBranchLabel1: leaf,
      gitBranchLabel2: ink,
      gitBranchLabel3: leaf,
      gitBranchLabel4: leaf,
      gitBranchLabel5: ink,
      gitBranchLabel6: ink,
      gitBranchLabel7: ink,
      commitLabelColor: ink,
      commitLabelBackground: leaf,
      tagLabelColor: ink,
      tagLabelBackground: tint,
      tagLabelBorder: inkSoft,
      xyChart: {
        backgroundColor: leaf,
        titleColor: ink,
        xAxisLabelColor: ink,
        xAxisTitleColor: ink,
        xAxisTickColor: inkSoft,
        xAxisLineColor: inkSoft,
        yAxisLabelColor: ink,
        yAxisTitleColor: ink,
        yAxisTickColor: inkSoft,
        yAxisLineColor: inkSoft,
        plotColorPalette: `${inkSoft},${accent},${tint38},${tint62},${groupRule}`,
      },
      ...each('cScale', 12, leaf),
      ...each('cScalePeer', 12, inkSoft),
      ...each('cScaleInv', 12, inkSoft),
      ...each('cScaleLabel', 12, ink),
      // A journey: its sections, its tasks and who is in them.
      ...each('fillType', 8, tint),
      actor0: accent,
      actor1: inkSoft,
      actor2: tint38,
      actor3: ink,
      actor4: tint20,
      actor5: tint62,
      faceColor: leaf,
      ...each('quadrant', 4, leaf, 'Fill', 1),
      quadrant1Fill: tint,
      ...each('quadrant', 4, ink, 'TextFill', 1),
      quadrantPointFill: accent,
      quadrantPointTextFill: ink,
      quadrantXAxisTextFill: inkSoft,
      quadrantYAxisTextFill: inkSoft,
      quadrantTitleFill: ink,
      quadrantInternalBorderStrokeFill: groupRule,
      quadrantExternalBorderStrokeFill: inkSoft,
    },
  };
}

/** name0, name1 … of one colour. */
const each = (name, many, colour, end = '', from = 0) => Object.fromEntries(Array.from({ length: many }, (_, i) => [name + (i + from) + end, colour]));

function sanitizeSvgStyleText(cssText) {
  return String(cssText || '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/vbscript:/gi, '')
    .replace(/url\(\s*([^)]*)\)/gi, (all, target) => {
      const clean = target.trim().replace(/^['"]|['"]$/g, '');
      return LOCAL_REF_RE.test(clean) ? `url(${clean})` : 'none';
    });
}

function sanitizeSvgNode(node, outDoc) {
  if (node.nodeType === Node.TEXT_NODE) return outDoc.createTextNode(node.nodeValue || '');
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = node.localName.toLowerCase();
  // Unwrap <a> so diagram labels stay visible while links can never run scripts or navigate.
  if (tag === 'a') {
    const frag = outDoc.createDocumentFragment();
    for (const child of node.childNodes) {
      const clean = sanitizeSvgNode(child, outDoc);
      if (clean) frag.append(clean);
    }
    return frag;
  }
  if (!SVG_TAGS.has(tag)) return null;
  const out = outDoc.createElementNS('http://www.w3.org/2000/svg', node.localName);
  for (const attr of node.attributes) {
    const name = attr.name.toLowerCase();
    const val = attr.value;
    if (name.startsWith('on') || name === 'tabindex' || name === 'autofocus') continue;
    if (name === 'href' || name === 'xlink:href') {
      if (tag === 'use' && LOCAL_REF_RE.test(val.trim())) {
        out.setAttribute('href', val.trim());
      }
      continue;
    }
    if (name === 'style') {
      const cleanStyle = sanitizeStyleValue(val);
      if (cleanStyle) out.setAttribute('style', cleanStyle);
      continue;
    }
    if (/javascript:|vbscript:|data:text\/html|expression\s*\(/i.test(val)) continue;
    if (/url\(/i.test(val)) {
      const urls = val.match(/url\([^)]*\)/gi);
      if (urls && urls.some(u => !LOCAL_URL_RE.test(u))) continue;
    }
    out.setAttribute(attr.name, val);
  }
  if (tag === 'style') {
    out.textContent = sanitizeSvgStyleText(node.textContent);
    return out;
  }
  for (const child of node.childNodes) {
    const clean = sanitizeSvgNode(child, outDoc);
    if (clean) out.append(clean);
  }
  return out;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PIE_WEIGHTS = [0.62, 0.38, 0.2, 0.1, 0.28, 0.48, 0.15, 0.32, 0.2, 0.38, 0.1, 0.48];
const fadeObservers = new WeakMap();

function updateScrollFade(el) {
  if (!el || !el.isConnected) return;
  const overflow = el.scrollWidth - el.clientWidth > 2;
  if (!overflow) {
    delete el.dataset.fade;
    return;
  }
  const hasLeft = el.scrollLeft > 1;
  const hasRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  if (hasLeft && hasRight) el.dataset.fade = 'both';
  else if (hasLeft) el.dataset.fade = 'left';
  else if (hasRight) el.dataset.fade = 'right';
  else delete el.dataset.fade;
}

function attachScrollFade(el) {
  if (!el) return;
  if (!fadeObservers.has(el)) {
    const sync = () => updateScrollFade(el);
    el.addEventListener('scroll', sync, { passive: true });
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      fadeObservers.set(el, ro);
    } else {
      fadeObservers.set(el, true);
    }
  }
  requestAnimationFrame(() => updateScrollFade(el));
}

function squareBoxFromPath(pathEl) {
  const nums = (pathEl.getAttribute('d') || '').match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 4) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = Number(nums[i]);
    const y = Number(nums[i + 1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', String(minX));
  rect.setAttribute('y', String(minY));
  rect.setAttribute('width', String(maxX - minX));
  rect.setAttribute('height', String(maxY - minY));
  rect.setAttribute('rx', '0');
  rect.setAttribute('ry', '0');
  return rect;
}

function polishDiagramSvg(svg, palette, hostWidth, ownDates) {
  svg.style.setProperty('--_ff', palette.letters);
  // The app has styles of its own for these names: an arrow of a menu is turned, a label is set in small letters.
  for (const el of svg.querySelectorAll('.arrow, .label, .note')) el.classList.remove('arrow', 'label', 'note');
  // What happened at a time is on white paper otherwise.
  if (svg.classList.contains('mermaid-timeline')) for (const el of svg.querySelectorAll('.eventWrapper .node-bkg')) el.setAttribute('fill', palette.tint);
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/);
  const vbW = vb.length === 4 ? Number(vb[2]) : 0;
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.style.height = 'auto';
  svg.style.display = 'block';
  if (vbW > 0 && Number.isFinite(vbW)) {
    const isPie = svg.classList.contains('mermaid-pie');
    const minW = Math.round(vbW * 0.85);
    if (isPie || vbW <= hostWidth) {
      svg.style.width = `${Math.min(vbW, hostWidth)}px`;
      svg.style.maxWidth = '100%';
    } else if (minW <= Math.round(hostWidth * 1.1)) {
      // If it only overflows by under a tenth past 0.85x, fit cleanly instead of scrolling by a few pixels.
      svg.style.width = `${hostWidth}px`;
      svg.style.maxWidth = '100%';
    } else {
      // Never shrink wide diagrams below 0.85x natural size; let them scroll inside their block instead.
      svg.style.width = `${minW}px`;
      svg.style.minWidth = `${minW}px`;
      svg.style.maxWidth = 'none';
    }
  } else {
    svg.style.maxWidth = '100%';
  }

  // Square corners on edge labels, actor boxes, and Gantt task bars.
  for (const r of svg.querySelectorAll('.edgeLabel rect, rect.task, rect.actor, .node rect')) {
    r.setAttribute('rx', '0');
    r.setAttribute('ry', '0');
  }

  // Gantt: dates as `5 Jan`. In a chart that goes over several years the first one says its year, and each one that comes
  // in another year than the one before it: `27 Dec 2026`, `3 Jan 2027`, `10 Jan`. Active bar outlined in accent on leaf.
  if (svg.classList.contains('mermaid-gantt')) {
    const over = el => Number(/translate\(\s*(-?[\d.]+)/.exec(el?.getAttribute('transform') || '')?.[1] ?? NaN);
    const ticks = [...svg.querySelectorAll('g.tick')].map(el => {
      const text = el.querySelector('text');
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec((text?.textContent || '').trim());
      const moved = over(el) + (over(el.closest('g.grid')) || 0);
      const x = Number.isFinite(moved) ? moved : Number(text?.getAttribute('x') || el.querySelector('line')?.getAttribute('x1') || NaN);
      return { text, x, iso: ownDates ? null : iso, at: iso ? Date.UTC(iso[1], iso[2] - 1, iso[3]) : NaN };
    });
    const dated = ticks.filter(tick => tick.iso);
    // The years of the chart are those of its bars, which may begin before the first date and end after the last.
    const a = dated[0];
    const b = dated.findLast(tick => tick.at > a.at && tick.x > a.x); // far from the first: they stand on whole pixels
    const bars = [...svg.querySelectorAll('rect.task')].map(r => [Number(r.getAttribute('x')), Number(r.getAttribute('width'))]);
    const yearAt = (x, less) => new Date(a.at + ((x - a.x) * (b.at - a.at)) / (b.x - a.x) - less).getUTCFullYear();
    const ends = b && bars.length ? [yearAt(Math.min(...bars.map(([x]) => x)), -36e5), yearAt(Math.max(...bars.map(([x, wide]) => x + wide)), 36e5 * 12)] : [];
    const multiYear = new Set([...ends, ...dated.map(tick => Number(tick.iso[1]))]).size > 1;
    const months = multiYear && dated.every(tick => tick.iso[3] === '01');
    let last = null;
    for (const { text, x, iso } of ticks) {
      if (!text) continue;
      if (last && x < last.x) last = null; // the same dates again, above the chart
      const year = multiYear && iso && iso[1] !== last?.year;
      const half = year ? (months ? 43 : 52) : 35;
      if (last && x - last.x < half + last.half) {
        text.remove();
        continue;
      }
      if (iso) text.textContent = (months ? '' : Number(iso[3]) + ' ') + SHORT_MONTHS[iso[2] - 1] + (year ? ' ' + iso[1] : '');
      if (Number.isFinite(x)) last = { x, half, year: iso?.[1] };
    }
    // Today's line goes over the bars, not into the title and the dates.
    const now = svg.querySelector('line.today');
    const rows = [...svg.querySelectorAll('rect.section')].map(r => [Number(r.getAttribute('y')), Number(r.getAttribute('height'))]);
    if (now && rows.length) {
      now.setAttribute('y1', String(Math.min(...rows.map(([y]) => y)) - 4));
      now.setAttribute('y2', String(Math.max(...rows.map(([y, tall]) => y + tall)) + 4));
    }
    for (const r of svg.querySelectorAll('rect[class*="active"]')) {
      r.setAttribute('fill', palette.leaf);
      r.setAttribute('stroke', palette.accent);
      r.setAttribute('stroke-width', '2');
    }
    for (const t of svg.querySelectorAll('text[class*="active"]')) {
      t.setAttribute('fill', palette.ink);
    }
  }

  // Mindmap: remove stray Mermaid underline rules, draw 1px --ink-soft branches, square --leaf boxes, accent-outlined root.
  if (svg.classList.contains('mermaid-mindmap')) {
    for (const line of svg.querySelectorAll('line[class^="node-line-"], line[class*=" node-line-"]')) line.remove();
    for (const edge of svg.querySelectorAll('.mindmap-edges path')) {
      edge.setAttribute('stroke', palette.inkSoft);
      edge.setAttribute('stroke-width', '1');
    }
    for (const node of svg.querySelectorAll('.mindmap-node')) {
      const isRoot = node.classList.contains('section-root');
      const bkg = node.querySelector('.node-bkg');
      if (bkg) {
        if (isRoot) {
          bkg.setAttribute('fill', palette.leaf);
          bkg.setAttribute('stroke', palette.accent);
          bkg.setAttribute('stroke-width', '2');
        } else {
          const sq = bkg.localName.toLowerCase() === 'path' ? squareBoxFromPath(bkg) : null;
          const target = sq || bkg;
          target.setAttribute('class', bkg.getAttribute('class') || 'node-bkg');
          target.setAttribute('fill', palette.leaf);
          target.setAttribute('stroke', palette.inkSoft);
          target.setAttribute('stroke-width', '1');
          if (sq) bkg.replaceWith(sq);
        }
      }
      for (const t of node.querySelectorAll('text')) t.setAttribute('fill', palette.ink);
    }
  }

  // Pie: remove outer ring; slices above 50% ink get --leaf text, lighter slices get --ink text.
  if (svg.classList.contains('mermaid-pie')) {
    for (const ring of svg.querySelectorAll('.pieOuterCircle')) ring.remove();
    const sliceTexts = [...svg.querySelectorAll('text.slice')];
    sliceTexts.forEach((t, idx) => {
      const weight = PIE_WEIGHTS[idx % PIE_WEIGHTS.length];
      t.setAttribute('fill', weight > 0.5 ? palette.leaf : palette.ink);
    });
  }
}

export function sanitizeSvg(svgText) {
  const doc = new DOMParser().parseFromString(String(svgText || ''), 'image/svg+xml');
  if (doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg') return null;
  const clean = sanitizeSvgNode(root, document);
  if (!clean || clean.nodeType !== Node.ELEMENT_NODE) return null;
  // Reject empty shells that hold only style/defs after stripping hostile content.
  const hasVisible = [...clean.querySelectorAll('*')].some(el => {
    const t = el.localName.toLowerCase();
    return t !== 'defs' && t !== 'style' && t !== 'title' && t !== 'desc' && t !== 'marker' && t !== 'clippath';
  });
  if (!hasVisible) return null;
  return clean;
}

function fallbackMermaid(el, src, reason) {
  el.replaceChildren(h('code', null, src));
  el.classList.remove('md-mermaid');
  el.classList.add('md-mermaid-fallback');
  el.dataset.mermaidDone = '1';
  el.dataset.mermaidFallback = '1';
  if (reason) el.dataset.mermaidError = reason;
}

function renderMermaidElement(el) {
  const src = el.dataset.mermaidSrc ?? el.querySelector('code')?.textContent ?? el.textContent ?? '';
  el.dataset.mermaidSrc = src;
  const trimmed = src.trim();
  if (!trimmed || trimmed.length > MAX_MERMAID_LEN || trimmed.split('\n').length > MAX_MERMAID_LINES) {
    fallbackMermaid(el, src, 'limit');
    return Promise.resolve();
  }
  const job = async () => {
    if (!el.isConnected) return;
    let mermaid;
    try {
      [mermaid] = await Promise.all([loadMermaid(), document.fonts?.ready?.catch(() => {})]);
    } catch {
      if (el.isConnected) fallbackMermaid(el, src, 'load');
      return;
    }
    if (!el.isConnected) return;
    const { key, palette, themeVariables } = readThemeTokens(el);
    if (el.dataset.mermaidDone === '1' && el.dataset.mermaidTheme === key && !el.dataset.mermaidFallback) return;

    const timeoutMs =
      Number(window.__alexandriaMermaidTimeoutMs) > 0 ? Number(window.__alexandriaMermaidTimeoutMs) : DEFAULT_MERMAID_TIMEOUT_MS;
    const id = `ax-mmd-${++renderSeq}`;
    const hostWidth = Math.max(360, Math.round(el.clientWidth || 620));
    const scratch = document.createElement('div');
    scratch.style.cssText = `position:fixed;left:-99999px;top:0;width:${hostWidth}px;visibility:hidden;pointer-events:none;`;
    document.body.append(scratch);

    let timer = null;
    const started = performance.now();
    try {
      mermaid.mermaidAPI?.reset?.();
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        maxTextSize: MAX_MERMAID_LEN,
        maxEdges: 400,
        suppressErrorRendering: true,
        secure: [
          'secure',
          'securityLevel',
          'startOnLoad',
          'maxTextSize',
          'maxEdges',
          'htmlLabels',
          'flowchart',
          'sequence',
          'class',
          'state',
          'er',
          'gantt',
          'theme',
          'themeVariables',
        ],
        flowchart: { htmlLabels: false, curve: 'linear' },
        sequence: { mirrorActors: false, height: 36, boxMargin: 8 },
        class: { htmlLabels: false },
        state: { htmlLabels: false },
        er: { htmlLabels: false },
        gantt: { useWidth: hostWidth, axisFormat: '%Y-%m-%d' }, // polishDiagramSvg writes them shorter
        theme: 'base',
        themeVariables,
      });

      const rendered = await Promise.race([
        mermaid.render(id, trimmed, scratch),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
        }),
      ]);
      clearTimeout(timer);
      if (performance.now() - started > timeoutMs) throw new Error('timeout');
      if (!el.isConnected) return;
      const cleanSvg = sanitizeSvg(rendered && rendered.svg);
      if (!cleanSvg) {
        fallbackMermaid(el, src, 'sanitize');
        return;
      }
      polishDiagramSvg(cleanSvg, palette, hostWidth, /^\s*axisFormat\s/m.test(src));
      el.replaceChildren(h('div', { class: 'md-mermaid-svg', role: 'img', 'aria-label': 'Diagram' }, cleanSvg));
      el.classList.add('md-mermaid');
      el.classList.remove('md-mermaid-fallback');
      el.dataset.mermaidDone = '1';
      el.dataset.mermaidTheme = key;
      delete el.dataset.mermaidFallback;
      delete el.dataset.mermaidError;
      attachScrollFade(el);
    } catch (err) {
      clearTimeout(timer);
      if (el.isConnected) fallbackMermaid(el, src, err && err.message === 'timeout' ? 'timeout' : 'syntax');
    } finally {
      scratch.remove();
      document.getElementById('d' + id)?.remove();
      const stray = document.getElementById(id);
      if (stray && !el.contains(stray)) stray.remove();
    }
  };
  mermaidQueue = mermaidQueue.then(job, job);
  return mermaidQueue;
}

function installThemeWatcher() {
  if (themeWatcherInstalled) return;
  themeWatcherInstalled = true;
  const obs = new MutationObserver(() => {
    if (redrawFrame) return;
    redrawFrame = requestAnimationFrame(() => {
      redrawFrame = 0;
      const nodes = [...document.querySelectorAll('pre[data-mermaid-src]')];
      if (!nodes.length) return;
      for (const el of nodes) {
        if (!el.isConnected || el.dataset.mermaidFallback === '1') continue;
        delete el.dataset.mermaidDone;
        renderMermaidElement(el);
      }
    });
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-light'] });
}

/** Enhances any pending math or mermaid blocks inside `root`, loading each vendor bundle only if needed. */
export async function enhance(root) {
  if (!root || !root.isConnected) return;
  const mathNodes = [...root.querySelectorAll('.md-math:not([data-math-done])')];
  const mermaidNodes = [...root.querySelectorAll('pre[data-lang="mermaid"]:not([data-mermaid-done])')];
  const tasks = [];

  if (mathNodes.length) {
    tasks.push(
      loadTemml()
        .then(temml => {
          for (const el of mathNodes) {
            if (el.isConnected && !el.dataset.mathDone) renderMathWith(temml, el);
          }
        })
        .catch(() => {
          for (const el of mathNodes) {
            if (el.isConnected && !el.dataset.mathDone) {
              el.dataset.mathDone = '1';
              el.dataset.mathError = '1';
            }
          }
        }),
    );
  }

  if (mermaidNodes.length) {
    for (const el of mermaidNodes) tasks.push(renderMermaidElement(el));
  }

  if (tasks.length) await Promise.allSettled(tasks);
}
