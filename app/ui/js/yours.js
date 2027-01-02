/* Which agents are yours: chosen on the first evening or in Settings, Agents. Everywhere else only the taken
   ones exist. Taking one away leaves its old answers signed as they were. */
import { AGENTS, agentName, api } from './archive.js';
import { emit } from './bus.js';
import { addressee, withoutHandle } from './card.js';
import { h } from './dom.js';
import { store } from './store.js';

const TTL = 15_000;
const LAST_KEY = 'agents.last';
let cache = null; // { at, list }
let inflight = null;

const todayStamp = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function rememberAgents(list) {
  store.set(LAST_KEY, {
    day: todayStamp(),
    list: AGENTS.map((id) => {
      const a = list.find((x) => x.id === id);
      if (!a) return { id, installed: false, signedIn: false, version: null, keepsCopy: false, warning: null, models: [], today: null };
      return {
        id,
        installed: a.installed === true,
        signedIn: a.signedIn === false ? false : a.signedIn === true ? true : null,
        version: a.version || null,
        keepsCopy: Boolean(a.keepsCopy),
        warning: a.warning || null,
        models: Array.isArray(a.models) ? a.models.map((m) => (typeof m === 'string' ? m : { id: m.id, label: m.label })) : [],
        today: a.today?.label ? { label: a.today.label } : null,
      };
    }),
  });
}

/** Drop the cached probe so the next lookup asks the server anew. */
export function invalidateAgents() { cache = null; }

/** What is on this computer, in canonical order. Fails when the server cannot be reached. */
export function fetchAgents({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < TTL) return Promise.resolve(cache.list);
  if (!force && inflight) return inflight;
  const req = api('GET', '/api/agents', null, force ? { headers: { 'X-Alexandria-Refresh': '1' } } : {}).then((data) => {
    const raw = Array.isArray(data) ? data : data?.agents || [];
    const list = AGENTS.map((id) => {
      const a = raw.find((x) => x.id === id);
      return a ? { signedIn: null, ...a, id, installed: a.installed === true } : { id, installed: false, signedIn: false, version: null };
    });
    cache = { at: Date.now(), list };
    rememberAgents(list);
    const atHash = location.hash || '';
    if (!hasChosenAgents() && !/^#pharos\b/.test(atHash) && (list.some((a) => a.installed) || /^#settings\b/.test(atHash))) {
      commitDefaultTaken(list);
    }
    return list;
  }).finally(() => { if (inflight === req) inflight = null; });
  if (!force) inflight = req;
  return req;
}

/** Cached probe list, or null when stale/unknown. */
export const knownAgentList = () => (cache && Date.now() - cache.at < TTL ? cache.list : null);

/** Last probed agent list (with real installed/signedIn status), or null if never probed. */
export function lastProbedAgents() {
  if (cache?.list) return cache.list;
  const saved = store.get(LAST_KEY, null);
  const raw = Array.isArray(saved) ? saved : Array.isArray(saved?.list) ? saved.list : null;
  return raw ? lastKnownAgents() : null;
}

/** Cached or last probed agent list, or null if none has been probed yet. */
export const agentListNow = () => knownAgentList() || lastProbedAgents();

/** Return a known or last-probed agent list, or wait for a live probe when none exists yet. */
export async function ensureAgentList() {
  const have = agentListNow();
  if (have) return have;
  try { return await fetchAgents(); } catch { return null; }
}

/** Last known agent list (from memory or previous visit), or null if never probed and nothing chosen. */
export function lastKnownAgents() {
  if (cache?.list) return cache.list;
  const saved = store.get(LAST_KEY, null);
  const raw = Array.isArray(saved) ? saved : Array.isArray(saved?.list) ? saved.list : null;
  if (raw) {
    const sameDay = saved?.day === todayStamp();
    return AGENTS.map((id) => {
      const a = raw.find((x) => x?.id === id);
      if (!a) return { id, installed: false, signedIn: false, version: null, models: [] };
      return {
        id,
        installed: a.installed === true,
        signedIn: a.signedIn === false ? false : a.signedIn === true ? true : null,
        version: a.version || null,
        keepsCopy: Boolean(a.keepsCopy),
        warning: a.warning || null,
        models: Array.isArray(a.models) ? a.models : [],
        ...(sameDay && a.today?.label ? { today: a.today } : {}),
      };
    });
  }
  const chosen = store.get('agents.yours', null);
  if (Array.isArray(chosen) && chosen.length) {
    return AGENTS.map((id) => ({ id, installed: chosen.includes(id) ? true : null, signedIn: null, version: null, models: [] }));
  }
  return null;
}

/** The ones found and signed in on this computer (taken by default before you have chosen). */
export const defaultTaken = (list) => AGENTS.filter((id) => {
  const a = list?.find((x) => x.id === id);
  return Boolean(a && a.installed && a.signedIn !== false);
});

