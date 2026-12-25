/* The pictures of your graph, one after another: #graph/pictures. Each is a large sheet with its title, whose hand it is and
   what the agent was after. The first is blank, but for your own graph in pencil: write what you have in mind, or nothing,
   and press an agent's name. While it works its colours come into the drawing, and the picture comes out of the blur.
   To have one changed, the same sheet is laid over it like tracing paper: write what should be different.
   A painting you stop at is drawn again as your graph is today. After the paintings come the five drawings as they are. */
import { agentName } from '../archive.js';
import { agentsHere, NO_AGENT } from '../ask.js';
import { getOne } from '../no-agent.js';
import { h, picture } from '../dom.js';
import { onKey } from '../keys.js';
import { on } from '../bus.js';
import { choice, markChoice, toast } from '../pieces.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { PAINTED, all, forgive, make, making, onChange, pictureOf, takeIn, throwAway, toHandOn } from './compositions.js';
import { pictures } from './easel.js';

const BLANK = 'blank';
let place = null, // while it is open: { show(c, words), fly }
  last = null, // the sheet you had before you
  wish = '', // written, and not yet given to an agent
  over = null; // the picture the first sheet lies on, to have it changed
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** An agent paints one: { agent, graph, wish, from }. It is shown where you look, or you are told, if you have gone elsewhere. */
async function paint(what, then = () => {}) {
  store.set('lastAgent', what.agent);
  const c = await make(what);
  if (!c && !making?.failed) return; // you stopped it
  last = c ? c.id : BLANK;
  if (c) today.set(c.id, pictureOf(c));
  if (c && what.wish === wish.trim() && what.from === over) ((wish = ''), (over = null)); // it has been granted
  if (place) return c ? then(c, await place.show(c, `${c.title} is done.`)) : place.failed(making.failed);
  const words = c ? `${agentName(c.agent)} has painted “${c.title}” of your graph.` : making.failed;
  toast(words, 9000, { label: 'See it', run: () => (go('#graph/pictures'), c && then(c)) });
}
/** The same, asked for in words: you see it come about, and then your graph wears it. wear(id, from) puts it on. */
export function paintFor(what, wear) {
  const from = state.route.hash;
  forgive();
  if (!place) go('#graph/pictures');
  paint(what, (c, img) => setTimeout(() => place && last === c.id && (place.fly(c, img), wear(c.id, from)), 1600)); // long enough to have seen it
  place?.watch(); // you may have been at another picture
}

// ---------- the five as they are ----------
const DRAWN = Object.entries(PAINTED).map(([graph, title]) => ({ id: `plain-${graph}`, graph, title, plain: true }));
let today = new Map(); // id of a painting → the address of it on your graph as it is now
let drawn = new Map(); // `graph light` → { src, pencil, dark }: addresses of its picture and of one to lie under the blank sheet
let made = [], // the addresses of all that was drawn here of your things as they are now
  old = []; // and as they were, which an open page may still show
