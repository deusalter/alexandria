/* Agents' memory: what each agent takes you to be. The surer it is, the larger it is said, and it is yours to put right.
     #agent-memory                  the three voices, side by side
     #agent-memory/codex            the same, with one of them forward
     #agent-memory/codex/cx-u-01    one claim, between what speaks for it and what speaks against it */
import { A, AGENTS, agentName, api, chapterOf, isChapter, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { h, twin } from '../dom.js';
import { hand } from '../hand.js';
import { arrow } from '../menu.js';
import { bodies, MANY } from '../mind/bodies.js';
import { sureWord, thread, threads } from '../mind/join.js';
import { failed, sayUndo } from '../mind/undo.js';
import { announce, linkTo, toast } from '../pieces.js';
import { go, hrefFor, redraw } from '../router.js';
import { state } from '../state.js';
import { askServer } from '../stream.js';

const ID = 'agent-memory',
  HOME = '#' + ID,
  FIRST = 20, // claims of one agent before the rest wait behind a line
  EVIDENCE = 4; // passages on one side before the rest do
const SIZE = { sure: 'sure', 'fairly sure': 'fair', 'a guess': 'guess' };

// ---------- what the server knows ----------
const known = { items: null, installed: null, failed: false, loading: null };
const opened = new Set(); // agents whose further claims are showing
const reading = new Map(); // agent → { ctrl, titles }, while it reads you
let about = null; // the agent that will read you once you say so

/* What you say goes to the archive one thing after another. A list read while something of yours was on its way, or
   while the archive changed, may not hold it yet: it is read again, so that nothing goes back to what it was. */
let line = Promise.resolve(),
  waiting = 0, // what is on its way
  moved = 0; // how often something has changed since
const latest = new Map(); // claim → what you said to it last, while that is on its way
function send(...what) {
  moved++;
  waiting++;
  const sent = line.then(() => api(...what)).finally(() => waiting--);
  line = sent.catch(() => {});
  return sent;
}
async function readAll() {
  for (;;) {
    while (waiting) await line;
    const at = moved,
      got = await api('GET', '/api/agent-memory');
    if (at === moved) return got;
  }
}
function load() {
  known.loading ||= readAll()
    .then(
      got => {
        const first = !known.items,
          changed = first || JSON.stringify(known.items) !== JSON.stringify(got.items);
        if (changed) known.items = got.items; // else what is on the page stays the thing you answer
        known.failed = false;
        return changed && !first;
      },
      () => {
        known.failed = true;
      },
    )
    .finally(() => {
      known.loading = null;
    });
  return known.loading;
}
/** Which agents are on this computer. Asking them takes seconds, so nothing waits for it. */
async function findAgents() {
  const got = await api('GET', '/api/agents').catch(() => null),
    list = got && (Array.isArray(got) ? got : got.agents);
  if (!list) return;
  known.installed = new Set(list.filter(a => a.installed).map(a => a.id));
  if (here() && !typing() && known.items && known.installed.size < AGENTS.length) redraw();
}
const here = () => state.route && state.route.surface === ID;
let justRead = false; // while the page is drawn because they have been read
/** Reads them again, and draws again only when an agent has changed something meanwhile. */
function again() {
  if (justRead) return;
  if (known.loading) moved++; // what is on its way may be from before you came here
  load().then(changed => changed && here() && !typing() && drawRead());
}
function drawRead() {
  justRead = true;
  redraw({ waits: true }); // the keyboard stays where it is
  justRead = false;
}
on('archive:changed', () => {
  moved++;
  if (known.items) again();
});
const typing = () => !!document.querySelector('.cm-slip textarea');

const KIND = { understanding: 'understanding', hypotheses: 'hypothesis', interpretations: 'interpretation', research: 'research' };
const asked = () => hand.layout.lists[ID] || {}; // how an agent put them, when one did
/** One agent's claims, the surest first. */
const claimsOf = agent => {
  const { group, order } = asked(),
    newest = (x, y) => String(y.updated).localeCompare(String(x.updated));
  return known.items
    .filter(c => c.agent === agent && c.claim && (!KIND[group] || c.kind === KIND[group]))
    .sort((x, y) => (order === 'recent' && newest(x, y)) || y.sure - x.sure);
};
const inOrder = () => AGENTS.flatMap(claimsOf);
const at = c => `${HOME}/${c.agent}/${c.id}`;
/** Words that are yours, and not a book's that you marked. */
function isYours(e) {
  if (typeof e.yours === 'boolean') return e.yours; // the server knows, for notes and letters as well
  const kind = A.typeOf(e.ref);
  return ['memory', 'chapter', 'manuscript'].includes(kind) || (kind === 'annotation' && !(A.get(e.ref).quote || '').includes(e.quote));
}
const put = c => {
  const i = known.items.findIndex(x => x.id === c.id);
  if (i < 0) known.items.push(c);
  else known.items[i] = c;
};

/** What you said to it, whichever word it was sent with. */
const stanceOf = c => c.reply && ({ confirmed: 'right', contested: 'not-so', rejected: 'not-so' }[c.reply.stance] || c.reply.stance);
const unsaid = new Map(); // claim → the words to it that could not be kept: they stand in the field again
/** What you say to a claim: 'right', 'not-so', or null to take it back. */
async function reply({ id }, stance, text = '') {
  const c = known.items.find(x => x.id === id);
  if (!c) return;
  // Said again to the same claim meanwhile, only the last counts; if that fails, what the archive has comes back.
  const mine = { was: latest.get(id)?.was || { ...c } };
  latest.set(id, mine);
  const sent = stance
    ? send('POST', `/api/agent-memory/${encodeURIComponent(id)}/reply`, { stance, text })
    : send('POST', '/api/agent-memory/restore', { id, clearReply: true });
  Object.assign(c, {
    status: stance === 'not-so' ? 'contested' : 'held',
    reply: stance ? { stance, text } : null,
  });
  answered();
  const drawn = shown(c);
  const last = () => latest.get(id) === mine,
    there = () => known.items.some(x => x.id === id); // you may have forgotten it since
  try {
    const { item } = await sent;
    delete item.replyTrashPath; // where your old words went: the list does not say it, and nothing else has changed
    if (!last()) Object.assign(latest.get(id) || {}, { was: item });
    else if (there()) put(item);
  } catch (e) {
    if (last() && there()) put(mine.was);
    if (last() && text) unsaid.set(id, text);
    failed(e);
  }
  if (last()) latest.delete(id);
  // Drawn again only when the archive has it otherwise, or your answer would be said twice.
  if (here() && !typing() && shown(known.items.find(x => x.id === id)) !== drawn) answered();
}
/** What a page shows of a claim that an answer may change. */
const shown = c => c && JSON.stringify([c.claim, c.status, c.reply?.stance, c.reply?.text, c.sure, c.history?.filter(x => x.by !== 'you').length, c.evidence?.length]);
/** Drawn again after an answer, and the keyboard is where it was. */
function answered() {
  const was = document.activeElement;
  redraw();
  if (!was.isConnected) twin(was)?.focus({ preventScroll: true });
}
async function forget(c) {
  const all = claimsOf(c.agent),
    next = all[all.indexOf(c) + 1] || all[all.indexOf(c) - 1];
  try {
    const { trashed } = await send('DELETE', '/api/agent-memory/' + encodeURIComponent(c.id));
    known.items = known.items.filter(x => x.id !== c.id);
    if (here()) go(next ? at(next) : HOME, { replace: true });
    sayUndo('Forgotten.', async () => {
      put((await send('POST', '/api/agent-memory/restore', { id: trashed.id })).item);
      if (here()) go(at(c));
    });
  } catch (e) {
    failed(e);
  }
}
/** Lets one agent read what you wrote and marked, and say what it takes from it. Only you start this. */
function read(agent) {
  const it = { ctrl: new AbortController(), titles: [] };
  about = null;
  const end = line => {
    reading.delete(agent);
    if (line) toast(line, 6000);
    if (here()) redraw({ waits: true });
  };
  reading.set(agent, it);
  redraw();
  askServer(
    '/api/agent-memory/read',
    { agent },
    {
      ctrl: it.ctrl,
      onEvent(kind, data) {
        if (kind === 'reading') {
          it.titles.push(data.title);
          const list = document.querySelector(`.vc[data-agent=${agent}] .vc-titles`);
          list?.append(h('li', null, data.title));
          if (list) list.scrollTop = list.scrollHeight;
        } else if (kind === 'claim') {
          put(data.item);
          if (here() && !typing()) redraw();
        } else if (kind === 'none') end(data.reason || `${agentName(agent)} has nothing to add.`);
        else if (kind === 'done') end();
        return kind === 'none' || kind === 'done';
      },
      onFail: end,
      unfinished: () => end(`${agentName(agent)} stopped before it was done.`),
    },
  );
}

// ---------- drawing ----------
const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);

