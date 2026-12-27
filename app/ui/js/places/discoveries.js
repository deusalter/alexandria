/* Discoveries: what the agents found between two of your books, handed to you one at a time.
     #discovery            the first one you have not answered
     #discovery/<id>       that one
     #discovery/new|kept|contested|dismissed    all of a kind, as an index
     #discovery/look       choose where to look
   Before an agent has found anything: what stands near your own words, found on this computer (server/connections/near.mjs). */
import { A, AGENTS, agentName, api } from '../archive.js';
import { inShort, modeNow, yes } from '../discoveries-yes.js';
import { on } from '../bus.js';
import { curly, h } from '../dom.js';
import { errandsLink, proposedLink } from '../errands.js';
import { hand } from '../hand.js';
import { onKey } from '../keys.js';
import { slashTo } from '../mind/find-key.js';
import { join, keepSettled, leaf, readFor, settleLeaf, thread, threads, wholeOf } from '../mind/join.js';
import { isNote, noteLine, noteTitle, readAgain } from '../mind/note-leaf.js';
import { pile } from '../mind/pile.js';
import { passageOf } from '../mind/things.js';
import { arrow, closeMenu, openMenu } from '../menu.js';
import { comingBack, getOne, NO_AGENT, whoIs } from '../no-agent.js';
import { announce, nothing, nowhere, toast, unread } from '../pieces.js';
import { inSight, putBack, recall } from '../in-sight.js';
import { go, redraw, replace } from '../router.js';
import { runs } from '../script.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';

const FEW = 4; // of a kind, that stand on the page whole
const KINDS = { new: 'New', kept: 'Kept', contested: 'Contested', dismissed: 'Dismissed' };
const MODES = { off: 'Off', ask: 'When you ask', daily: 'A few a day' };
const PAGE = 200;

// ---------- what the server knows ----------
let asking = null; // { at, mode, then }: the question before anything of yours is sent
let lacks = '', looked = 0; // what is said when the agent that would look is not on this computer
let askedOf = null; // the agent you were asked about by itself, once in a sitting
const known = { near: null, nearOld: false, nearMore: false, nearFrom: null, nearSaid: false, items: null, settings: null, folders: [], notes: 0, failed: false, absent: false, loading: null };
let looking = null; // { ctrl, left, right, say, ended }

