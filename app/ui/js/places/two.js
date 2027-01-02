/* Two agents on one question, or three.
     #two/<id>?claim=<turn>/<claim>&place=<n>
  Of two, one always stands on the left, the other on the right, and the book lies open between them. A point is a claim on
  its author's side and the other's word on it facing it. Where they disagree comes first. In the page a point is written
  in the order it is heard: the claim, who made it, its passage, what the other says.
  Of three, a side is not somebody's: at the left stands a claim with whoever agrees, at the right whoever does not, each by
  name. Where one of the others agrees and the other does not comes before all else. */
import { offerSkills, questionWords } from '../project-rules.js';
import { A, agentName } from '../archive.js';
import { on } from '../bus.js';
import { commandOf, heldKey, keyName } from '../commands.js';
import { h } from '../dom.js';
import { inSight, putBack } from '../in-sight.js';
import { takenAgain } from '../errands.js';
import { onKey } from '../keys.js';
import { endOf, keepSettled, midLeaf, readFor, settleLeaf, thread, threads, wholeOf } from '../mind/join.js';
import { closed, spine } from '../mind/pile.js';
import { wordsOn } from '../mind/words-on.js';
import { newest } from '../newest.js';
import { nothing, toast, whyNow } from '../pieces.js';
import { hrefFor, replace } from '../router.js';

const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const name = agent => h('span', { class: 'mk-name', 'data-agent': agent }, agentName(agent));
/** Whether it can be kept: a note stands in the margin of a book. */
const stays = x => x.evidence.some(e => e.textId);
const sorry = e => toast((e && e.message) || 'That could not be done. Try again.');
const shutName = ref => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
const sorryOrOpen = (e, retry, alive = () => true) => {
  const shut = e?.data?.private;
  if (!shut) return sorry(e);
  let opening = false;
  toast(`${shutName(shut)} is private.`, 12000, {
    label: 'Agents may read it',
    run: async () => {
      if (opening) return;
      opening = true;
      try {
        await (await import('./agents-see.js')).letRead(shut, shutName(shut));
        if (alive()) retry();
      } catch (err) {
        sorry(err);
      } finally {
        opening = false;
      }
    },
  });
};
const calls = n => h('span', { class: 'du-calls' }, n === 1 ? '1 call' : n + ' calls');
const STANCE = { disagree: 'Disagrees', 'cannot-say': 'Cannot say', agree: 'Agrees' };
const DONE = { taken: 'Taken.', left: 'Left.', open: 'Undone.' };
/** How far they are apart on a claim, the furthest first: its place in the order of the points. others: how many had a word to say. */
function apartOn(claim, others) {
  const all = wordsOn(claim).map(w => w.stance), no = all.filter(s => s === 'disagree').length;
  if (no) return all.includes('agree') ? 0 : no > 1 ? 1 : 2;
  return all.includes('cannot-say') ? 3 : all.length < others ? 4 : 5;
}
/** Whether an agent has read what another one answered. */
const hasRead = (turn, by) => (turn?.read?.of ? turn.read.of.includes(by) : turn?.read?.status === 'done');

const drafts = new Map(); // conversation -> { words, open }: a reply you have not sent
let leave = [];
export function mount(main, r) {
  const page = h('div', { class: 'page mind duo even' });
  main.append(page);
  leave = [];
  one(page, r.arg, r.query.get('claim'), r.query.get('note'), Number(r.query.get('place')) || 1);
  return { destroy: () => leave.forEach(f => f()) };
}