export function mount(main, r, ctx) {
  const page = h('div', { class: 'page mind minds even' });
  main.append(page);
  if (!known.installed) findAgents();
  if (!known.items) {
    if (known.loading) moved++; // you came before, and left while the first list was on its way
    const slow = setTimeout(
      () => {
        page.append(h('div', { class: 'mind-empty' }, h('p', null, 'Reading the agents’ memory')));
        announce('Reading the agents’ memory');
      },
      600,
    );
    load().then(() => {
      clearTimeout(slow);
      if (!page.isConnected) return;
      if (!known.failed) return drawRead();
      page.replaceChildren(
        h(
          'div',
          { class: 'mind-empty', 'data-empty': '' },
          h('p', { role: 'heading', 'aria-level': '1' }, 'The agents’ memory could not be read.'),
          b('Try again', () => redraw(), 'main big'),
        ),
      );
    });
    return {};
  }
  again();
  const words = (r.arg || '').split('/'),
    named = words.find(x => AGENTS.includes(x)),
    c = known.items.find(x => x.id === words.at(-1) && (!named || x.agent === named));
  if (c) return one(page, c, ctx);
  const front = asked().agent || named || null;
  const stop = voices(page, front);
  const turn = by => bring(AGENTS[(AGENTS.indexOf(front || (by > 0 ? AGENTS.at(-1) : AGENTS[0])) + by + AGENTS.length) % AGENTS.length]);
  ctx.onKey([']'], () => turn(1));
  ctx.onKey(['['], () => turn(-1));
  return { destroy: stop };
}