async function readAll() {
  const items = [];
  for (let cursor = ''; cursor != null;) {
    const page = await api('GET', `/api/discoveries?limit=${PAGE}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
    items.push(...page.items);
    cursor = page.nextCursor || null;
  }
  return items;
}
let saving = Promise.resolve();
/** What stands near what you wrote or marked. True when it is something else than before. */
let nearing = null; // { from, done }
let changes = 0; // how often something was written: an answer from before the last time is asked for again
function readNear() {
  if (nearing?.from === changes) return nearing.done;
  const mine = (nearing = { from: changes });
  known.nearOld = false;
  return (mine.done = api('GET', `/api/discoveries/near${nearAt ? '?open=' + encodeURIComponent(nearAt) : ''}`).catch(() => ({ pairs: known.near || [] })).then(({ pairs = [], more, late, byThought, open: now }) => {
    if (nearing !== mine) return nearing ? nearing.done : false;
    nearing = null;
    if (now?.closed && asking && !asking.at && asking.mode !== 'daily') asking = null; // what was asked about is private now
    const was = known.near,
      open = known.nearFrom === mine.from && was?.find(p => p.key === nearAt), // nothing was written since: what lies open stays
      shown = l => JSON.stringify(l?.map(p => ({ ...p, worth: 0 }))); // their words too, and whether an agent may read them
    known.nearFrom = late ? null : mine.from;
    known.nearMore = Boolean(more);
    known.nearSaid = Boolean(byThought);
    known.near = !open || pairs.some(p => p.key === nearAt) ? pairs : [{ ...open, closed: now ? now.closed : open.closed }, ...pairs];
    return shown(known.near) !== shown(was);
  }));
}
/** As long as the server has more to read there may be better ones: asked for now and then while you are here. */
function keepNear(page) {
  readNear().then(other => {
    if (other && here() && !asking) redraw({ waits: true }); // this page may have been drawn again meanwhile
    else if (known.nearMore) setTimeout(() => page.isConnected && keepNear(page), 4000);
  });
}
let nearAt = null; // the one that lies open
let shownNow = null; // the last one the server was told of: on another day it comes after what never lay open
let answered = 0; // how often you answered one: a list read meanwhile may not know of it
/** All of it, as it stands once what you answered is kept. */
async function readNow() {
  for (;;) {
    await saving;
    const before = answered;
    const all = await Promise.all([readAll(), api('GET', '/api/discoveries/settings').catch(() => null), readFolders()]);
    if (before === answered) return all;
  }
}
function load() {
  known.loading ||= readNow()
    .then(
      ([items, settings]) => {
        known.items = A.discoveries = items;
        known.settings = settings;
        known.failed = known.absent = false;
      },
      e => {
        // An archive served without them: none, and nothing that could be asked for.
        if (e.status === 404) known.items = A.discoveries = [];
        known.absent = e.status === 404;
        known.failed = !known.absent;
      },
    )
    .finally(() => {
      known.loading = null;
    });
  return known.loading;
}
const may = x => x.allowAgents !== false;
const notesIn = folder => api('GET', `/api/notes/tree?sync=0&includeAttachments=false&forAgents=1&folder=${encodeURIComponent(folder)}`);
/** The folders with notes an agent may read; of one that is private, those in it that are not. */
const openIn = async tree => (await Promise.all((tree.folders || []).filter(f => f.open).map(async f => (may(f) ? [f] : openIn(await notesIn(f.path)))))).flat();
/** All your notes as one, and each folder of them: those an agent may read. True when they are others than before. */
async function readFolders() {
  const tree = await notesIn('').catch(() => null),
    open = tree && (await openIn(tree).catch(() => null));
  if (!open) return false;
  const was = JSON.stringify([known.notes, known.folders]);
  known.notes = (tree.folders || []).reduce((n, f) => n + f.open, (tree.files || []).filter(may).length);
  // Two of one name say where they are.
  known.folders = open.map(f => ({ id: 'note-folder:' + f.path, title: open.some(o => o !== f && o.name === f.name) ? f.path.split('/').join(' / ') : f.name }));
  if (known.notes && may(tree)) known.folders.unshift({ id: 'note-folder:.', title: 'Your notes' });
  return was !== JSON.stringify([known.notes, known.folders]);
}
/** The agents that can look. */
const lookers = () => {
  const can = known.settings?.supportedAgents;
  return can ? AGENTS.filter(a => can.includes(a)) : AGENTS;
};
/** The agents that can answer when you contest their thought. */
const answerers = () => {
  const can = known.settings?.answerAgents || known.settings?.supportedAgents;
  return can ? AGENTS.filter(a => can.includes(a)) : AGENTS;
};
const here = () => state.route && state.route.surface === 'discovery';
const writingHere = () => {
  const a = document.activeElement;
  return Boolean(
    document.querySelector('.th-slip:not([hidden])') || (a && a.matches && a.matches('.th-slip textarea')),
  );
};
/* Your notes say nothing when you change them or what agents may read: coming back here, they are looked at again. */
let away = false;
on('route', () => (away ||= !here()));
function comeBack() {
  if (!away) return;
  away = false;
  readAgain();
  nearChanged();
  // What is on may have been changed in Settings.
  if (known.settings) {
    const was = known.settings;
    api('GET', '/api/discoveries/settings').then(now => {
      if (known.settings !== was) return; // chosen here meanwhile
      known.settings = now;
      if (here() && !writingHere() && ['mode', 'agent', 'asks'].some(k => now[k] !== was[k])) redraw();
    }, () => {});
  }
  if (known.items) readFolders().then(other => other && here() && choosing() && redraw());
}
const choosing = () => !looking && (state.route.arg === 'look' || !known.items.length);
function nearChanged() {
  known.nearOld = true;
  changes += 1;
}
on('archive:changed', () => {
  nearChanged();
  // What lies open is read again first, so that no words stand there that you have just taken out.
  if (known.items) load().then(() => here() && known.near && readNear()).then(() => here() && !(looking && onLook()) && !writingHere() && redraw({ waits: true })); // the keyboard stays where it is
});

let laid = []; // the two sides of what lies open
// A note written elsewhere, or made private or open there: what lies open here is so at once, and drawn when both have been read.
on('elsewhere', ({ changes }) => {
  if (changes && !changes.some(c => ['privacy', 'note-doc', 'note-file'].includes(c.kind))) return;
  nearChanged();
  readAgain();
  if (here()) Promise.all([known.near && readNear(), readFor(laid)]).then(other => other.some(Boolean) && here() && !writingHere() && redraw({ waits: true }));
});

const current = d => known.items?.find(x => x.id === d.id) || d;

/** Why you contest them, as far as you have written it, until the archive has it. refused: it was sent, and not kept. */
const whys = new Map(); // id → { words, refused }
const newest = new Map(); // id → what you said to it last

async function answer(d, verdict, reason) {
  d = current(d);
  const was = { status: d.status, response: d.response },
    mine = {},
    last = () => newest.get(d.id) === mine;
  newest.set(d.id, mine);
  d.status = verdict;
  d.response = reason ? { text: reason } : verdict === 'new' ? null : d.response;
  // The button you pressed is gone: the keyboard goes to what stands in its place.
  // One you have gone to since stays yours when this is drawn again.
  const said = x => (x.getAttribute('aria-label') || x.textContent).trim();
  let page = '';
  const drawn = () => {
    const shows = JSON.stringify([d.status, d.response?.text, d.answers]);
    if (shows === page && document.querySelector('.thought')) return; // the lists are put in order anew
    page = shows;
    const at = document.querySelector('.page')?.contains(document.activeElement) && document.activeElement,
      name = at && said(at);
    redraw();
    if (!at || !nowhere()) return;
    const same = [...document.querySelectorAll('.page :is(a, button)')].find(x => x.localName === at.localName && said(x) === name);
    (same || [...document.querySelectorAll('.thought .th-acts button')].find(x => x.checkVisibility()))?.focus({ preventScroll: true });
  };
  drawn();
  announce(KINDS[verdict]);
  answered += 1;
  const req = api('POST', `/api/discoveries/${encodeURIComponent(d.id)}/verdict`, reason ? { verdict, reason } : { verdict });
  saving = saving.then(() => req).catch(() => {});
  try {
    const saved = await req;
    if (last()) whys.delete(d.id);
    if (saved && saved.discovery) {
      Object.assign(d, saved.discovery);
      const cur = current(d);
      if (cur !== d) Object.assign(cur, saved.discovery);
    }
  } catch (e) {
    if (reason) whys.set(d.id, { words: reason, refused: last() }); // they stand in the field again
    if (!last()) return; // you have said something else to it since
    Object.assign(d, was);
    const cur = current(d);
    if (cur !== d) Object.assign(cur, was);
    toast('Could not save that. Try again.');
  }
  if (here() && !writingHere()) drawn(); // you may be writing about another one by now
}
/** An agent answers what you said against its thought. Only when you ask it to. */
let answering = null; // { id, agent, text, ctrl }
let answerLetGoBy = 0;
async function hear(d) {
  d = current(d);
  if (answering) {
    if (answering.id !== d.id) toast(agentName(answering.agent) + ' is still answering another discovery.');
    return;
  }
  const onThis = () => here() && state.route.arg === d.id;
  const ctrl = new AbortController();
  const run = (answering = { id: d.id, agent: d.agent, text: '', ctrl });
  if (onThis()) redraw();
  try {
    await saving;
    await lookWhenAsked();
    if (answering !== run || ctrl.signal.aborted || current(d).status !== 'contested') return;
    await askServer(
      `/api/discoveries/${encodeURIComponent(d.id)}/answer`,
      { agent: d.agent },
      {
        ctrl,
        otherwise: 'delta',
        letGoBy: answerLetGoBy,
        onEvent(kind, data) {
          if (answering !== run) return true;
          if (kind === 'delta') {
            const chunk = typeof data === 'string' ? data : data?.text || '';
            if (chunk) {
              run.text += chunk;
              if (onThis()) {
                const live = document.querySelector('.th-answer-live');
                if (live) {
                  const box = live.closest('.th-talk'), below = box && box.scrollHeight - box.clientHeight - box.scrollTop > 24; // you are reading further up
                  live.textContent = curly(run.text);
                  if (box) {
                    box.style.setProperty('--all', box.scrollHeight + 'px');
                    if (!below) box.scrollTop = box.scrollHeight;
                  }
                } else redraw();
              }
            }
            return false;
          }
          if (kind === 'done') {
            if (data?.answer && data?.discovery) {
              Object.assign(d, data.discovery);
              const cur = known.items?.find(x => x.id === d.id);
              if (cur && cur !== d) Object.assign(cur, data.discovery);
            } else if (!data?.aborted) toast(whyNot(data || {}));
            return true;
          }
          return false;
        },
        onFail(msg) {
          if (answering === run) toast(msg || agentName(d.agent) + ' could not answer. Try again.');
        },
        unfinished() {
          if (answering === run && !ctrl.signal.aborted) toast(agentName(d.agent) + ' stopped before finishing.');
        },
      },
    );
  } catch (e) {
    if (!ctrl.signal.aborted) toast(agentName(d.agent) + ' could not answer. Try again.');
  }
  if (answering === run) {
    answering = null;
    if (onThis()) redraw();
  }
}
const whyNot = said =>
  said.ceilingReached
    ? 'That is all for today.'
    : said.blocked && !said.modeOff
      ? 'You keep these pages from the agents.'
      : said.reason || 'Nothing worth your time between these two.';
/** Asking is what turns it on: 'Off' is how an archive starts. */
const mustAsk = () => Boolean(known.settings?.asks);
function ask(mode, then = null) {
  asking = { at: state.route.arg, mode, then };
  redraw();
}
/** The question goes, and the keyboard is where it was asked from. */
function unask() {
  asking = null;
  redraw();
  holdOn();
}
/** Esc: the question first, then the place. */
const leaveBy = () => (asking ? unask() : go('#discovery'));
function holdOn() {
  if (document.activeElement === document.body) document.querySelector('.choosing .th-acts .main, .thought .th-acts button, .fd-look button')?.focus({ preventScroll: true });
}
const lookWhenAsked = () => (known.settings?.mode === 'off' ? setMode({ mode: 'ask' }) : null);
async function setMode(change) {
  const was = known.settings;
  known.settings = { ...was, ...change };
  redraw();
  try {
    known.settings = { ...known.settings, ...(await api('PUT', '/api/discoveries/settings', change)) };
  } catch (e) {
    known.settings = was;
    toast('Could not change that. Try again.');
    // Another agent was chosen elsewhere, or more is sent now: the question says so when it is asked again.
    if (change.yes) known.settings = await api('GET', '/api/discoveries/settings').catch(() => was);
  }
  if (here()) redraw();
}

// ---------- drawing ----------
const b = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);
const count = kind => known.items.filter(d => d.status === kind).length;
/** In the order an agent put them, when one did. */
const ORDERS = {
  strength: (a, b) => (b.strength || 0) - (a.strength || 0),
  recent: (a, b) => String(b.date || '').localeCompare(a.date || ''),
  agent: (a, b) => AGENTS.indexOf(a.agent) - AGENTS.indexOf(b.agent),
};
const arranged = () => hand.layout.lists.discovery || {};
const ofKind = kind => known.items.filter(d => d.status === kind).sort(ORDERS[arranged().order] || (() => 0));

/* An agent can bring another kind to the front. What lay open comes back when that is undone. */
let brought = null; // { group, from, to }
function openAt(arg) {
  const group = KINDS[arranged().group] ? arranged().group : null,
    was = brought;
  if (was && was.group === group) return arg;
  const first = group && ofKind(group)[0];
  brought = { group, from: arg, to: first ? first.id : null };
  if (!was || (arg && !known.items.some(d => d.id === arg))) return arg; // an address opened by hand, or an index
  return first ? first.id : was.to === arg ? was.from : arg;
}

/** Whether anybody is here to be asked for a yes; the page says it otherwise when that has changed. */
async function whoIsHere(anew) {
  if (!known.settings) return;
  if (!anew && Date.now() - looked < 15000) return;
  looked = Date.now();
  const was = lacks,
    got = await whoIs(),
    agent = known.settings.agent;
  lacks = !got || got.includes(agent) ? '' : got.length ? agentName(agent) + ' is not installed on this computer.' : NO_AGENT;
  if (lacks !== was && here() && !writingHere()) redraw();
}

export function mount(main, r) {
  comeBack();
  show(main, r);
  const back = comingBack(whoIsHere);
  if (here()) (known.items ? Promise.resolve() : load()).then(() => whoIsHere());
  return {
    key: slashTo(() => main.querySelector('.ix:not(.few) .ix-find')),
    destroy: () => {
      closeMenu(false);
      leaveIndex();
      back();
    },
  };
}
function show(main, r) {
  const page = h('div', { class: 'page mind finds even' });
  main.append(page);
  if (!known.items) {
    load().then(() => {
      if (!page.isConnected) return;
      if (known.failed) page.replaceChildren(failed());
      else redraw();
    });
    return;
  }
  if (known.absent) {
    page.append(nothing('No discoveries yet'));
    return;
  }
  // A few a day, for an agent you haven't said yes to: nothing is sent, and you are asked once.
  if (!asking && mustAsk() && known.settings.mode === 'daily' && askedOf !== known.settings.agent) {
    askedOf = known.settings.agent;
    asking = { at: r.arg, mode: 'daily' };
  }
  if (asking && asking.at !== r.arg) asking = null;
  draw(page, r);
  question(page);
}
function draw(page, r) {
  if (looking && (r.arg === 'look' || !known.items.length)) return look(page);
  if (looking && looking.ended) looking = null; // read, and left behind
  if (r.arg === 'look') return choose(page);
  if (KINDS[r.arg]) return index(page, r.arg);
  const arg = openAt(r.arg),
    group = arranged().group;
  const d = known.items.find(x => x.id === arg) || (KINDS[group] && ofKind(group)[0]) || ofKind('new')[0];
  if (d) {
    if (r.arg !== d.id) {
      if (asking) asking.at = d.id;
      replace('#discovery/' + d.id);
    }
    return one(page, d);
  } // it stays when it is answered
  if (!known.near || known.nearOld) keepNear(page);
  else if (known.nearMore) setTimeout(() => page.isConnected && keepNear(page), 4000);
  // When you have answered all of them, what was found here by what it says goes on.
  if (known.items.length) return known.near?.length && known.nearSaid ? nearby(page) : none(page);
  if (!known.near) return page.append(h('div', { class: 'mind-empty' }, h('h1', null, 'Discoveries')), foot(null));
  return known.near.length ? nearby(page) : choose(page);
}
const failed = () =>
  h(
    'div',
    { class: 'mind-empty', 'data-empty': 'true' },
    h('p', { role: 'heading', 'aria-level': '1' }, 'Your discoveries could not be read.'),
    b('Try again', () => redraw(), 'main big'),
  );

function foot(kind, middle, offered = false) {
  const s = known.settings || {};
  const turn = m => {
    if (m !== 'off' && mustAsk()) return ask(m);
    if (m === 'off') store.set(NO, true);
    const asked = asking;
    asking = null;
    return setMode({ mode: m }).then(() => asked && here() && holdOn());
  };
  const mode =
    s.mode &&
    h(
      'button',
      {
        type: 'button',
        class: 'mbt',
        'aria-describedby': 'fd-what',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        onclick: e =>
          openMenu(e.currentTarget, [
            ...Object.keys(MODES).map(m => ({ label: MODES[m], on: modeNow(s) === m, act: () => turn(m) })),
            ...(lookers().length > 1
              ? [null, ...lookers().map(a => ({ label: agentName(a), on: s.agent === a, act: () => setMode({ agent: a }) }))]
              : []),
          ]),
      },
      MODES[modeNow(s)],
      arrow(),
    );
  return h(
    'footer',
    { class: 'fd-foot' },
    known.items.length
      ? h(
          'nav',
          { class: 'fd-kinds', 'aria-label': 'Discoveries' },
          Object.keys(KINDS)
            .filter(k => k === 'new' || count(k))
            .map(k =>
              h(
                'a',
                {
                  class: k === kind ? 'on' : null,
                  'aria-current': k === kind ? 'true' : null,
                  href: k === 'new' ? '#discovery' : '#discovery/' + k,
                  // Choosing for yourself ends what an agent chose.
                  onclick: () => arranged().group && arranged().group !== k && hand.userSuperseded('list.arrange', 'discovery'),
                },
                KINDS[k],
                ' ',
                h('span', { class: 'n' }, count(k)),
              ),
            ),
        )
      : h('span'),
    middle || h('span'),
    h(
      'div',
      { class: 'fd-look' },
      proposedLink(),
      errandsLink(),
      mode ? h('span', { class: 'fd-what', id: 'fd-what' }, 'New discoveries') : null,
      mode || null,
      offered || state.route.arg === 'look' || !known.items.length
        ? null
        : b(looking ? 'Looking' : 'Look now', () => go('#discovery/look')),
    ),
  );
}

/** One discovery: the two pages and the thought between them. */
function one(page, d) {
  const same = ofKind(d.status),
    i = same.indexOf(d),
    fresh = ofKind('new').filter(x => x !== d);
  const step = k => same.length > 1 && go('#discovery/' + same[(i + k + same.length) % same.length].id);
  const seen = store.get('discoveries.seen', []),
    arriving = d.status === 'new' && !seen.includes(d.id);
  if (arriving) store.set('discoveries.seen', [...seen, d.id].slice(-600));

  let acts;
  if (d.status === 'new') {
    const why = h('textarea', { class: 'mk-you', rows: 3, placeholder: 'Why not?', 'data-unsent': '' });
    const kept = whys.get(d.id),
      refused = Boolean(kept?.refused);
    why.value = kept?.words || '';
    why.addEventListener('input', () => whys.set(d.id, { words: why.value }));
    const contest = () => why.value.trim() && answer(d, 'contested', why.value.trim());
    why.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        contest();
      }
    });
    const slip = h(
      'div',
      {
        class: 'th-slip',
        hidden: !refused,
        onkeydown: e => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          swap(false);
        },
      },
      why,
      h(
        'div',
        { class: 'th-acts' },
        b('Contest', contest, 'main'),
        b('Cancel', () => swap(false)),
      ),
    );
    const row = h(
      'div',
      { class: 'th-acts', hidden: refused },
      b('Keep', () => answer(d, 'kept'), 'main'),
      b('Contest', () => swap(true)),
      b('Dismiss', () => answer(d, 'dismissed')),
    );
    const swap = on => {
      if (!on && whys.has(d.id)) whys.set(d.id, { words: why.value });
      slip.hidden = !on;
      row.hidden = on;
      el.settle();
      (on ? why : row.children[1]).focus({ preventScroll: true });
    };
    acts = [row, slip];
    onKey(['k', 'K'], () => answer(d, 'kept'));
    onKey(['c', 'C'], () => swap(true));
    onKey(['x', 'X'], () => answer(d, 'dismissed'));
  } else {
    acts = h(
      'div',
      { class: 'th-acts' },
      answering?.id === d.id
        ? [
            h('span', { class: 'th-verdict', role: 'status' }, agentName(d.agent) + ' is answering'),
            b('Stop', () => {
              const cur = answering;
              answering = null;
              answerLetGoBy = performance.now() + 5000;
              cur?.ctrl.abort();
              redraw();
            }),
          ]
        : [h('span', { class: 'th-verdict' }, KINDS[d.status]), b('Undo', () => answer(d, 'new'))],
      fresh.length ? b('Next', () => go('#discovery/' + fresh[0].id), 'main') : null,
    );
  }
  const theirs = d.answers || [];
  const talk =
    d.response && d.response.text
      ? [
          h('p', { class: 'th-reply mk-you' }, d.response.text),
          ...theirs.map(a =>
            h(
              'div',
              { class: 'th-answer mk-agent', 'data-agent': a.agent },
              h('p', null, h('b', { class: 'mk-name' }, agentName(a.agent)), ' ', curly(a.text)),
            ),
          ),
          answering?.id === d.id && answering.text
            ? h(
                'div',
                { class: 'th-answer mk-agent', 'data-agent': d.agent, 'aria-live': 'polite' },
                h('p', null, h('b', { class: 'mk-name' }, agentName(d.agent)), ' ', h('span', { class: 'th-answer-live' }, curly(answering.text))),
              )
            : null,
        ]
      : null;
  const ask =
    talk && d.status === 'contested' && !theirs.length && answerers().includes(d.agent) && answering?.id !== d.id
      ? h(
          'div',
          { class: 'th-acts' },
          b(`Let ${agentName(d.agent)} answer`, () => hear(d)),
        )
      : null;
  const el = join(d, { talk, below: [ask, acts].flat(), arriving });
  page.append(
    el,
    foot(
      d.status,
      same.length > 1
        ? h(
            'div',
            { class: 'fd-step' },
            h('button', { type: 'button', class: 'mbt', 'aria-label': 'Previous', onclick: () => step(-1) }, arrow('back')),
            h('a', { class: 'mbt', href: '#discovery/' + d.status, title: 'All of them' }, `${i + 1} of ${same.length}`),
            h('button', { type: 'button', class: 'mbt', 'aria-label': 'Next', onclick: () => step(1) }, arrow('on')),
          )
        : null,
    ),
  );
  onKey(['ArrowLeft', '['], () => step(-1));
  onKey(['ArrowRight', ']'], () => step(1));
  keepLevel(el, d.nodes);
}
/** Keeps a join level while its pages are read, faces load and the window changes. */
function keepLevel(el, nodes) {
  keepSettled(el, el.settle);
  fetchPages(el, nodes);
}
/** Draws again once a page that was not in memory has been read. A page that cannot be read changes nothing. */
const fetchPages = (el, nodes) => readFor((laid = nodes)).then(came => came && el.isConnected && redraw({ waits: true }));

/** Your own words and what stands near them. Nobody claims anything of the two: the title is the words they share, if there are any. */
function nearby(page) {
  const all = known.near,
    i = Math.max(0, all.findIndex(p => p.key === nearAt)),
    pair = all[i],
    agent = known.settings?.agent;
  nearAt = pair.key;
  if (shownNow && shownNow !== pair.key) asking = null; // it was about the one before
  if (shownNow !== pair.key) api('POST', '/api/discoveries/near/shown', { key: (shownNow = pair.key) }).catch(() => {});
  const step = k => {
    nearAt = all[(i + k + all.length) % all.length].key;
    redraw();
    if (document.activeElement === document.body) document.querySelector(`.fd-step [aria-label=${k < 0 ? 'Previous' : 'Next'}]`)?.focus({ preventScroll: true });
  };
  const nodes = [pair.left, pair.right].map(n => ({ ...n, title: n.workTitle })),
    el = join({ title: pair.words.slice(0, 4).join('\u00a0· ') || null, nodes }, {
      below: [
        h(
          'div',
          { class: 'th-acts col' },
          pair.closed ? h('span', { class: 'th-verdict' }, 'Private') : agent ? b('Ask ' + agentName(agent), () => startLook(agent, pair), mustAsk() ? '' : 'main') : null,
          b('Look elsewhere', () => go('#discovery/look')),
        ),
      ],
    });
  if (!pair.words.length) page.append(h('h1', { class: 'sr-only' }, [...el.querySelectorAll('.lf-book')].map(x => x.textContent).join(' and ')));
  page.append(
    el,
    foot(
      known.items.length ? 'new' : null,
      all.length > 1
        ? h(
            'div',
            { class: 'fd-step' },
            h('button', { type: 'button', class: 'mbt', 'aria-label': 'Previous', onclick: () => step(-1) }, arrow('back')),
            h('span', null, `${i + 1} of ${all.length}`),
            h('button', { type: 'button', class: 'mbt', 'aria-label': 'Next', onclick: () => step(1) }, arrow('on')),
          )
        : null,
      true,
    ),
  );
  if (all.length > 1) {
    onKey(['ArrowLeft', '['], () => step(-1));
    onKey(['ArrowRight', ']'], () => step(1));
  }
  keepLevel(el, nodes);
}

/** Nothing new: said once, with what can be done about it. */
function none(page) {
  lie(page, 'Nothing new', b('Look now', () => go('#discovery/look'), 'main big'));
  page.append(foot('new', null, true));
}
/** Two pages lie open and wait, with how your books or drafts begin when there are no more than two. */
function lie(page, title, act, chapters = []) {
  const side = (ref, k) => {
      const x = ref && passageOf({ ref });
      return x?.quote ? leaf(x, k) : blank(k);
    },
    [l, r] = [side(chapters[0], 'l'), side(chapters[1], 'r')],
    h1 = h('h1', { class: 'th-title' }, h('span', null, title)),
    canvas = threads(),
    el = h('section', { class: 'join looking lying' }, l, h('div', { class: 'thought mind-empty', 'data-empty': 'true' }, h1, h('div', { class: 'th-acts' }, act)), r, canvas);
  page.append(el);
  keepSettled(el, () => {
    for (const x of [l, r]) if (x.view) settleLeaf(x);
    const box = el.getBoundingClientRect(),
      [a, m, z] = [l, h1.firstChild, r].map(x => x.getBoundingClientRect()),
      y = m.top + m.height / 2;
    canvas.setAttribute('width', box.width);
    canvas.setAttribute('height', box.height);
    canvas.replaceChildren();
    if (a.right > m.left) return; // one above the other
    thread(canvas, a.right, y, m.left - 16, y, 'l');
    thread(canvas, z.left, y, m.right + 16, y, 'r');
  });
  if (chapters.length) fetchPages(el, chapters.map(ref => ({ ref })));
}

/** All of a kind, set like a concordance: one book's words run up to the title, the other's run on from it. */
let standing = null; // the index on the page: { kind, find, view }
let kept = null; // what stood in it, for the one drawn in its place in the same moment
/** An index is drawn again whenever an answer comes back. What you typed into Find, the caret and the row you were on go over. */
function leaveIndex() {
  if (!standing) return;
  const { kind, find, view } = standing,
    a = document.activeElement;
  standing = null;
  kept = {
    kind,
    text: find.value,
    caret: a === find && [find.selectionStart, find.selectionEnd, find.selectionDirection],
    row: view.contains(a) ? a.dataset.id : null,
  };
  queueMicrotask(() => (kept = null));
}
function index(page, kind) {
  const all = ofKind(kind);
  let rows = all,
    height = 44;
  const body = h('div', { class: 'ix-body' }),
    view = h('div', { class: 'ix-view scroller' }, body);
  const about = new Map(
    all.map(d => [
      d,
      d.nodes.map(n => {
        if (isNote(n.ref)) return noteTitle(n);
        const w = wholeOf(n.ref);
        return (w && (w.short || w.title)) || '';
      }),
    ]),
  );
  const find = h('input', {
    class: 'ix-find',
    type: 'search',
    placeholder: 'Find',
    'aria-label': 'Find in ' + KINDS[kind],
    oninput: () => {
      sift();
      view.scrollTop = 0;
      draw();
    },
  });
  const sift = () => {
    const q = find.value.trim().toLowerCase();
    rows = q
      ? all.filter(d => [d.title, d.thesis, ...d.nodes.map(n => n.quote), ...about.get(d)].join('\n').toLowerCase().includes(q))
      : all;
  };
  const was = kept?.kind === kind ? kept : null;
  let back = was?.row; // drawn only once the page is scrolled to where it was
  if (was) {
    find.value = was.text;
    sift();
  }
  standing = { kind, find, view };
  const words = (n, side) =>
    h(
      'span',
      { class: `ix-words ${side} ${isNote(n.ref) ? 'mk-you' : 'mk-book'}`, ...runs(n.quote || '') },
      h('bdi', { dir: 'auto' }, isNote(n.ref) ? noteLine(n.quote) : n.quote),
    );
  const row = (d, i) =>
    h(
      'a',
      { class: 'ix-row', href: '#discovery/' + d.id, 'data-id': d.id, style: { top: i * height + 'px', height: height + 'px' } },
      h('span', { class: 'ix-book l' }, about.get(d)[0]),
      words(d.nodes[0], 'l'),
      h('span', { class: 'ix-title', 'data-agent': d.agent }, curly(d.title)),
      words(d.nodes[1], 'r'),
      h('span', { class: 'ix-book' }, about.get(d)[1]),
    );
  view._bring = id => {
    const i = rows.findIndex(d => d.id === id);
    if (i < 0) return null;
    body.style.height = rows.length * height + 'px';
    view.scrollTop = i * height;
    draw();
    return body.querySelector(`[data-id="${CSS.escape(id)}"]`);
  };
  function draw() {
    body.style.height = rows.length * height + 'px';
    const from = Math.max(0, Math.floor(view.scrollTop / height) - 6),
      to = Math.min(rows.length, from + Math.ceil(view.clientHeight / height) + 12);
    if (document.activeElement !== document.body) back = null;
    const held = back || (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.id);
    body.replaceChildren(...rows.slice(from, to).map((d, k) => row(d, from + k)));
    const lines = [...body.querySelectorAll('.ix-words')],
      cut = lines.map(e => e.scrollWidth > e.clientWidth + 2);
    lines.forEach((e, i) => e.classList.toggle('cut', cut[i]));
    if (held) {
      const again = body.querySelector(`[data-id="${CSS.escape(held)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }
  const measure = () => {
    // As high as the longest title wants, its own or a book's: no title is cut.
    const stood = inSight(view), p = h('div', { style: { height: 'var(--row-h)' } }),
      most = long => [...all].sort((a, b) => long(b) - long(a)).slice(0, 12);
    const longest = [
      ...new Set([...most(d => d.title.length), ...most(d => about.get(d)[0].length), ...most(d => about.get(d)[1].length)]),
    ].map(d => row(d, 0));
    for (const r of longest) Object.assign(r.style, { height: 'auto', visibility: 'hidden' });
    view.append(p, ...longest);
    // A few stand there whole, as long as all of them have room.
    for (const size of all.length <= FEW && !find.value ? ['few', 'few snug', ''] : ['']) {
      ix.className = `ix ${size}`;
      height = Math.max(p.offsetHeight || 44, ...longest.map(r => r.offsetHeight + (size === 'few' ? 40 : size ? 24 : 8)));
      if (all.length * height <= view.clientHeight) break;
    }
    for (const x of [p, ...longest]) x.remove();
    draw();
    if (stood.top) putBack(view, stood); // the rows may be higher now
  };
  view.addEventListener('scroll', draw, { passive: true });
  view.addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key],
      id = document.activeElement.dataset.id;
    if (!step || !id) return;
    e.preventDefault();
    const i = rows.findIndex(d => d.id === id) + step;
    if (i < 0) {
      find.focus();
      return;
    }
    if (i >= rows.length) return;
    if (i * height < view.scrollTop) view.scrollTop = i * height;
    else if ((i + 1) * height > view.scrollTop + view.clientHeight) view.scrollTop = (i + 1) * height - view.clientHeight;
    draw();
    body.querySelector(`[data-id="${CSS.escape(rows[i].id)}"]`).focus({ preventScroll: true });
  });
  find.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const f = body.querySelector('.ix-row');
      if (f) f.focus();
    } else if (e.key === 'Escape' && find.value) {
      e.stopPropagation();
      find.value = '';
      find.dispatchEvent(new Event('input'));
    }
  });
  const ix = h('div', { class: 'ix' }, h('h1', { class: 'sr-only' }, KINDS[kind]), find, view);
  page.append(ix, foot(kind));
  measure();
  if (was?.caret) {
    find.focus({ preventScroll: true });
    find.setSelectionRange(...was.caret);
  }
  onKey(['Escape'], leaveBy);
  const watch = new ResizeObserver(() => (view.isConnected ? measure() : watch.disconnect()));
  watch.observe(view);
}