/** What was said to one question of yours, point by point: where they part first, then what one of them could not say. */
function roundOf(c, askedId) {
  const mine = c.turns.filter(t => t.by === 'you'),
    asked = mine.find(t => t.id === askedId) || mine.at(-1),
    k = mine.indexOf(asked),
    at = c.turns.indexOf(asked),
    end = mine[k + 1] ? c.turns.indexOf(mine[k + 1]) : c.turns.length,
    answers = c.two.map(a => c.turns.slice(at + 1, end).find(t => t.by === a));
  const all = answers.filter(Boolean).flatMap(t => (t.claims || []).map(claim => ({ id: t.id + '/' + claim.id, turn: t.id, by: t.by, claim, words: wordsOn(claim), apart: apartOn(claim, c.two.length - 1) })));
  return { asked, before: mine[k - 1], after: mine[k + 1], last: k === mine.length - 1, answers, points: all.sort((p, q) => p.apart - q.apart) };
}
/** The question a turn belongs to. */
const askedIn = (c, turnId) => c.turns.slice(0, c.turns.findIndex(t => t.id === turnId) + 1).findLast(t => t.by === 'you')?.id;

/** The passages of a point, each with whose it is. Words both rest on are one passage. */
function passagesOf(p) {
  const out = p.claim.evidence.map(node => ({ node, of: [p.by] }));
  for (const { by, evidence } of p.words) for (const node of evidence) {
    const same = out.find(x => x.node.ref === node.ref && x.node.start < node.end && node.start < x.node.end);
    if (!same) out.push({ node, of: [by] });
    else if (!same.of.includes(by)) same.of.push(by);
  }
  // The words that most of them read come first: there they look at the same page.
  return out.sort((x, y) => y.of.length - x.of.length);
}

/** Where the claim stands that a note in a margin was taken from. */
const claimOf = (c, note) => c.turns.flatMap(t => (t.claims || []).filter(x => [x, ...wordsOn(x)].some(y => y.proposalId === note)).map(x => t.id + '/' + x.id))[0] || null;