/** Brings one agent forward, or none. Choosing yourself ends what an agent chose. */
function bring(agent) {
  if (hand.layout.lists[ID]) {
    hand.userSuperseded('list.arrange', ID);
    hand.layout.lists[ID] = null;
  }
  const to = agent ? `${HOME}/${agent}` : HOME;
  if (location.hash === to) redraw({ keepScroll: false });
  else go(to, { replace: true });
}

/** Where it has it from: a link if that is in your archive, otherwise only its name. */
function from(s) {
  const p = h('p', { class: 'cm-from' }),
    words = [s.title, s.author, s.year].filter(Boolean).join(', ') || s.ref || '',
    chapter = s.ref && (isChapter(s.ref) ? s.ref : chapterOf(s.ref)),
    note = s.ref && s.ref.startsWith('note:') && s.ref.slice(5),
    href = s.ref && !note && !/^t-/.test(s.ref) && hrefFor(s.ref);
  if (s.ref && (A.get(s.ref) || (chapter && A.get(chapter)))) p.append(linkTo(s.ref));
  else p.append(href ? h('a', { href }, words) : words);
  if (chapter && !A.get(chapter))
    openChapter(chapter).then(
      () => p.replaceChildren(linkTo(s.ref)), // it is there, and nothing was known of it yet
      () => {},
    );
  if (note)
    api('GET', '/api/notes/file?path=' + encodeURIComponent(note)).then(
      () => p.replaceChildren(h('a', { href: hrefFor(s.ref) }, words)), // you may have moved it, or thrown it away
      () => {},
    );
  return p;
}