// ---------- looking ----------
const wanted = { l: null, r: null };
const DAYS = 'days'; // all your days, as one thing to choose
const isFolder = id => id === DAYS || String(id || '').startsWith('note-folder:');
const clothOf = id => (isFolder(id) ? 'var(--p-you)' : (id && A.get(id) && A.get(id).spineColor) || null);
/** The agent you chose, or the first that can look. */
const looker = () => {
  const chosen = known.settings?.agent || store.get('lastAgent', 'claude');
  return lookers().includes(chosen) ? chosen : lookers()[0];
};
/** Two leaves: what you wrote comes first on the left, your books on the right. Choose one on each side, or leave it open.
    A single book lies on the right alone. */
function choose(page) {
  const books = A.works.filter(w => !w.guide && (w.anchorTexts || []).length),
    written = m => (m.chapters || []).find(c => (c.rawText || (c.text || []).join('')).trim()),
    drafts = A.manuscripts.filter(written),
    days = A.memories.some(m => m.voice !== 'correspondent' && m.kind !== 'letter' && [].concat(m.text || []).join('').trim()),
    yours = [...known.folders, ...(days ? [{ id: DAYS, title: 'Your days' }] : []), ...drafts],
    all = [...yours, ...books],
    one = books.length === 1 && yours.length > 0,
    begins = w => (drafts.includes(w) ? written(w).id : (w.toc || []).find(t => t.chars > 2000)?.textId || w.anchorTexts[0]);
  if (all.length < 2 && known.notes < 2) {
    const say = books.length ? 'Add another book' : all.length ? 'Add a book' : 'Add two books';
    lie(page, 'Discoveries', h('a', { class: 'mbt main big', href: '#library' }, say), books.map(begins));
    page.append(foot(null));
    return;
  }
  // Between two there is nothing to choose: both lie open.
  if (all.length === 2 && !known.folders.length && !days) {
    const [x, y] = all;
    const between = () => {
      [wanted.l, wanted.r] = [x.id, y.id];
      startLook(looker());
    };
    lie(page, 'Discoveries', b('Look between them', between, 'main big'), [x, y].map(begins));
    page.append(foot(null));
    if (known.items.length) onKey(['Escape'], leaveBy);
    return;
  }
  // The same thing never lies there alone on both sides.
  const lists = { l: one ? yours : all, r: [...books, ...(one && yours.length < 2 ? [] : yours)] };
  for (const k in wanted) if (!lists[k].some(w => w.id === wanted[k])) wanted[k] = null; // a book that is gone
  const agent = looker();
  const things = k => lists[k].map(w =>
    yours.includes(w)
      ? { id: w.id, name: w.title }
      : { id: w.id, name: w.short || w.title, by: w.author, cloth: w.spineColor || '#6b5f4e', thick: w.spineMm, long: w.heightMm },
  );
  const canvas = threads();
  /* What you chose is joined to the middle, as the two sides of a discovery are. */
  const tie = () => {
    if (!canvas.isConnected) return;
    const all = canvas.parentElement.getBoundingClientRect(),
      m = start.getBoundingClientRect();
    canvas.setAttribute('width', all.width);
    canvas.setAttribute('height', all.height);
    canvas.replaceChildren();
    const below = m.top > left.getBoundingClientRect().bottom, // in a narrow window
      centre = m.left + m.width / 2;
    for (const p of [left, right]) {
      const r = p.chosen() && p.chosen().getBoundingClientRect(),
        box = p.getBoundingClientRect(),
        y = r && r.top + r.height / 2;
      if (!r || y < box.top || y > box.bottom) continue;
      if (below)
        thread(
          canvas,
          p === left ? Math.min(r.right + 9, centre - 8) : Math.max(r.left - 9, centre + 8), // each on its own side
          y,
          centre,
          m.top - 4,
          p === left ? 'l' : 'r',
          centre,
        );
      else if (p === left) thread(canvas, r.right + 9, y, m.left - 2, m.top + m.height / 2, 'l');
      else thread(canvas, r.left - 9, y, m.right + 2, m.top + m.height / 2, 'r');
    }
  };
  const side = k => {
    const el = pile({
      side: k,
      label: k === 'l' ? 'On the left' : 'On the right',
      any: yours.length && k === 'l' ? 'All you wrote' : yours.length ? 'Anything' : 'Any book',
      things: things(k),
      on: wanted[k],
      choose(id) {
        wanted[k] = id;
        canvas.replaceChildren();
        Promise.allSettled([...el.children].flatMap(x => x.getAnimations()).map(x => x.finished)).then(tie);
      },
    });
    el.addEventListener('scroll', tie);
    return el;
  };
  const left = side('l'),
    right = side('r'),
    start = b('Look between them', () => startLook(agent), 'main big');
  const who =
    lookers().length > 1 &&
    h(
      'button',
      {
        type: 'button',
        class: 'mbt',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        onclick: e =>
          openMenu(
            e.currentTarget,
            lookers().map(a => ({
              label: agentName(a),
              on: a === agent,
              act: () => (known.settings ? setMode({ agent: a }) : (store.set('lastAgent', a), redraw())),
            })),
          ),
      },
      agentName(agent),
      arrow(),
    );
  page.append(
    h(
      'section',
      { class: 'join choosing', 'data-agent': agent },
      left,
      h('div', { class: 'thought' }, h('h1', { class: 'th-title' }, 'Discoveries'), h('div', { class: 'th-acts col' }, start, who)),
      right,
      canvas,
    ),
    foot(null),
  );
  const settle = () => {
    left.settle();
    right.settle();
    tie();
  };
  settle();
  for (const x of [left, right]) recall(x) || x.show();
  keepSettled(canvas.parentElement, settle);
  if (known.items.length) onKey(['Escape'], leaveBy);
}
/** The looking itself is on screen, not another discovery. */
const onLook = () => here() && (state.route.arg === 'look' || !known.items.length);
/** pair: two passages that lie open already, instead of what is chosen in the piles. */
async function startLook(agent, pair = null) {
  const between = pair ? [pair.left.ref, pair.right.ref] : [wanted.l, wanted.r].filter(Boolean);
  if (between.length === 2 && between[0] === between[1]) {
    toast(between[0].startsWith('note-folder:') ? 'Choose two different folders.' : between[0].startsWith('w-') ? 'Choose two different books.' : 'Choose two different things.');
    return;
  }
  if (mustAsk() || lacks) return ask('ask', () => startLook(agent, pair)); // a look you press turns on no others
  await lookWhenAsked();
  looking = { ctrl: new AbortController(), agent, left: pair?.left || null, right: pair?.right || null, say: '' };
  const S = looking,
    end = say => {
      if (looking !== S) return;
      S.say = say;
      S.ended = true;
      if (onLook()) redraw();
      else {
        looking = null;
        toast(say);
        if (here()) redraw();
      }
    };
  askServer('/api/discoveries/look', between.length ? { between, agent } : { agent }, {
    ctrl: S.ctrl,
    otherwise: 'looking',
    onFail: end,
    unfinished: () => end(agentName(agent) + ' stopped before it was done.'),
    onEvent(kind, data) {
      if (looking !== S) return true;
      if (kind === 'looking') {
        S.left = data.left;
        S.right = data.right || (pair && S.right);
        if (onLook()) redraw();
        return false;
      }
      if (kind === 'found') {
        looking = null;
        known.items = [data.discovery, ...known.items.filter(d => d.id !== data.discovery.id)];
        if (onLook()) go('#discovery/' + data.discovery.id);
        else {
          toast(agentName(agent) + ' found something.');
          if (here()) redraw();
        }
        return true;
      }
      if (kind === 'none' && data.asks && known.settings) {
        looking = null;
        known.settings.asks = true;
        ask(known.settings.mode, () => startLook(agent, pair));
        return true;
      }
      if (kind === 'none') {
        const before = known.items.find(d => d.id === data.existingDiscoveryId);
        if (before && onLook()) {
          looking = null;
          go('#discovery/' + before.id);
        } else end(whyNot(data));
        return true;
      }
      return false;
    },
  });
  replace('#discovery/look');
  redraw();
}
const stopLook = () => {
  if (!looking) return;
  looking.ctrl.abort();
  looking = null;
  redraw();
};
const blank = k => h('article', { class: 'leaf ' + k, style: { '--cloth': clothOf(wanted[k]) || 'transparent' } });
/** One line above the foot, before anything of yours is sent: for the first look, and again for another agent or for more.
    It comes when you ask for a look. By itself it stands only under what was found without an agent, until you say No once. */