function one(page, id, chosenId, note, place = 1) {
  let c = null,
    round = null,
    askedId = null, // the question that is shown; the last one while this is null
    chosen = null,
    follows = !chosenId && !note, // while they answer, the first point is shown until you choose
    passage = 0,
    whole = false,
    wholeQuestion = false, // a long one is held to three lines, so that the answers have room
    book = null;
  const ask = newest('conversation');
  const canvas = threads(),
    rows = h('div', { class: 'du-rows', onscroll: () => tie() }),
    middle = h('div', { class: 'du-book' }),
    head = h('header', { class: 'du-head' }),
    foot = h('footer', { class: 'fd-foot' }),
    spoken = h('p', { class: 'eo-spoken', 'aria-live': 'polite' }),
    nth = h('span'),
    turner = h('div', { class: 'fd-step eo-turn' }, b('←', () => turn(-1), '', { 'aria-label': 'Previous passage' }), nth, b('→', () => turn(1), '', { 'aria-label': 'Next passage' })),
    spread = h('section', { class: 'duo-spread' }, head, rows, middle, canvas, spoken);

  const fetchIt = () =>
    ask('GET', '/api/two/' + encodeURIComponent(id)).then(
      r => page.isConnected && take(r),
      err => {
        if (!page.isConnected || c) return;
        const gone = err.status === 404;
        page.replaceChildren(gone ? nothing('That conversation is not here') : h('div', { class: 'mind-empty', 'data-empty': 'true' }, h('p', { role: 'heading', 'aria-level': '1' }, err.message || 'That could not be read.'), b('Try again', fetchIt, 'main big')));
      },
    );
  function take(next) {
    const was = c && round?.answers.map(t => t?.status);
    c = next;
    if (!round && !chosenId && note) follows = !(chosenId = claimOf(c, note));
    if (!round && chosenId) askedId = askedIn(c, chosenId.split('/')[0]) || null;
    round = roundOf(c, askedId);
    if (rows.querySelector('.du-point.on .ec-acts')?.contains(document.activeElement)) follows = false; // whoever stands on Take has chosen
    const had = chosen && round.points.find(p => p.id === chosen.id);
    chosen = (!follows && had) || (!follows && round.points.find(p => p.id === chosenId)) || round.points[0] || null;
    if (chosen !== had) passage = 0;
    if (!was && chosen?.id === chosenId) passage = Math.max(0, Math.min(place, passagesOf(chosen).length) - 1);
    if (!was) isWriting = !c.running && !!drafts.get(id)?.open;
    if (was) {
      const news = round.answers.filter((t, i) => t && was[i] === 'streaming' && t.status !== 'streaming');
      if (news.length) spoken.textContent = news.map(t => (t.status === 'done' ? `${agentName(t.by)} answered.` : `${agentName(t.by)}: ${whyNot(t)}`)).join(' ');
    }
    if (!spread.isConnected) {
      page.replaceChildren(spread, foot);
      draw();
      keepSettled(spread, settle);
      if (chosenId) rows.querySelector('.du-point.on')?.scrollIntoView({ block: 'center' });
    } else draw();
  }
  function choose(p, { scroll = true } = {}) {
    if (!p) return;
    follows = false;
    chosen = p;
    passage = 0;
    whole = false;
    replace(`#two/${id}?claim=${p.id}`);
    draw();
    const el = rows.querySelector('.du-point.on');
    el?.querySelector('.du-say')?.focus({ preventScroll: true });
    if (scroll) el?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const step = k => round?.points.length && choose(round.points[Math.max(0, Math.min(round.points.length - 1, round.points.indexOf(chosen) + k))]);
  const turn = k => {
    const all = chosen ? passagesOf(chosen) : [];
    if (all.length < 2 || whole) return;
    follows = false;
    passage = (passage + k + all.length) % all.length;
    replace(`#two/${id}?claim=${chosen.id}${passage ? '&place=' + (passage + 1) : ''}`); // whoever goes to the words comes back to where they were
    draw();
    spoken.textContent = `Passage ${passage + 1} of ${all.length}, ${all[passage].node.title}`;
  };
  function show(asked) {
    askedId = asked;
    chosen = null;
    follows = true;
    wholeQuestion = false;
    passage = 0;
    round = roundOf(c, askedId);
    chosen = round.points[0] || null;
    replace(chosen ? `#two/${id}?claim=${chosen.id}` : '#two/' + id);
    rows.scrollTop = 0;
    draw();
    head.querySelector('h1').focus({ preventScroll: true });
  }

  const decide = (p, said, state) => (follows = false, ask('PUT', `/api/two/${id}/claims/${p.turn}/${p.claim.id}`, { state, ...(said ? { said } : {}) }).then(r => (take(r), (spoken.textContent = ''), setTimeout(() => (spoken.textContent = DONE[state]), 20), takenAgain()), sorry));
  const decideOn = state => chosen && stays(chosen.claim) && !whole && chosen.claim.state !== state && decide(chosen, false, state);
  onKey(['['], () => step(-1));
  onKey([']'], () => step(1));
  onKey(['ArrowLeft'], () => turn(-1));
  onKey(['ArrowRight'], () => turn(1));
  onKey(['k', 'K'], () => decideOn('taken'));
  onKey(['x', 'X'], () => decideOn('left'));

  // What you took meanwhile may have come first, without your reply in it: it is asked for once more, and only then shown.
  const goOn = body => ask('POST', `/api/two/${id}/go-on`, body).then(r => ask('GET', '/api/two/' + encodeURIComponent(id)).catch(() => r)).then(r => {
    if (!page.isConnected) return; // you have gone elsewhere: the address is that page's
    askedId = null; chosen = null; follows = true; wholeQuestion = false;
    replace('#two/' + id);
    take(r);
  });
  const again = () => goOn({}).catch(e => sorryOrOpen(e, again, () => page.isConnected));

  // ---------- who they are, and what is missing ----------
  /** Why there is no answer, and what helps: when it is back, or how to sign in. To ask again there is a button. */
  const whyNot = t => (t.status === 'failed' && whyNow(String(t.error || ''), t.at).split(/(?<=[.!?])\s/).filter(x => !/^Try again/.test(x)).join(' ')) || (t.status === 'stopped' ? 'Stopped.' : 'No answer came.');
  function standing(agent, i) {
    const mine = round.answers[i],
      unread = round.answers.some(t => t && t !== mine && t.status === 'done' && !hasRead(mine, t.by));
    if (!mine) return null;
    if (c.running && round.last && (mine.status === 'streaming' || mine.read?.status === 'streaming')) {
      const aria = mine.status === 'streaming' ? 'Thinking' : c.two.length > 2 ? 'Reading the others' : 'Reading the other answer';
      const words = mine.status === 'streaming' ? 'answering' : aria.toLowerCase();
      return h('span', { class: 'ans-pulse du-wait', role: 'status', 'aria-label': aria }, words);
    }
    const left = c.two.length > 2 ? 'Has not read the others.' : 'Has not read the other answer.';
    const why = mine.status !== 'done' ? whyNot(mine) : unread && !c.running ? left + (mine.read?.status === 'failed' && mine.read.error ? ' ' + whyNot(mine.read) : '') : null;
    return why && h('span', { class: 'du-none' + (mine.status !== 'done' ? ' empty' : '') }, h('span', null, why), round.last && !c.running ? [b('Ask again', again), calls(c.callsLeft)] : null);
  }

  // ---------- a point ----------
  const acts = (p, x, said) =>
    h(
      'div',
      { class: 'ec-acts' },
      x.state === 'taken' || x.state === 'left'
        ? [h('span', { class: 'th-verdict' }, x.state === 'taken' ? 'Taken' : 'Left'), b('Undo', () => decide(p, said, 'open'))]
        : [b('Take', () => decide(p, said, 'taken'), 'main'), b('Leave', () => decide(p, said, 'left'))],
    );
  const word = (p, by, text, bare, stance) =>
    h('button', { type: 'button', class: 'du-say ' + (p === chosen ? 'mk-agent' + (bare ? ' mk-inferred' : '') : 'voice'), 'data-agent': by, 'aria-pressed': String(p === chosen), 'aria-description': agentName(by) + (stance ? ', ' + STANCE[stance] : ''), onclick: () => choose(p, { scroll: false }) }, h('span', null, text));
  /** For the ear: the words it rests on. The eye has the book for that. */
  const heard = x => x.evidence.map(e => h('p', { class: 'sr-only' }, `“${e.quote}” ${e.title}`));
  const claims = p => [word(p, p.by, p.claim.text, !p.claim.evidence.length), h('p', { class: 'du-by' }, name(p.by)), heard(p.claim), p === chosen && stays(p.claim) ? acts(p, p.claim, false) : null];
  /** What another one says of it. named: whether its name is seen beside it, for of two the side says whose it is. */
  const says = (p, by, named) => {
    const x = p.words.find(w => w.by === by), who = h('span', { class: named ? null : 'du-by' }, name(by), ' ');
    if (!x) return hasRead(round.answers[c.two.indexOf(by)], p.by) ? h('p', { class: 'du-stance' }, who, 'Says nothing') : null;
    return [h('p', { class: 'du-stance', 'data-is': x.stance }, who, h('span', null, STANCE[x.stance])), word(p, by, x.why, !x.evidence.length, x.stance), heard(x), p === chosen && stays(x) ? acts(p, x, named ? by : true) : null];
  };
  const point = p => {
    const others = c.two.filter(x => x !== p.by), stance = p.words[0]?.stance || 'none';
    const it = (...sides) => h('article', { class: 'du-point' + (p === chosen ? ' on' : ''), 'data-id': p.id, 'data-stance': stance }, sides);
    if (others.length < 2) {
      const side = a => 'lr'[c.two.indexOf(a)];
      return it(h('div', { class: 'du-side ' + side(p.by), 'data-of': p.by }, claims(p)), h('div', { class: 'du-side said ' + side(others[0]), 'data-of': others[0] }, says(p, others[0])));
    }
    // Where all agree the claim has its side to itself, and the two who agree face it.
    const with_ = p.apart === 5 ? [] : others.filter(x => p.words.find(w => w.by === x)?.stance === 'agree'),
      voice = by => h('div', { class: 'du-voice', 'data-of': by }, says(p, by, true));
    return it(
      h('div', { class: 'du-side l' }, h('div', { class: 'du-voice', 'data-of': p.by }, h('p', { class: 'du-stance', 'aria-hidden': 'true' }, name(p.by)), claims(p)), with_.map(voice)),
      h('div', { class: 'du-side said r' }, others.filter(x => !with_.includes(x)).map(voice)),
    );
  };

  // ---------- your reply ----------
  const line = h('textarea', { class: 'dl-line mk-you', rows: 1, maxlength: 2000, oninput: () => { drafts.set(id, { words: line.value, open: true }); grow(); } });
  const grow = () => { line.style.height = 'auto'; line.style.height = line.scrollHeight + 'px'; };
  line.value = drafts.get(id)?.words || '';
  const toAll = () => (c.two.length > 2 ? 'Reply to all three' : 'Reply to both');
  const cost = h('span'),
    form = h('form', { class: 'du-reply', onsubmit: e => { e.preventDefault(); reply(); } }, line, cost, h('button', { type: 'submit', class: 'mbt main' }, 'Send'), b('Cancel', () => writing(false)));
  const skills = offerSkills(line, () => c.anchor?.ref || c.anchor?.textId || c.anchor?.refs?.[0], null, null);
  let isWriting = false,
    sending = false;
  form.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.target === line && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); reply(); }
    if (e.key === 'Escape') { e.preventDefault(); writing(false); }
    if (!heldKey(e) || !commandOf(keyName(e))) e.stopPropagation(); // the keys of the page are not for somebody writing; Ctrl K and those held with Alt are
  });
  function writing(yes) {
    isWriting = yes;
    if (line.value) drafts.set(id, { words: line.value, open: yes });
    drawFoot();
    if (yes) line.focus();
    else foot.querySelector('.eo-away')?.focus();
  }
  function reply() {
    const prompt = line.value.trim();
    if (!prompt) return line.focus();
    if (sending) return;
    sending = true;
    goOn({ prompt }).then(() => { line.value = ''; drafts.delete(id); if (!page.isConnected) return; line.style.height = 'auto'; isWriting = false; whole = false; drawFoot(); head.querySelector('h1').focus({ preventScroll: true }); }, e => sorryOrOpen(e, reply, () => page.isConnected)).finally(() => { sending = false; });
  }

  // ---------- the page ----------
  let drawn = '',
    headed = [];
  function draw() {
    const top = inSight(rows),
      read = head.querySelector('.du-q')?.scrollTop || 0,
      held = spread.contains(document.activeElement) && { of: document.activeElement.closest('[data-of]')?.dataset.of, id: document.activeElement.closest('.du-point')?.dataset.id, text: document.activeElement.textContent, say: document.activeElement.classList.contains('du-say') };
    const a = c.anchor || {},
      three = c.two.length > 2,
      agreed = round.points.length > 1 && round.points.every(p => p.apart === 5), // then it is said once, not beside every point
      stand = c.two.map(standing),
      earlier = t => t && h('button', { type: 'button', class: 'du-earlier mk-you', onclick: () => show(t.id) }, t.text);
    const asks = [
      h('div', { class: 'du-ask' }, earlier(round.before),
        h('h1', { class: 'du-q mk-you' + (round.asked.text.length > 90 ? ' long' : '') + (wholeQuestion ? ' all' : ''), tabindex: wholeQuestion ? 0 : -1 }, questionWords(round.asked.text, round.asked.skills)),
        b('Whole question', () => { wholeQuestion = !wholeQuestion; draw(); }, 'du-more', { 'aria-pressed': String(wholeQuestion), hidden: true }),
        a.quote ? h('a', { class: 'du-about ' + (/^(?:ms-|note:)/.test(a.ref || '') ? 'mk-you' : 'mk-book'), href: (a.ref && hrefFor(a.ref)) || '#library' }, `“${a.quote}”`) : null,
        earlier(round.after)),
      // Of three each has its name at its words. They stand up here for as long as one of them thinks, or did not come through.
      ...(three ? [h('div', { class: 'du-whos', hidden: whole || !stand.some(Boolean) }, c.two.map((x, i) => h('div', { class: 'du-who' }, name(x), stand[i])))] : c.two.map((x, i) => h('div', { class: 'du-who ' + 'lr'[i] }, name(x), stand[i]))),
      h('p', { class: 'du-all', hidden: !agreed }, three ? 'All three agree' : 'Both agree'),
    ];
    // While they answer this is drawn many times. The question is not put there anew, or it would be read out each time.
    asks.forEach((part, i) => {
      const is = round.asked.id + part.outerHTML;
      if (is === headed[i]) return;
      headed[i] = is;
      if (head.children[i]) head.children[i].replaceWith(part);
      else head.append(part);
    });
    if (wholeQuestion) head.querySelector('.du-q').scrollTop = read;
    fold();
    spread.classList.toggle('three', three);
    spread.classList.toggle('whole', whole);
    spread.classList.toggle('agreed', agreed);
    middle.hidden = whole;
    rows.replaceChildren(
      ...(whole
        ? round.answers.map((t, i) => h('article', { class: 'du-whole ' + 'lr'[i], 'data-agent': c.two[i], 'aria-label': agentName(c.two[i]) }, three ? h('div', { class: 'du-who' }, name(c.two[i]), standing(c.two[i], i)) : null, (t?.claims || []).map(x => h('p', { class: 'voice', 'data-agent': t.by }, x.text))))
        : round.points.map(point)),
    );
    putBack(rows, top);
    if (held && !spread.contains(document.activeElement)) {
      const p = held.id && [...rows.querySelectorAll('.du-point')].find(x => x.dataset.id === held.id)?.querySelector(`[data-of="${held.of}"]`);
      const same = p && (held.say ? p.querySelector('.du-say') : [...p.querySelectorAll('button')].find(x => x.textContent === held.text) || p.querySelector('.ec-acts button'));
      // What it stood on is gone: it stays with that point, else it goes to the question, never to the same button of another.
      (same || p?.querySelector('.du-say') || (!held.id && [...head.querySelectorAll('button')].find(x => !x.hidden && x.textContent === held.text)) || head.querySelector('h1')).focus({ preventScroll: true });
    }
    const all = chosen ? passagesOf(chosen) : [],
      at = all[passage],
      key = at ? [at.node.ref, at.node.start, passage, all.length].join('/') : 'none/' + round.asked.id;
    if (key !== drawn || !book) {
      drawn = key;
      showLeaf(at, all.length);
    }
    drawFoot();
    settle();
  }
  function drawFoot() {
    if (isWriting) {
      if (foot.firstChild === form) return;
      line.placeholder = toAll();
      line.setAttribute('aria-label', toAll());
      cost.replaceChildren(calls(2 * c.two.length));
      foot.replaceChildren(form, skills);
      return grow();
    }
    const { points } = round,
      held = foot.contains(document.activeElement) && (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent);
    foot.replaceChildren(
      points.length ? b('Whole answers', () => { whole = !whole; rows.scrollTop = 0; draw(); }, '', { 'aria-pressed': String(whole) }) : h('span'),
      points.length > 1 && !whole
        ? h('div', { class: 'fd-step' }, b('←', () => step(-1), '', { 'aria-label': 'Previous point' }), h('span', null, `${points.indexOf(chosen) + 1} of ${points.length}`), b('→', () => step(1), '', { 'aria-label': 'Next point' }))
        : h('span'),
      c.running ? b('Stop', () => ask('POST', `/api/two/${id}/stop`, {}).then(r => take(r), sorry), 'eo-away') : b(toAll(), () => writing(true), 'eo-away'),
    );
    if (held) ([...foot.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || x.textContent) === held) || foot.querySelector('.eo-away')).focus({ preventScroll: true });
  }
  function showLeaf(at, n) {
    const lay = () => {
      if (at) return midLeaf(at.node);
      // Neither rests on a passage here. Your draft stays open at the words you asked about, and nothing is lifted out of it.
      const { ref = '', quote = '' } = c.anchor || {};
      if (ref.startsWith('ms-') && quote) {
        const yours = midLeaf({ ref, quote: quote.split('\n')[0] });
        yours.classList.add('rest');
        return yours;
      }
      // The books both had before them lie closed.
      const its = [...new Set((round.asked.passages || []).map(p => wholeOf(p.ref)).filter(Boolean))], isDraft = x => x.startsWith('ms-');
      return closed({ side: 'l', label: c.two.length > 2 ? 'What they had before them' : 'What both had before them', things: its.map(w => (isDraft(w.id) ? { id: w.id, name: w.title } : spine(w))), href: x => (isDraft(x) ? hrefFor(ref.startsWith(x + '/') ? ref : x) : '#reader/' + x) });
    };
    book = lay();
    nth.textContent = `${passage + 1} of ${n}`;
    middle.classList.toggle('many', n > 1);
    const held = turner.contains(document.activeElement) && document.activeElement;
    middle.replaceChildren(book, ...(n > 1 ? [turner] : []));
    if (held) held.focus({ preventScroll: true });
    if (at)
      readFor([at.node]).then(
        came => {
          if (!came || !page.isConnected || !book.isConnected || drawn !== [at.node.ref, at.node.start, passage, n].join('/')) return;
          const read = lay();
          book.replaceWith(read);
          book = read;
          settle();
        },
        () => {},
      );
  }
  /** Whether there is more of the question than is shown. */
  function fold() {
    const q = head.querySelector('.du-q');
    head.querySelector('.du-more').hidden = !wholeQuestion && q.scrollHeight - q.clientHeight < parseFloat(getComputedStyle(q).fontSize) / 2; // in some faces a letter reaches a little past its line
  }
  function settle() {
    if (!spread.isConnected || !book) return;
    fold();
    if (book.view) settleLeaf(book);
    else book.settle?.();
    tie();
  }
  /** From each agent that rests on these words a thread runs to them, from its own side. */
  function tie() {
    canvas.replaceChildren();
    canvas.setAttribute('height', 0); // its old height would hold the page open
    const at = !whole && chosen && passagesOf(chosen)[passage];
    if (!at || !book?.words) return;
    const box = spread.getBoundingClientRect(),
      seen = rows.getBoundingClientRect(),
      page_ = book.getBoundingClientRect(),
      foot_ = book.view.getBoundingClientRect().bottom,
      lines = [...book.words.getClientRects()].filter(x => x.bottom < foot_ + 2);
    if (!lines.length) return;
    canvas.setAttribute('width', box.width);
    canvas.setAttribute('height', spread.scrollHeight);
    const above = seen.top >= page_.bottom - 2; // a narrow window: the book lies above them
    for (const agent of at.of) {
      const say = rows.querySelector(`.du-point.on [data-of="${agent}"] .du-say`), s = say?.getBoundingClientRect();
      if (!s || s.bottom < seen.top + 12 || s.top > seen.bottom - 12) continue;
      const left = say.closest('.du-side').classList.contains('l'),
        l = left ? lines[0] : lines.reduce((x, y) => (y.right > x.right ? y : x)),
        y = l.top + l.height / 2,
        side = left ? 'l' : 'r',
        from = left ? l.left - 9 : l.right + 9;
      if (above) {
        const edge = left ? page_.left + 6 : page_.right - 6;
        thread(canvas, from, y, edge, Math.max(s.top, seen.top), side, edge);
      } else if (left) thread(canvas, from, y, ...endOf(say, y, seen.top, seen.bottom), side);
      else thread(canvas, from, y, s.left, Math.max(Math.max(s.top, seen.top) + 12, Math.min(y, Math.min(s.bottom, seen.bottom) - 12)), side, null, Math.max(from, page_.right - 24));
      canvas.lastChild.dataset.agent = agent;
    }
  }
  leave.push(on('two:changed', x => (!x || x === id) && fetchIt()));
  fetchIt();
}
