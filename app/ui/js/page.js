/* Beside a page of words: what agents said about them, and what a theme draws around the page. The pages themselves are
   ui/reader and ui/studio. Position is identity: no agent word on the right, no word of yours on the left. */
import { A, agentName, date } from './archive.js';
import { h, lead, md } from './dom.js';
import { state } from './state.js';
import { slot } from './themes.js';

/** Lays the margins out again: what stands in them has grown or shrunk. */
export const layoutMargins = P => P.lay?.();

/** Asks the theme to draw around the page. */
export function drawFurniture(P) {
  P.furniture.innerHTML = '';
  slot('furniture', P.furniture, { surface: state.route.surface, page: P, items: P.items, progress: P.progress, title: P.title, light: state.light });
}

/** An agent's words in the left margin: { kind, title, text, fullText, foot, inferred }. */
export function agentGloss(agent, opts) {
  const gx = h('div', { class: 'gx', html: md(opts.text) });
  let toggle = null;
  if (opts.fullText && opts.fullText !== opts.text) {
    let open = false;
    toggle = h('button', {
      type: 'button',
      class: 'gloss-toggle',
      'aria-expanded': 'false',
      onclick: () => {
        open = !open;
        gx.innerHTML = md(open ? opts.fullText : opts.text);
        toggle.textContent = open ? 'Show less' : 'Read the rest';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (state.page) layoutMargins(state.page);
      },
    }, 'Read the rest');
  }
  const el = h('div', { class: 'gloss mk-agent' + (opts.inferred !== false ? ' mk-inferred' : ''), 'data-agent': agent },
    h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(agent)), ' · ' + (opts.kind || 'reading')), // its confidence is shown with a meter in its memory, not as a bare number here
    opts.title ? h('div', { class: 'gt' }, opts.title) : null,
    gx,
    toggle,
    opts.foot ? h('div', { class: 'gf label' }, opts.foot) : null);
  return el;
}

/** The answers agents gave about any of these texts or blocks, as { agent, id, target, el } for the left margin.
    find(anchor) returns the block one belongs to, or null. */
export function answersFor(find) {
  return A.summons.map(s => ({ s, target: s.anchor && find(s.anchor) })).filter(x => x.target).map(({ s, target }) => {
    const reply = (Array.isArray(s.response) ? s.response.join('\n\n') : s.response || s.reply || '').trim();
    const short = (s.residue && s.residue.gloss) || lead(reply, 36).lead;
    const asked = String(s.prompt || '').replace(/^@\w+\s*/, '').trim();
    return { agent: s.agent, id: s.id, target, el: agentGloss(s.agent, {
      kind: s.date ? date(s.date) : 'answer', text: short, fullText: reply && reply !== short.trim() ? reply : null,
      foot: asked ? h('i', null, asked) : null,
    }) };
  });
}