const NO = 'discoveries.no';
const stands = () => !lacks && mustAsk() && !looking && !store.get(NO, false) && state.route.arg !== 'look' && !known.items.length && known.near?.some(p => p.key === nearAt && !p.closed);
function question(page) {
  const s = known.settings,
    pressed = asking;
  if (!pressed && !(page.querySelector('.join') && stands())) return;
  const Q = pressed || { mode: 'ask', then: () => startLook(s.agent) };
  const answer = async say => {
    if (asking !== pressed || Q.answered) return;
    Q.answered = true;
    store.set(NO, !say);
    if (say) {
      await setMode({ mode: Q.mode, yes: yes(s) });
      if (mustAsk() && asking === pressed && here()) return ask(Q.mode, Q.then);
    }
    if (!say && s.mode !== 'off') await setMode({ mode: 'off' });
    if (asking !== pressed) return; // you have gone on meanwhile: what you answered is kept, and nothing pulls you back
    if (!here()) return void (asking = null);
    unask();
    if (say) Q.then?.();
  };
  const line = lacks ? h('div', { class: 'fd-ask', role: 'group', 'aria-labelledby': 'may-look' }, h('p', { id: 'may-look', tabindex: -1 }, lacks + ' ', getOne(lookers()))) : h(
    'div',
    { class: 'fd-ask', 'data-agent': s.agent, role: 'group', 'aria-labelledby': 'may-look' },
    h('p', { id: 'may-look', tabindex: -1 }, inShort(s)),
    unread(b('Yes', () => answer(true), 'main')),
    b('No', () => answer(false)),
  );
  page.querySelector('.fd-foot').before(line);
  if (!pressed) return;
  line.firstChild.focus({ preventScroll: true }); // the next Tab is Yes; Enter alone answers nothing
  onKey(['Escape'], unask);
}
/** While an agent looks, the pages it is reading lie open. */
function look(page) {
  const S = looking;
  const l = S.left ? leaf(S.left, 'l') : blank('l'),
    r = S.right ? leaf(S.right, 'r') : blank('r');
  page.append(
    h(
      'section',
      { class: 'join looking', 'data-agent': S.agent },
      l,
      h(
        'div',
        { class: 'thought' },
        h(
          'p',
          { class: 'th-working' + (S.ended ? ' ended' : ''), role: 'status' },
          S.ended ? S.say : [h('span', { class: 'mk-name', 'data-agent': S.agent }, agentName(S.agent)), ' is reading'],
        ),
        h(
          'div',
          { class: 'th-acts' },
          S.ended
            ? b(
                'Look elsewhere',
                () => {
                  looking = null;
                  redraw();
                },
                'main',
              )
            : b('Stop', stopLook),
        ),
      ),
      r,
    ),
    foot(null),
  );
  for (const x of [l, r]) if (x.view) settleLeaf(x);
  if (S.left) fetchPages(l, [S.left, S.right].filter(Boolean));
  onKey(['Escape'], () => (S.ended && known.items.length ? go('#discovery') : stopLook()));
}
