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
  const fontFamily = styles.getPropertyValue('--f-label').trim() || styles.fontFamily || 'serif';
  probe.remove();

  // Derive secondary surfaces and group rules strictly from --ink mixed into --leaf
  // (never --ground-2 or --rule, which belong to the ground outside the leaf).
  const tint = mixHex(ink, leaf, 0.07);
  const tintMid = mixHex(ink, leaf, 0.14);
  const groupRule = mixHex(ink, leaf, 0.24);
  const midInk = mixHex(ink, leaf, 0.42);
  const darkMode = document.documentElement.dataset.light === 'night' || isDarkHex(leaf);
  const key = `${document.documentElement.dataset.theme || ''}:${document.documentElement.dataset.light || ''}:${ink}:${leaf}:${accent}:${fontSize}`;
  return {
    key,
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
      activeTaskBkgColor: accent,
      activeTaskBorderColor: accent,
      taskBkgColor: leaf,
      taskBorderColor: inkSoft,
      taskTextColor: ink,
      taskTextOutsideColor: ink,
      taskTextDarkColor: ink,
      pie1: accent,
      pie2: midInk,
      pie3: groupRule,
      pie4: tintMid,
      pie5: tint,
      pie6: inkSoft,
      pieStrokeColor: leaf,
      pieStrokeWidth: '1px',
      pieOpacity: '1',
      pieTitleTextColor: ink,
      pieLegendTextColor: ink,
      git0: accent,
      git1: inkSoft,
      git2: groupRule,
      git3: ink,
      cScale0: leaf,
      cScale1: tint,
      cScale2: tintMid,
      cScale3: tint,
      cScale4: leaf,
      cScale5: tint,
      cScale6: tintMid,
      cScale7: tint,
      cScalePeer0: inkSoft,
      cScalePeer1: inkSoft,
      cScalePeer2: inkSoft,
      cScalePeer3: inkSoft,
      cScalePeer4: inkSoft,
      cScalePeer5: inkSoft,
      cScalePeer6: inkSoft,
      cScalePeer7: inkSoft,
      cScaleLabel0: ink,
      cScaleLabel1: ink,
      cScaleLabel2: ink,
      cScaleLabel3: ink,
      cScaleLabel4: ink,
      cScaleLabel5: ink,
      cScaleLabel6: ink,
      cScaleLabel7: ink,
    },
  };
}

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
  const vb = (clean.getAttribute('viewBox') || '').trim().split(/[\s,]+/);
  const vbW = vb.length === 4 ? Number(vb[2]) : 0;
  clean.removeAttribute('width');
  clean.removeAttribute('height');
  if (vbW > 0 && Number.isFinite(vbW)) clean.style.width = `${vbW}px`;
  clean.style.maxWidth = '100%';
  clean.style.height = 'auto';
  clean.style.display = 'block';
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
    const { key, themeVariables } = readThemeTokens(el);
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
          'class',
          'state',
          'er',
          'gantt',
          'theme',
          'themeVariables',
        ],
        flowchart: { htmlLabels: false, curve: 'linear' },
        class: { htmlLabels: false },
        state: { htmlLabels: false },
        er: { htmlLabels: false },
        gantt: { useWidth: hostWidth },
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
      el.replaceChildren(h('div', { class: 'md-mermaid-svg', role: 'img', 'aria-label': 'Diagram' }, cleanSvg));
      el.classList.add('md-mermaid');
      el.classList.remove('md-mermaid-fallback');
      el.dataset.mermaidDone = '1';
      el.dataset.mermaidTheme = key;
      delete el.dataset.mermaidFallback;
      delete el.dataset.mermaidError;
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