/** The three agents, each saying what it takes you to be. */
function voices(page, front) {
  const none = !known.items.length;
  page.append(h('h1', { class: 'sr-only' }, 'Agents’ memory'));
  page.classList.add('scroller', 'voices');
  if (none) page.classList.add('none');
  if (front && !none) page.dataset.front = AGENTS.indexOf(front) + 1;
  for (const agent of AGENTS) {
    const all = claimsOf(agent),
      more = all.length - FIRST > 0 && !opened.has(agent),
      said = (more ? all.slice(0, FIRST) : all).map(c => [SIZE[sureWord(c.sure)], claim(agent, c)]);
    const part = (name, ...inside) => {
      const claims = said.filter(([size]) => size === name).map(([, el]) => el);
      return h('div', { class: 'vz' + (claims.length > MANY ? ' many' : ''), 'data-part': name }, h('div', { class: 'vz-in' }, ...inside, claims));
    };
    const name = none
      ? agentName(agent)
      : h('button', { type: 'button', 'aria-pressed': String(agent === front), onclick: () => bring(agent === front ? null : agent) }, agentName(agent));
    const last = part('guess');
    last.firstElementChild.append(...[more ? b(`${all.length - FIRST} more`, () => (opened.add(agent), redraw()), 'vc-more') : null, foot(agent, all.length, none)].filter(Boolean));
    page.append(
      h(
        'section',
        { class: 'vc', 'data-agent': agent, 'aria-label': agentName(agent) },
        part('sure', h('h2', { class: 'voice', 'data-agent': agent }, name)),
        said.some(([size]) => size === 'fair') ? part('fair') : null,
        last,
      ),
    );
  }
  if (none) page.dataset.empty = '';
  return bodies(page);
}
const claim = (agent, c) =>
  h(
    'div',
    { class: 'cl ' + SIZE[sureWord(c.sure)], 'data-status': c.status, 'data-id': c.id },
    h('a', { class: 'cl-say voice', 'data-agent': agent, href: at(c) }, h('span', null, c.claim)),
    c.reply && c.reply.text ? h('p', { class: 'cl-reply mk-you' }, c.reply.text) : null,
  );

/** Under an agent's words: letting it read you. What it would be sent is said before it is sent. */
function foot(agent, count, none) {
  const now = reading.get(agent),
    name = agentName(agent);
  if (now)
    return h(
      'div',
      { class: 'vc-reading' },
      h('span', { role: 'status' }, 'Reading'),
      b('Stop', () => {
        now.ctrl.abort();
        reading.delete(agent);
        redraw();
      }),
      h(
        'ul',
        { class: 'vc-titles' },
        now.titles.map(t => h('li', null, t)),
      ),
    );
  if (known.installed && !known.installed.has(agent)) return h('span', { class: 'vc-away' }, 'Not on this computer');
  if (about === agent)
    return h(
      'div',
      { class: 'vc-ask' },
      h('p', null, `Your latest notes, journal entries and drafts will be sent to ${name}.`),
      b('Send them', () => read(agent), 'main'),
      b('Not now', () => {
        about = null;
        redraw();
      }),
    );
  return b(
    count ? 'Let it look again' : 'Let it get to know you',
    () => {
      about = agent;
      redraw();
      document.querySelector('.vc-ask .main')?.focus();
    },
    none ? 'main big' : 'vc-read',
  );
}

/** Only passages for it: it stands right of the middle, beside them. */
function leans(c) {
  const all = (c.evidence || []).filter(e => e.quote || e.note);
  return all.length > 0 && all.every(e => e.for);
}