/** Whether the person has explicitly chosen which agents to use. */
export const hasChosenAgents = () => Array.isArray(store.get('agents.yours', null));

/** The agents the person has taken, in canonical order (falling back to found + signed-in before first choice). */
export function takenIds(list) {
  const saved = store.get('agents.yours', null);
  if (!Array.isArray(saved)) return defaultTaken(list);
  return AGENTS.filter((id) => saved.includes(id));
}

/** Taken agents that are installed on this computer — the only ones that exist outside setup and Settings. */
export function usableAgents(list) {
  const taken = takenIds(list);
  return taken.filter((id) => list?.find((x) => x.id === id)?.installed === true);
}

/** Whether a taken agent is reported signed out in `list`. */
export const isAgentSignedOut = (id, list = agentListNow()) => Boolean(
  id && Array.isArray(list) && list.find((a) => a.id === id)?.signedIn === false
);

/** Whether any taken installed agent is currently reported signed out. */
export const hasAnySignedOut = (list = agentListNow()) => usableAgents(list || []).some((id) => isAgentSignedOut(id, list));

/** Taken agents that are installed and not known to be signed out (can answer right now). */
export function readyAgents(list = agentListNow()) {
  const have = usableAgents(list);
  if (!Array.isArray(list) || !list.length) return have;
  return have.filter((id) => !isAgentSignedOut(id, list));
}

const HANDLE_RE = /^\s*@([a-zA-Z]+)\s*/;

/** Resolve an explicit `@name` handle at the start of `line` against ALL taken installed agents (`usableAgents`),
    never silently routing a signed-out or unresolved named agent to somebody else. */
export function addressedAgent(line, list = agentListNow()) {
  const raw = String(line || '');
  const m = HANDLE_RE.exec(raw);
  const hasList = Array.isArray(list) && list.length > 0;
  if (!hasList) {
    return {
      agent: null,
      signedOut: false,
      unresolved: Boolean(m),
      unavailable: null,
      text: raw.trim(),
    };
  }
  const usable = usableAgents(list);
  const named = addressee(raw, usable);
  if (named) {
    return {
      agent: named,
      signedOut: isAgentSignedOut(named, list),
      unresolved: false,
      unavailable: null,
      text: withoutHandle(raw, usable),
    };
  }
  const taken = addressee(raw, takenIds(list));
  if (taken) {
    return {
      agent: null,
      signedOut: false,
      unresolved: true,
      unavailable: taken,
      text: raw.trim(),
    };
  }
  return {
    agent: null,
    signedOut: false,
    unresolved: false,
    unavailable: null,
    text: raw.trim(),
  };
}

/** Plain notice when an explicit `@name` could not be resolved to an available agent. */
export function unresolvedHandleNotice(addr) {
  if (addr?.unavailable) return `${agentName(addr.unavailable)} is not installed.`;
  return 'Could not check which agents are available.';
}

/** Pick one agent to ask right now: a signed-in one first (preferred if signed in, then last used if signed in,
    else the first signed-in one). Returns null only when nobody in `have` can answer. */
export function pickAgent(have, list = agentListNow(), preferred = null) {
  const ids = Array.isArray(have) ? have : usableAgents(list);
  if (!ids.length) return null;
  const ready = Array.isArray(list) && list.length
    ? ids.filter((id) => !isAgentSignedOut(id, list))
    : ids;
  if (!ready.length) return null;
  if (preferred && ready.includes(preferred)) return preferred;
  const last = store.get('lastAgent', null);
  if (last && ready.includes(last)) return last;
  return ready[0];
}

/** Agents installed since the person last chose in setup or Settings (offered once in Settings, never in the way). */
export function newlyInstalled(list) {
  if (!hasChosenAgents()) return [];
  const seen = store.get('agents.seen', null);
  if (!Array.isArray(seen)) return [];
  const taken = takenIds(list);
  return AGENTS.filter((id) => {
    const a = list?.find((x) => x.id === id);
    return Boolean(a && a.installed && !seen.includes(id) && !taken.includes(id));
  });
}

/** Record every currently installed agent as seen so a newly installed one is offered once. */
export function markInstalledSeen(list) {
  const installed = AGENTS.filter((id) => list?.find((x) => x.id === id)?.installed === true);
  const prev = Array.isArray(store.get('agents.seen', null)) ? store.get('agents.seen', []) : [];
  const next = AGENTS.filter((id) => prev.includes(id) || installed.includes(id));
  if (JSON.stringify(next) !== JSON.stringify(prev)) store.set('agents.seen', next);
  return next;
}