const addressOf = blob => (made.push(URL.createObjectURL(blob)), made.at(-1));
/** They hold their pictures until they are let go. One you put on may still be on its way to the graph. */
function letGo() {
  if (place || !old.length) return;
  const all = old;
  old = [];
  setTimeout(() => all.forEach(x => URL.revokeObjectURL(x)), 10_000);
}
on('archive:changed', () => {
  [drawn, today, old, made] = [new Map(), new Map(), [...old, ...made], []];
  letGo();
});
const keyOf = graph => `${graph} ${graph === 'pixelfield' && document.documentElement.dataset.light}`;
function draws(graph) {
  const key = keyOf(graph),
    now = drawn;
  if (!now.has(key))
    now.set(
      key,
      pictures(graph, null, [{ width: 1600 }, { width: 1280, names: false }], { hangs: true }).then(
        async ([whole, bare]) => {
          const img = await createImageBitmap(bare, { resizeWidth: 8, resizeHeight: 5 }),
            at = new OffscreenCanvas(8, 5).getContext('2d');
          at.drawImage(img, 0, 0);
          const d = at.getImageData(0, 0, 8, 5).data;
          let light = 0;
          for (let i = 0; i < d.length; i += 4) light += (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255 / 40;
          return { src: addressOf(whole), pencil: addressOf(bare), dark: light < 0.45 };
        },
        e => {
          now.delete(key);
          throw e;
        },
      ),
    );
  return now.get(key);
}

// Colour runs over wet paper, and dries darker at its edge: two noises push it about, a wide one and a fine one.
const WATER = `<svg class="unseen" aria-hidden="true"><filter id="sh-water" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency=".006 .008" numOctaves="4" seed="7" result="wide"/><feDisplacementMap in="SourceGraphic" in2="wide" scale="220" xChannelSelector="R" yChannelSelector="G" result="run"/>
<feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="3" seed="3" result="fine"/><feDisplacementMap in="run" in2="fine" scale="16" xChannelSelector="G" yChannelSelector="R"/><feGaussianBlur stdDeviation=".8"/>
</filter></svg>`;

/** The place. graph: { dressed() the picture your graph has on, shown() which graph it is, puts(c, img) your choice of one,
    takesOff(), fly(c, img) }. */
export function picturesPlace(main, graph) {
  const strip = h('ol', { class: 'sheets', tabindex: '-1', 'aria-label': 'Pictures of your graph' }),
    said = h('p', { class: 'unseen', 'aria-live': 'polite' }),
    root = h('div', { class: 'page mind pictures' }, h('h1', { class: 'unseen' }, 'Pictures of your graph'), strip, said);
  root.insertAdjacentHTML('beforeend', WATER);
  main.append(root);
  const five = [...DRAWN].sort((a, b) => (b.graph === graph.shown()) - (a.graph === graph.shown())); // the one you have first
  const sheets = new Map(); // id → { el, foot, c }
  let gone = false,
    at = null; // the sheet in the middle

  // ---------- moving ----------
  const order = () => [...strip.children].map(el => el.dataset.id);
  const middle = el => el.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2;
  function bring(id, { slow = true } = {}) {
    const el = sheets.get(id)?.el;
    if (!el) return;
    strip.scrollTo({ left: middle(el), behavior: slow && !still() ? 'smooth' : 'instant' });
    settle(id);
  }
  function settle(id) {
    if (at === id) return;
    at = last = id;
    for (const [k, s] of sheets) {
      s.el.toggleAttribute('data-here', k === id);
      s.foot.inert = k !== id;
    }
    drawOn();
    clearTimeout(stopped);
    const s = sheets.get(id);
    if (s.c && !s.c.plain && !today.has(id)) stopped = setTimeout(() => at === id && want(id, () => again(s)), 700);
  }
  const step = by => {
    const ids = order(),
      to = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(at) + by))];
    if (to === at) return;
    if (root.contains(document.activeElement) && document.activeElement !== strip) strip.focus({ preventScroll: true });
    bring(to);
    said.textContent = sheets.get(to).el.getAttribute('aria-label');
  };
  let resting = 0,
    stopped = 0;
  strip.addEventListener('scroll', () => {
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (gone) return; // its last word comes when the place has been left, and would send you to the first sheet next time
      const x = strip.scrollLeft;
      const near = [...strip.children].reduce((a, b) => (Math.abs(middle(b) - x) < Math.abs(middle(a) - x) ? b : a), strip.firstChild);
      if (near) settle(near.dataset.id);
    }, 90);
  });
  // A wheel that turns up and down leafs too: one sheet for one turn.
  let turned = 0;
  strip.addEventListener(
    'wheel',
    e => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const now = performance.now(),
        fresh = now - turned > 260;
      turned = now;
      if (fresh) step(Math.sign(e.deltaY));
    },
    { passive: false },
  );
  /** What is written under the pictures stands whole in the window: they are as large as the longest of it leaves them. In a
      window too small for that they keep most of their size, and what is written scrolls. */
  function room() {
    const all = [...sheets.values()],
      over = s => Math.ceil(s.foot.getBoundingClientRect().bottom - strip.getBoundingClientRect().bottom),
      size = more => strip.style.setProperty('--foot', `calc(176 * var(--u) + ${more}px)`);
    for (const s of all) s.el.removeAttribute('data-tight');
    size(0);
    const most = blank.el.offsetWidth;
    for (let more = 0, i = 0; i < 4; i++) {
      const by = Math.max(...all.map(over));
      if (!(by > 0)) return;
      size(more + by); // a smaller picture may need a line more
      if (blank.el.offsetWidth < most * 0.75) {
        size(more);
        break;
      }
      more += by;
    }
    for (const s of all) s.el.toggleAttribute('data-tight', over(s) > 0);
  }
  addEventListener('resize', stay);
  document.fonts.ready.then(() => gone || stay());
  function stay() {
    room();
    if (at) bring(at, { slow: false });
  }

  // ---------- a sheet ----------
  function sheet(c) {
    const look = { class: 'sh-pic', draggable: 'false', alt: '' },
      now = today.get(c.id),
      // one that was drawn here is in this window already: the page may show it, and may not fetch it
      img = c.plain ? h('img', look) : now?.startsWith('blob:') ? h('img', { ...look, src: now }) : picture(now || pictureOf(c), look),
      el = h('li', { class: 'sh', 'data-id': c.id, 'aria-label': c.plain ? c.title : `${c.title}, ${agentName(c.agent)}` }, img),
      foot = h('div', { class: 'sh-foot' });
    img.addEventListener('click', () => (at === c.id ? put(c) : bring(c.id)));
    el.append(foot);
    const s = { el, foot, c, img };
    fill(s);
    if (c.plain) near.observe(el);
    return s;
  }
  // They are drawn when you come near them, the one before you first and one at a time. While an agent paints, only the one
  // before you is: there is one easel, and a slow computer takes long to set another graph on it.
  const wanted = new Map(); // id → what draws it
  let drawing = false;
  function want(id, draw) {
    wanted.set(id, draw);
    drawOn();
  }
  async function drawOn() {
    if (drawing) return;
    drawing = true;
    await null; // for the others that are asked for at the same moment
    while (!gone) {
      const ids = order(),
        far = id => Math.abs(ids.indexOf(id) - ids.indexOf(at)),
        [next] = [...wanted.keys()].filter(id => id === at || !making || making.failed).sort((a, b) => far(a) - far(b));
      if (!next) break;
      const go = wanted.get(next);
      wanted.delete(next);
      await go().catch(e => toast(e.message));
    }
    drawing = false;
  }
  const near = new IntersectionObserver(
    seen => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        near.unobserve(target);
        want(target.dataset.id, () => develop(sheets.get(target.dataset.id)));
      }
    },
    { root: strip, rootMargin: '0px 40%' },
  );
  async function develop({ c, img }) {
    img.src = (await draws(c.graph)).src;
    if (!still()) img.animate([{ filter: 'blur(24px)' }, { filter: 'none' }], { duration: 700, easing: 'ease-out' });
  }
  /** The picture that is kept was taken when it was made. The one of today comes through it. */
  async function again({ c, el, img }) {
    const now = today;
    if (at !== c.id || now.has(c.id)) return;
    let src;
    try {
      const [is] = await pictures(c.graph, c, [{ width: 1600 }], { hangs: true });
      src = addressOf(is);
      await Object.assign(new Image(), { src }).decode();
    } catch {
      return now.set(c.id, pictureOf(c)); // it stays as it was
    }
    now.set(c.id, src);
    if (gone) return;
    const was = img.cloneNode();
    img.src = src;
    if (still()) return;
    was.classList.add('sh-was');
    el.append(was);
    was.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-in-out' }).finished.finally(() => was.remove());
  }
  function fill(s) {
    const { c } = s,
      on = c.plain ? !graph.dressed() && graph.shown() === c.graph : graph.dressed()?.id === c.id;
    if (c.plain)
      return s.foot.replaceChildren(
        h('h2', { class: 'sh-title' }, c.title),
        h(
          'div',
          { class: 'sh-acts even' },
          h('button', { type: 'button', class: 'mbt', onclick: () => blank.over(null, c.graph) }, 'Paint'),
          on ? null : h('button', { type: 'button', class: 'mbt main', onclick: () => put(c) }, 'Wear'),
        ),
      );
    s.foot.replaceChildren(
      h(
        'h2',
        { class: 'sh-title', dir: 'auto', 'data-long': c.title.length > 48 ? 'very' : c.title.length > 30 ? 'a bit' : null },
        c.title,
      ),
      h(
        'div',
        { class: 'sh-say mk-agent even', 'data-agent': c.agent },
        h('span', { class: 'mk-name', 'data-agent': c.agent }, agentName(c.agent)),
        c.reason ? h('p', { dir: 'auto' }, c.reason) : null,
      ),
      h(
        'div',
        { class: 'sh-acts even' },
        h('button', { type: 'button', class: 'mbt', onclick: () => discard(s) }, 'Throw away'),
        h('button', { type: 'button', class: 'mbt', onclick: () => handOn(c) }, 'Hand on'),
        h('button', { type: 'button', class: 'mbt', onclick: () => blank.over(c) }, 'Change'),
        on
          ? h('button', { type: 'button', class: 'mbt', onclick: () => graph.takesOff() }, 'Take off')
          : h('button', { type: 'button', class: 'mbt main', onclick: () => put(c) }, 'Wear'),
      ),
    );
  }
  function put(c) {
    graph.puts(c, sheets.get(c.id)?.img);
    go('#graph');
  }
  async function handOn(c) {
    try {
      const file = await toHandOn(c),
        url = URL.createObjectURL(file);
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast(e.message);
    }
  }
  async function discard(s) {
    const ids = order(),
      i = ids.indexOf(s.c.id),
      next = ids[i + 1] || ids[i - 1];
    try {
      const on = graph.dressed()?.id === s.c.id;
      const undo = await throwAway(s.c);
      if (over?.id === s.c.id) over = null;
      if (on) graph.takesOff();
      toast(`“${s.c.title}” is in the trash.`, 8000, {
        label: 'Undo',
        run: () =>
          undo().then(
            c => {
              last = c.id;
              if (on) graph.puts(c);
              place?.show(c);
            },
            e => toast(e.message),
          ),
      });
      bring(next);
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- the blank one ----------
  const blank = blankSheet(graph.shown());
  function blankSheet(now) {
    let under = h('img', { class: 'sh-under', alt: '' });
    const pencilled = under,
      washes = h('div', { class: 'sh-wash' }),
      draft = h('img', { class: 'sh-draft', alt: '', hidden: true }),
      pic = h('div', { class: 'sh-pic' }, under, washes, draft),
      line = h('input', {
        class: 'sh-title',
        type: 'text',
        maxlength: 300,
        placeholder: 'As you see fit',
        'aria-label': 'What it should be like',
        autocomplete: 'off',
        oninput: () => (wish = line.value),
        onkeydown: e => {
          if (e.key === 'Enter') who.querySelector('button')?.click();
          else if (e.key === 'ArrowRight' && !line.value) {
            e.preventDefault(); // or the strip goes on to the one after
            step(1);
          }
        },
      }),
      title = h('h2', { class: 'sh-title', hidden: true }),
      who = h('div', { class: 'sh-who even' }),
      acts = h('div', { class: 'sh-acts even' }),
      file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => bringIn(file) }),
      foot = h('div', { class: 'sh-foot' }, line, title, who, acts, file),
      el = h('li', { class: 'sh sh-blank', 'data-id': BLANK, 'aria-label': 'A blank sheet' }, pic, foot);
    line.value = wish;
    pic.addEventListener('click', () => (at === BLANK ? line.focus({ preventScroll: true }) : bring(BLANK)));
    let graph = store.get('graph.painted', null), // which of the five you have painted
      agents = null;
    if (!PAINTED[graph]) graph = now;
    /** What the sheet lies on: a picture to be changed, or your graph in pencil. */
    const rest = (g, c) => {
      const next = !c ? pencilled : under.dataset.id === c.id ? under : picture(pictureOf(c), { class: 'sh-under', 'data-id': c.id });
      if (next !== under) under.replaceWith((under = next));
      if (!c) lay(g);
    };
    const lay = g => {
      if (pencilled.dataset.of === keyOf(g)) return;
      pencilled.dataset.of = keyOf(g);
      pencilled.removeAttribute('src');
      want(BLANK, async () => {
        const p = await draws(g);
        if (gone || pencilled.dataset.of !== keyOf(g)) return;
        pencilled.src = p.pencil;
        pencilled.toggleAttribute('data-dark', p.dark);
      });
    };
    const say = words => who.replaceChildren(h('p', { class: 'sh-failed', role: 'alert' }, words), ...(agents?.length ? names() : []));
    const names = () => [
      h('span', { 'aria-hidden': 'true' }, 'Ask'),
      ...agents.map(a =>
        h(
          'button',
          { type: 'button', class: 'mbt mk-name', 'data-agent': a, 'aria-label': `Ask ${agentName(a)}`, onclick: () => start(a) },
          agentName(a),
        ),
      ),
    ];
    /** Lays it over a picture, or over one of the five in pencil, for you to write on. */
    function lie(c, g = graph) {
      [over, wish, graph] = [c, '', g];
      store.set('graph.painted', g);
      line.value = '';
      draw_();
      bring(BLANK);
      line.focus({ preventScroll: true });
    }
    function start(agent) {
      forgive();
      paint({ agent, graph, wish: wish.trim(), from: over });
    }
    /** Before the first time: what will be sent, as it is, and your yes. */
    function consent(m) {
      if (who.dataset.doing === `asks ${m.asks}`) return;
      who.dataset.doing = `asks ${m.asks}`;
      if (m.asks === true) return (who.replaceChildren(), acts.replaceChildren(stop(m, 'Stop')));
      const yes = h('button', { type: 'button', class: 'mbt main', onclick: () => m.send() }, 'Send it');
      who.replaceChildren(
        h(
          'p',
          { role: 'status' },
          `This picture of your graph${m.names ? ', with the titles in it,' : ''} will be sent to ${agentName(m.agent)}.`,
        ),
        yes,
      );
      acts.replaceChildren(stop(m, 'Not now'));
      if (at === BLANK) yes.focus({ preventScroll: true });
    }
    const which = choice('Which graph', Object.entries(PAINTED), graph, g => {
        graph = g;
        store.set('graph.painted', g);
        draw_();
      }),
      fromFile = h('button', { type: 'button', class: 'mbt sh-file', onclick: () => file.click() }, 'From a file');
    const stop = (m, word) => h('button', { type: 'button', class: 'mbt sh-stop', onclick: () => m.stop() }, word);
    function draw_() {
      const m = making && !making.failed ? making : null,
        on = m ? m.from : over;
      el.toggleAttribute('data-making', !!m);
      el.toggleAttribute('data-over', !!on);
      el.setAttribute('aria-label', on ? `A sheet over “${on.title}”` : 'A blank sheet');
      line.placeholder = on ? 'What should be different' : 'As you see fit';
      line.hidden = !!m;
      title.hidden = !m;
      rest(m?.graph || graph, on);
      if (m) {
        title.textContent = m.title || m.wish || 'As you see fit';
        // From the middle outwards, as the seeds of a sunflower lie.
        for (const [i, [, hex]] of [...m.colours.entries()].slice(m.draft ? 99 : washes.children.length)) {
          const r = Math.sqrt((i + 0.5) / 16),
            a = i * 2.39996;
          washes.append(h('i', { style: { '--c': hex, '--x': `${50 + 42 * r * Math.cos(a)}%`, '--y': `${50 + 44 * r * Math.sin(a)}%` } }));
        }
        const pic = m.asks || m.draft;
        draft.hidden = typeof pic !== 'string';
        if (!draft.hidden && draft.src !== pic) draft.src = pic;
        draft.dataset.look = m.asks ? 'whole' : m.look;
        if (m.asks) return consent(m);
        const doing = m.draft ? 'looks at it' : 'is painting';
        if (who.dataset.doing !== doing + m.agent)
          who.replaceChildren(
            h('p', { role: 'status' }, h('span', { class: 'mk-name', 'data-agent': m.agent }, agentName(m.agent)), ` ${doing}`),
          );
        who.dataset.doing = doing + m.agent;
        if (acts.textContent !== 'Stop') acts.replaceChildren(stop(m, 'Stop'));
        return;
      }
      delete who.dataset.doing;
      if (line !== document.activeElement) line.value = wish;
      washes.replaceChildren();
      draft.hidden = true;
      markChoice(which, graph);
      if (over) acts.replaceChildren(h('button', { type: 'button', class: 'mbt sh-file', onclick: () => lie(null) }, 'A blank sheet'));
      else if (acts.firstChild !== which) acts.replaceChildren(which, fromFile); // else the one you are on stays under your hand
      if (making?.failed) say(making.failed);
      else if (agents) who.replaceChildren(...(agents.length ? names() : [h('p', null, NO_AGENT + ' ', getOne())]));
    }
    agentsHere().then(
      list => {
        const first = store.get('lastAgent', null);
        agents = [...list].sort((a, b) => (b === first) - (a === first));
        if (!gone) draw_();
      },
      () => gone || say('The server cannot be reached.'),
    );
    async function bringIn(input) {
      const [f] = input.files;
      input.value = '';
      if (!f) return;
      try {
        const c = await takeIn(f);
        last = c.id;
        today.set(last, pictureOf(c));
        await place?.show(c);
      } catch (e) {
        toast(e.message, 6000);
      }
    }
    return { el, foot, draw: draw_, over: lie };
  }

  // ---------- all of them ----------
  async function draw() {
    const list = [...(await all())];
    if (gone) return;
    list.push(...five);
    const ids = new Set([BLANK, ...list.map(c => c.id)]);
    for (const [id, s] of sheets) if (!ids.has(id)) (s.el.remove(), sheets.delete(id));
    sheets.set(BLANK, blank);
    for (const c of list) {
      const s = sheets.get(c.id);
      if (s && JSON.stringify(s.c) === JSON.stringify(c)) continue;
      const now = sheet(c); // new, or another file under its name
      s?.el.replaceWith(now.el);
      now.el.toggleAttribute('data-here', c.id === at);
      sheets.set(c.id, now);
    }
    const els = [blank.el, ...list.map(c => sheets.get(c.id).el)];
    els.forEach((el, i) => strip.children[i] !== el && strip.insertBefore(el, strip.children[i] || null));
    for (const [id, s] of sheets) s.foot.inert = id !== at;
    blank.draw();
    room();
  }
  const off = onChange(what => {
    if (what === 'making') (blank.draw(), drawOn());
    else if (what === 'worn') for (const s of sheets.values()) s.c && fill(s);
    else if (what === 'gone') draw();
    else if (what === 'elsewhere') {
      const i = order().indexOf(at);
      draw().then(() => gone || sheets.has(at) || bring(order()[i] || order().at(-1)), () => {});
    }
  });
  draw().then(
    () => {
      if (gone) return;
      const first = making && !making.failed ? BLANK : [last, graph.dressed()?.id, order()[1], BLANK].find(id => sheets.has(id));
      at = null;
      bring(first, { slow: false });
      root.dataset.ready = '';
      (first === BLANK && !making ? blank.el.querySelector('input') : strip).focus({ preventScroll: true });
    },
    e => toast(e.message),
  );

  const mine = (place = {
    fly: graph.fly,
    /** One that has just been kept. words: said once it is there, when it is the sheet you were waiting at. */
    async show(c, words) {
      await draw();
      if (gone) return;
      bring(c.id, { slow: !words });
      if (words) said.textContent = words;
      return sheets.get(c.id)?.img;
    },
    /** The sheet that is being painted, in the middle and under your hand: before the first time it asks you something. */
    watch() {
      bring(BLANK);
      strip.focus({ preventScroll: true });
    },
    /** Said where you were waiting for it; anywhere else you are told. */
    failed(words) {
      if (at !== BLANK) toast(words, 9000, { label: 'See it', run: () => bring(BLANK) });
    },
  });
  onKey(['ArrowRight', 'PageDown'], () => step(1));
  onKey(['ArrowLeft', 'PageUp'], () => step(-1));
  onKey(['Home'], () => step(-1e4));
  onKey(['End'], () => step(1e4));
  onKey(['Enter'], () => {
    const s = sheets.get(at);
    if (s?.c) put(s.c);
    else blank.el.querySelector('input').focus();
  });
  onKey(['Delete'], () => sheets.get(at)?.c && !sheets.get(at).c.plain && discard(sheets.get(at)));
  onKey(['Escape'], () => go('#graph'));
  return {
    destroy() {
      gone = true;
      if (place === mine) place = null;
      letGo();
      clearTimeout(resting);
      off();
      near.disconnect();
      removeEventListener('resize', stay);
    },
  };
}