/** One claim. What speaks for it stands on the left, what speaks against it on the right. */
function one(page, c, ctx) {
  const { onKey } = ctx;
  const passage = e => {
    const href = e.ref && hrefFor(e.ref),
      own = !e.quote; // the agent's words about it, when it quoted nothing
    return h(
      href ? 'a' : 'div',
      { class: 'ev-of', href },
      own
        ? h('p', { class: 'ev-note voice', 'data-agent': c.agent }, h('span', { class: 'ev-words' }, e.note))
        : h('q', { class: 'ev-words ' + (isYours(e) ? 'mk-you' : 'mk-book') }, e.quote),
      h('span', { class: 'ev-title' }, e.title || ''),
    );
  };
  const side = isFor => {
    const all = (c.evidence || []).filter(e => !!e.for === isFor && (e.quote || e.note)),
      list = h('div', { class: 'ev scroller-y' });
    const show = n => list.replaceChildren(...all.slice(0, n).map(passage), all.length > n ? more(all.length - n) : '');
    const more = left => b(`${left} more`, () => (show(all.length), settle()), 'vc-more');
    if (all.length) show(all.length > EVIDENCE + 1 ? EVIDENCE : all.length);
    list.addEventListener('scroll', () => settle(), { passive: true });
    return h('div', { class: 'cm-side ' + (isFor ? 'l' : 'r') }, all.length ? h('h3', null, isFor ? 'For' : 'Against') : null, list);
  };

  const app = ['First recorded.', 'Revised entry.', 'Observed during Read me.', 'Withdrawn by agent.']; // written by the app, so not said in the agent's voice
  const steps = []; // how sure it has been: a word each time the word changed, and what it said had changed its mind
  for (const x of [...(c.history || []), { sure: c.sure }]) {
    if (steps.at(-1)?.word !== sureWord(x.sure)) steps.push({ word: sureWord(x.sure), notes: [] });
    if (x.note && x.by !== 'you' && !app.includes(x.note)) steps.at(-1).notes.push(x.note);
  }
  const why = h('p', { class: 'cm-why voice', 'data-agent': c.agent, hidden: true }),
    whyOf = (s, e) => {
      const open = e.currentTarget.getAttribute('aria-expanded') !== 'true';
      why.textContent = open ? s.notes.join('\n') : '';
      why.hidden = !open;
      for (const x of e.currentTarget.closest('ol').querySelectorAll('button'))
        x.setAttribute('aria-expanded', String(open && x === e.currentTarget));
      settle();
    };
  const said = c.reply && c.reply.text ? h('p', { class: 'cl-reply mk-you' }, c.reply.text) : null;
  let close = null;
  const slip = h('div', {
    class: 'cm-slip',
    hidden: true,
    onkeydown: e => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    },
  });
  const stance = (label, value, act, cls = '') =>
    b(label, act, cls + (stanceOf(c) === value ? ' on' : ''), {
      'aria-pressed': String(stanceOf(c) === value),
    });
  const right = () => (stanceOf(c) === 'right' && !c.reply.text ? reply(c, null) : reply(c, 'right'));
  const notSo = () => {
    if (!slip.hidden) return;
    if (stanceOf(c) === 'not-so' && !c.reply.text && !unsaid.has(c.id)) return reply(c, null);
    const box = h('textarea', {
      rows: 2,
      class: 'mk-you',
      placeholder: 'What is so?',
      'aria-label': 'What is so instead',
      'data-unsent': '',
      spellcheck: 'true',
    });
    const had = (stanceOf(c) === 'not-so' && c.reply.text) || '';
    box.value = unsaid.get(c.id) ?? had;
    close = (saved = false) => {
      unsaid.delete(c.id);
      slip.hidden = true;
      acts.hidden = false;
      slip.replaceChildren();
      if (said) said.hidden = false;
      settle();
      if (!saved) acts.children[1].focus(); // on Not so, where you began
    };
    const save = () => {
      const text = box.value.trim() ? box.value : '';
      close(true);
      reply(c, had && !text ? null : 'not-so', text); // your words taken out take back what you said
      document.querySelectorAll('.claim .th-acts button')[1]?.focus({ preventScroll: true });
    };
    box.addEventListener('input', () => {
      if (unsaid.has(c.id)) unsaid.set(c.id, box.value);
      box.style.height = 'auto';
      box.style.height = box.scrollHeight + 'px';
      settle();
      slip.lastChild.scrollIntoView({ block: 'nearest' });
    });
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        save();
      }
    });
    slip.replaceChildren(box, h('div', { class: 'th-acts' }, b('Save', save, 'main'), b('Cancel', () => close())));
    slip.hidden = false;
    acts.hidden = true;
    if (said) said.hidden = true;
    box.focus();
    box.dispatchEvent(new Event('input'));
  };
  const acts = h(
    'div',
    { class: 'th-acts', role: 'group', 'aria-label': c.claim }, // so that you hear what you answer when you come to them
    stance('That is right', 'right', right, c.reply ? '' : 'main'),
    stance('Not so', 'not-so', notSo),
    b('Forget it', () => forget(c)),
  );
  const say = h('div', { class: 'th-say mk-agent mk-inferred', 'data-agent': c.agent }, h('p', { role: 'heading', 'aria-level': '1' }, c.claim));
  const longer = [c.text, c.summary].find(t => typeof t === 'string' && t.trim() && t.trim() !== c.claim.trim());
  const middle = h(
    'div',
    { class: 'cm-mid', onscroll: () => settle() },
    h('div', { class: 'th-by' }, h('span', { class: 'mk-name', 'data-agent': c.agent }, agentName(c.agent))),
    say,
    h(
      'ol',
      { class: 'cm-sure', 'aria-label': 'How sure it has been' },
      steps.map(s =>
        h(
          'li',
          null,
          s.notes.length ? h('button', { type: 'button', 'aria-expanded': 'false', onclick: e => whyOf(s, e) }, s.word) : s.word,
        ),
      ),
    ),
    why,
    longer || (c.findings || []).length || (c.sources || []).length
      ? h(
          'div',
          { class: 'cm-more scroller-y voice', 'data-agent': c.agent, tabindex: '0' },
          longer ? longer.split(/\n\s*\n/).map(p => h('p', null, p)) : null,
          (c.findings || []).map(f => h('p', { class: 'cm-found' }, typeof f === 'object' ? [f.title, f.text, f.summary, f.note, f.quote].filter(Boolean).join(' — ') : f)),
          (c.sources || []).map(from),
        )
      : null,
    said,
    slip,
    acts,
  );
  const canvas = threads(),
    el = h('div', {
      class: 'claim' + (leans(c) ? ' unopposed' : ''),
      'data-agent': c.agent,
      'data-id': c.id,
      'data-status': c.status === 'contested' ? 'contested' : c.reply ? 'kept' : 'new',
      'data-brief': c.claim.length <= 140 ? '' : null, // in a wide window it can stand large
    });
  const left = side(true),
    rightSide = side(false);
  el.append(left, middle, rightSide, canvas);

  const all = inOrder(),
    i = all.indexOf(c),
    to = n => all[n] && ctx.go(at(all[n]), { replace: true });
  page.classList.add('claimed');
  page.append(
    el,
    h(
      'footer',
      { class: 'fd-foot' },
      h('a', { class: 'mbt', href: HOME }, 'All of it'),
      all.length > 1
        ? h(
            'div',
            { class: 'fd-step' },
            b(arrow('back'), () => to(i - 1), '', { disabled: i < 1, 'aria-label': 'The one before' }),
            b(arrow('on'), () => to(i + 1), '', { disabled: i === all.length - 1, 'aria-label': 'The next one' }),
          )
        : h('span'),
      h('span'),
    ),
  );

  /* A thread from every passage in sight to the claim. */
  function settle() {
    if (!el.isConnected) return;
    const o = el.getBoundingClientRect(),
      m = say.getBoundingClientRect();
    canvas.replaceChildren();
    canvas.setAttribute('width', o.width);
    canvas.setAttribute('height', o.height);
    for (const [col, isLeft] of [
      [left, true],
      [rightSide, false],
    ]) {
      const view = col.querySelector('.ev').getBoundingClientRect();
      for (const q of col.querySelectorAll('.ev-words')) {
        const range = document.createRange();
        range.selectNodeContents(q);
        const words = range.getBoundingClientRect(),
          y = words.top + words.height / 2;
        if (y < view.top || y > view.bottom) continue;
        const within = Math.max(m.top + 16, Math.min(y, m.bottom - 16)),
          half = (m.top + m.bottom) / 2;
        if (isLeft ? view.right > m.left : view.left < m.right) {
          // A narrow window: the evidence lies under the claim.
          if (isLeft) thread(canvas, words.left - 9, y, m.left - 4, half, 'l', (o.left + m.left) / 2);
          else thread(canvas, words.right + 9, y, m.right + 4, half, 'r', (o.right + m.right) / 2);
          continue;
        }
        if (isLeft) thread(canvas, words.right + 9, y, m.left, within, 'l');
        else thread(canvas, words.left - 9, y, m.right, within, 'r');
      }
    }
  }
  if (unsaid.has(c.id)) notSo();
  settle();
  document.fonts.ready.then(settle);
  const watch = new ResizeObserver(settle);
  watch.observe(el);
  onKey(['k', 'K'], right);
  onKey(['c', 'C'], notSo);
  onKey(['x', 'X'], () => forget(c));
  onKey(['ArrowRight', ']'], () => to(i + 1));
  onKey(['ArrowLeft', '['], () => to(i - 1));
  return { destroy: () => watch.disconnect(), focus: () => (slip.hidden ? acts : slip).querySelector('textarea, button') };
}