/** Take or leave one agent. Persists the choice and keeps lastAgent valid. */
export function setAgentTaken(id, on, list) {
  const current = new Set(takenIds(list));
  if (on) current.add(id); else current.delete(id);
  const next = AGENTS.filter((x) => current.has(x));
  store.set('agents.yours', next);
  markInstalledSeen(list);
  const last = store.get('lastAgent', null);
  const usable = next.filter((x) => !list || list.find((a) => a.id === x)?.installed !== false);
  if (on && !last) store.set('lastAgent', id);
  else if (!on && last === id) store.set('lastAgent', usable[0] || null);
  emit('agents:yours', { taken: next });
  return next;
}

/** Persist the initial default selection once the person finishes the first evening without toggling. */
export function commitDefaultTaken(list) {
  if (!Array.isArray(list)) {
    if (!hasChosenAgents()) {
      fetchAgents().then((resolved) => {
        if (!hasChosenAgents()) commitDefaultTaken(resolved);
      }).catch(() => {});
    }
    return;
  }
  if (!hasChosenAgents()) store.set('agents.yours', defaultTaken(list));
  markInstalledSeen(list);
}

/** The agents available to ask right now (taken, installed, and not signed out). */
export async function yourAgents({ force = false } = {}) {
  const list = await fetchAgents({ force });
  return readyAgents(list);
}

export const SIGN_IN_CMD = {
  claude: 'claude',
  codex: 'codex login',
  antigravity: 'agy login',
};

/** Sign-in notice for one specific signed-out agent (e.g. addressed via `@claude`), with optional "Ask anyway". */
export function signedOutNotice(id, { onLeave, onAskAnyway } = {}) {
  const cmd = SIGN_IN_CMD[id];
  const link = h('a', { href: '#settings/agents', onclick: () => onLeave?.() }, 'Settings');
  return h(
    'span',
    { class: 'no-agent-link' },
    `${agentName(id)} is signed out. ${cmd ? `Run "${cmd}" in a terminal to sign in` : 'Sign in from a terminal'}, or open `,
    link,
    '.',
    onAskAnyway ? ' ' : null,
    onAskAnyway ? h('button', { type: 'button', class: 'mbt dl-ask-anyway', onclick: () => onAskAnyway(id) }, 'Ask anyway') : null,
  );
}

/** One-line guidance (and link to Settings -> Agents) when no agent is ready to ask. */
export function toAgentsSettings(onLeave, list = agentListNow(), { onAskAnyway = null } = {}) {
  const link = (label) => h('a', {
    href: '#settings/agents',
    onclick: () => onLeave?.(),
  }, label);
  const known = Array.isArray(list) && list.length > 0 ? list : null;
  if (known) {
    const installed = known.filter((a) => a && a.installed === true);
    if (!installed.length) {
      return h(
        'span',
        { class: 'no-agent-link' },
        'No agent is installed on this computer. Install Claude Code ("claude"), Codex ("codex"), or Antigravity ("agy"), sign in, then come back, or open ',
        link('Settings'),
        '.',
      );
    }
    const takenInstalled = usableAgents(known).map((id) => known.find((a) => a.id === id)).filter(Boolean);
    const signedOutGroup = takenInstalled.length && takenInstalled.every((a) => isAgentSignedOut(a.id, known))
      ? takenInstalled
      : installed.every((a) => isAgentSignedOut(a.id, known))
        ? installed
        : null;
    if (signedOutGroup) {
      const anywayId = pickAgent(signedOutGroup.map((a) => a.id), null);
      const anywayBtn = onAskAnyway && anywayId
        ? h('button', { type: 'button', class: 'mbt dl-ask-anyway', onclick: () => onAskAnyway(anywayId) }, 'Ask anyway')
        : null;
      if (signedOutGroup.length === 1) {
        const id = signedOutGroup[0].id;
        const cmd = SIGN_IN_CMD[id];
        return h(
          'span',
          { class: 'no-agent-link' },
          `${agentName(id)} is signed out. ${cmd ? `Run "${cmd}" in a terminal to sign in` : 'Sign in from a terminal'}, or open `,
          link('Settings'),
          '.',
          anywayBtn ? ' ' : null,
          anywayBtn,
        );
      }
      const cmds = signedOutGroup.map((a) => SIGN_IN_CMD[a.id]).filter(Boolean).map((c) => `"${c}"`);
      const how = cmds.length === 2 ? `${cmds[0]} or ${cmds[1]}` : cmds.length > 2 ? `${cmds.slice(0, -1).join(', ')}, or ${cmds.at(-1)}` : '';
      return h(
        'span',
        { class: 'no-agent-link' },
        `Your agents are signed out. ${how ? `Run ${how} in a terminal to sign in` : 'Sign in from a terminal'}, or open `,
        link('Settings'),
        '.',
        anywayBtn ? ' ' : null,
        anywayBtn,
      );
    }
  }
  return h(
    'span',
    { class: 'no-agent-link' },
    'No agent chosen. ',
    link('Choose one in Settings'),
    '.',
  );
}
