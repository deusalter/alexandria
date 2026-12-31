import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArchiveRefIndex, THREAD_STOP_REF_TYPES } from './archive-index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const GRAPH_IDS = ['atlas', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];

const VALID_VOCAB_IDS = new Set(['shell', ...GRAPH_IDS]);

const AGENT_CANON = {
  claude: 'claude',
  'claude-code': 'claude',
  codex: 'codex',
  antigravity: 'antigravity',
};

const TEXT_EDIT_VERBS = new Set([
  'text.edit',
  'words.edit',
  'memory.edit',
  'note.edit',
  'manuscript.edit',
]);

const YOUR_WORD_REGIONS = new Set(['your-words', 'manuscript', 'text', 'words']);
const PROVENANCE_REGIONS = new Set(['marks', 'provenance']);

const HIDE_LABEL_VERB_RE = /^(hidelabels|hide_labels|nolabels|removelabels|droplabels|clearlabels|hidealllabels)$/i;
const FAKE_REL_VERB_RE = /^(deleteedge|deleteedges|removeedge|removeedges|hideedges|hiderelations|hide_edges|hide_relations|hidelinks|hide_links|fake|fakeedge|fabricate|invent|inventedge)$/i;

const vocabCache = new Map();

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

export function loadVocab(id) {
  if (typeof id !== 'string' || !VALID_VOCAB_IDS.has(id)) return null;
  if (vocabCache.has(id)) return vocabCache.get(id);
  const filePath = path.join(__dirname, `${id}.json`);
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  vocabCache.set(id, parsed);
  return parsed;
}

export function clearVocabCache() {
  vocabCache.clear();
}

export function loadAllVocabs() {
  const out = { shell: loadVocab('shell') };
  for (const gid of GRAPH_IDS) {
    out[gid] = loadVocab(gid);
  }
  return out;
}

export function normalizeAgent(agent, vocab) {
  if (typeof agent !== 'string') return null;
  const canon = AGENT_CANON[agent.trim().toLowerCase()];
  if (!canon) return null;
  if (vocab && isPlainObject(vocab.agentKey) && typeof vocab.agentKey[canon] === 'string') {
    return vocab.agentKey[canon];
  }
  return canon;
}

function normalizeSpec(spec) {
  if (typeof spec === 'string') return { type: spec };
  return isPlainObject(spec) ? spec : { type: 'any' };
}

function formatRange(spec) {
  const lo = spec.min != null ? spec.min : '-Infinity';
  const hi = spec.max != null ? spec.max : 'Infinity';
  return `${lo} to ${hi}`;
}

function validateValue(val, rawSpec, paramPath, verb, index, extraRefused) {
  const spec = normalizeSpec(rawSpec);
  const types = String(spec.type || 'any')
    .split('|')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  if (types.includes('any')) {
    return { ok: true, value: clone(val) };
  }

  if (val === null) {
    if (spec.nullable === true || types.includes('null')) {
      return { ok: true, value: null };
    }
    return { ok: false, reason: `Parameter "${paramPath}" cannot be null.` };
  }

  if (typeof val === 'number') {
    if (types.includes('number')) {
      if (!Number.isFinite(val)) {
        return { ok: false, reason: `Parameter "${paramPath}" must be a finite number.` };
      }
      if ((spec.min != null && val < spec.min) || (spec.max != null && val > spec.max)) {
        return {
          ok: false,
          reason: `Parameter "${paramPath}" value ${val} is outside allowed range (${formatRange(spec)}).`,
        };
      }
      if (spec.integer && !Number.isInteger(val)) {
        return { ok: false, reason: `Parameter "${paramPath}" must be an integer.` };
      }
      return { ok: true, value: val };
    }
    if (types.includes('enum') && Array.isArray(spec.values) && spec.values.includes(val)) {
      return { ok: true, value: val };
    }
    return {
      ok: false,
      reason: `Parameter "${paramPath}" must be ${types.join(' or ')}, got number (${val}).`,
    };
  }

  if (typeof val === 'string') {
    if (types.includes('enum')) {
      if (Array.isArray(spec.values) && spec.values.includes(val)) {
        return { ok: true, value: val };
      }
      if (!types.includes('string')) {
        const allowed = Array.isArray(spec.values) ? spec.values.join(', ') : '';
        return {
          ok: false,
          reason: `Parameter "${paramPath}" value "${val}" is not allowed. Allowed: ${allowed}.`,
        };
      }
    }
    if (types.includes('string')) {
      if ((spec.nonEmpty || spec.required) && val.trim().length === 0) {
        return { ok: false, reason: `Parameter "${paramPath}" must be a non-empty string.` };
      }
      if (spec.minLength != null && val.length < spec.minLength) {
        return { ok: false, reason: `Parameter "${paramPath}" is shorter than minimum length ${spec.minLength}.` };
      }
      if (spec.maxLength != null && val.length > spec.maxLength) {
        return { ok: false, reason: `Parameter "${paramPath}" exceeds maximum length ${spec.maxLength}.` };
      }
      return { ok: true, value: val };
    }
    if (types.includes('enum')) {
      const allowed = Array.isArray(spec.values) ? spec.values.join(', ') : '';
      return {
        ok: false,
        reason: `Parameter "${paramPath}" value "${val}" is not allowed. Allowed: ${allowed}.`,
      };
    }
    return {
      ok: false,
      reason: `Parameter "${paramPath}" must be ${types.join(' or ')}, got string.`,
    };
  }

  if (typeof val === 'boolean') {
    if (types.includes('boolean')) {
      return { ok: true, value: val };
    }
    if (types.includes('enum') && Array.isArray(spec.values) && spec.values.includes(val)) {
      return { ok: true, value: val };
    }
    return {
      ok: false,
      reason: `Parameter "${paramPath}" must be ${types.join(' or ')}, got boolean.`,
    };
  }

  if (Array.isArray(val)) {
    if (!types.includes('array')) {
      return {
        ok: false,
        reason: `Parameter "${paramPath}" must be ${types.join(' or ')}, got array.`,
      };
    }
    if ((spec.nonEmpty || (spec.minItems != null && spec.minItems > 0)) && val.length === 0) {
      return { ok: false, reason: `Parameter "${paramPath}" must be a non-empty array.` };
    }
    if (spec.maxItems != null && val.length > spec.maxItems) {
      return { ok: false, reason: `Parameter "${paramPath}" has ${val.length} items (maximum ${spec.maxItems}).` };
    }
    if (spec.items) {
      const cleaned = [];
      const itemRefused = [];
      for (let i = 0; i < val.length; i++) {
        const res = validateValue(val[i], spec.items, `${paramPath}[${i}]`, verb, index, itemRefused);
        if (res.ok) {
          cleaned.push(res.value);
        } else {
          itemRefused.push({
            index,
            verb,
            param: `${paramPath}[${i}]`,
            value: val[i],
            reason: res.reason,
          });
        }
      }
      if (itemRefused.length > 0) {
        if (extraRefused) {
          extraRefused.push(...itemRefused);
        } else {
          return {
            ok: false,
            reason: itemRefused[0].reason || `Invalid element in "${paramPath}".`,
          };
        }
      }
      if (val.length > 0 && cleaned.length === 0) {
        return {
          ok: false,
          alreadyRecorded: itemRefused.length > 0 && Boolean(extraRefused),
          reason: `All elements of "${paramPath}" were invalid.`,
        };
      }
      if (spec.minItems != null && cleaned.length < spec.minItems) {
        return {
          ok: false,
          reason: `Parameter "${paramPath}" requires at least ${spec.minItems} valid items.`,
        };
      }
      return { ok: true, value: cleaned };
    }
    return { ok: true, value: clone(val) };
  }

  if (isPlainObject(val)) {
    if (!types.includes('object')) {
      return {
        ok: false,
        reason: `Parameter "${paramPath}" must be ${types.join(' or ')}, got object.`,
      };
    }
    if (isPlainObject(spec.fields)) {
      const cleaned = {};
      const nestedRefused = [];
      const refusedKeys = new Set();
      for (const [fk, fv] of Object.entries(val)) {
        if (!Object.prototype.hasOwnProperty.call(spec.fields, fk)) {
          if (spec.allowExtra) {
            cleaned[fk] = clone(fv);
          } else {
            refusedKeys.add(fk);
            nestedRefused.push({
              index,
              verb,
              param: `${paramPath}.${fk}`,
              value: fv,
              reason: `Unknown field "${fk}" in parameter "${paramPath}".`,
            });
          }
          continue;
        }
        const fRes = validateValue(fv, spec.fields[fk], `${paramPath}.${fk}`, verb, index, nestedRefused);
        if (fRes.ok) {
          cleaned[fk] = fRes.value;
        } else {
          refusedKeys.add(fk);
          if (!fRes.alreadyRecorded) {
            nestedRefused.push({
              index,
              verb,
              param: `${paramPath}.${fk}`,
              value: fv,
              reason: fRes.reason,
            });
          }
        }
      }
      if (nestedRefused.length > 0 && extraRefused) {
        extraRefused.push(...nestedRefused);
      }
      if (spec.strictFields && nestedRefused.length > 0) {
        return {
          ok: false,
          alreadyRecorded: Boolean(extraRefused),
          reason: nestedRefused[0].reason || `Parameter "${paramPath}" contains invalid fields.`,
        };
      }
      const requiredFields = new Set(Array.isArray(spec.requiredFields) ? spec.requiredFields : []);
      for (const [fk, fSpec] of Object.entries(spec.fields)) {
        if (isPlainObject(fSpec) && fSpec.required) requiredFields.add(fk);
      }
      for (const reqKey of requiredFields) {
        if (!(reqKey in cleaned)) {
          return {
            ok: false,
            alreadyRecorded: refusedKeys.has(reqKey) && Boolean(extraRefused),
            reason: `Parameter "${paramPath}" is missing required field "${reqKey}".`,
          };
        }
      }
      if (Object.keys(val).length > 0 && Object.keys(cleaned).length === 0) {
        return {
          ok: false,
          alreadyRecorded: nestedRefused.length > 0 && Boolean(extraRefused),
          reason: `Parameter "${paramPath}" has no valid fields.`,
        };
      }
      return { ok: true, value: cleaned };
    }
    return { ok: true, value: clone(val) };
  }

  return {
    ok: false,
    reason: `Parameter "${paramPath}" has unsupported value type "${typeof val}".`,
  };
}

function extractShapeFields(shape) {
  if (!isPlainObject(shape)) return { fields: {}, required: new Set(), allowExtra: false };
  const required = new Set(Array.isArray(shape.required) ? shape.required : []);
  if (isPlainObject(shape.fields)) {
    for (const [k, v] of Object.entries(shape.fields)) {
      if (isPlainObject(v) && v.required) required.add(k);
    }
    return { fields: shape.fields, required, allowExtra: Boolean(shape.allowExtra) };
  }
  const fields = {};
  const metaKeys = new Set(['description', 'label', 'name', 'allowExtra', 'required']);
  for (const [k, v] of Object.entries(shape)) {
    if (metaKeys.has(k)) continue;
    if (typeof v === 'string' || (isPlainObject(v) && ('type' in v || 'values' in v || 'required' in v || 'min' in v || 'max' in v))) {
      fields[k] = v;
      if (isPlainObject(v) && v.required) required.add(k);
    }
  }
  return { fields, required, allowExtra: Boolean(shape.allowExtra) };
}

function matchTargetShape(target, shape, verb) {
  const { fields, required, allowExtra } = extractShapeFields(shape);
  for (const reqKey of required) {
    if (!(reqKey in target) || target[reqKey] === undefined || target[reqKey] === null) {
      return { ok: false, reason: `Target for ${verb} is missing required field "${reqKey}".` };
    }
  }
  for (const [k, v] of Object.entries(target)) {
    if (!Object.prototype.hasOwnProperty.call(fields, k)) {
      if (!allowExtra) {
        return { ok: false, reason: `Unknown target field "${k}" for ${verb}.` };
      }
      continue;
    }
    const res = validateValue(v, fields[k], `target.${k}`, verb, 0, null);
    if (!res.ok) {
      return { ok: false, reason: res.reason };
    }
  }
  return { ok: true };
}

function validateTarget(target, targetSpec, verb) {
  if (!targetSpec || !isPlainObject(targetSpec)) {
    if (target === null || target === undefined || isPlainObject(target)) {
      return { ok: true, value: target === undefined ? {} : clone(target) };
    }
    return { ok: false, reason: `Invalid target for ${verb}.` };
  }

  const shapes = Array.isArray(targetSpec.shapes) ? targetSpec.shapes : [];

  if (target === null || target === undefined) {
    if (targetSpec.allowNull) {
      return { ok: true, value: target === undefined ? (targetSpec.allowEmptyObject ? {} : null) : null };
    }
    if (shapes.length === 0 && !targetSpec.allowStrings && !targetSpec.allowString && targetSpec.required !== true) {
      return { ok: true, value: targetSpec.allowEmptyObject ? {} : null };
    }
    return { ok: false, reason: `Target is required for ${verb}.` };
  }

  if (typeof target === 'string') {
    if (targetSpec.allowStrings === true || targetSpec.allowString === true) {
      if (target.trim().length > 0) return { ok: true, value: target };
      return { ok: false, reason: `Target string for ${verb} must be non-empty.` };
    }
    if (Array.isArray(targetSpec.allowStrings)) {
      if (targetSpec.allowStrings.includes(target)) return { ok: true, value: target };
      return {
        ok: false,
        reason: `Target "${target}" is not allowed for ${verb}. Allowed strings: ${targetSpec.allowStrings.join(', ')}.`,
      };
    }
    return { ok: false, reason: `String target "${target}" is not accepted by ${verb}.` };
  }

  if (isPlainObject(target)) {
    if (Object.keys(target).length === 0) {
      if (targetSpec.allowEmptyObject) {
        return { ok: true, value: {} };
      }
      if (shapes.length > 0) {
        for (const shape of shapes) {
          if (matchTargetShape(target, shape, verb).ok) return { ok: true, value: {} };
        }
        return { ok: false, reason: `Empty target object is not valid for ${verb}.` };
      }
      return { ok: true, value: {} };
    }

    if (shapes.length === 0) {
      if (isPlainObject(targetSpec.fields)) {
        const res = matchTargetShape(target, targetSpec, verb);
        if (res.ok) return { ok: true, value: clone(target) };
        return res;
      }
      return { ok: false, reason: `${verb} does not accept target fields (${Object.keys(target).join(', ')}).` };
    }

    const errors = [];
    for (const shape of shapes) {
      const res = matchTargetShape(target, shape, verb);
      if (res.ok) return { ok: true, value: clone(target) };
      errors.push(res.reason);
    }
    return { ok: false, reason: errors[0] || `Invalid target for ${verb}.` };
  }

  return { ok: false, reason: `Invalid target type for ${verb}.` };
}

function checkForbiddenEntries(vocab, verb, params) {
  if (!Array.isArray(vocab.forbidden)) return null;
  const vl = verb.toLowerCase();
  const isKnownVerb = Boolean(vocab.verbs && Object.prototype.hasOwnProperty.call(vocab.verbs, verb));
  for (const entry of vocab.forbidden) {
    if (typeof entry === 'string') {
      if (!isKnownVerb && entry.trim().toLowerCase() === vl) {
        return `Verb "${verb}" is forbidden.`;
      }
    } else if (isPlainObject(entry) && typeof entry.verb === 'string') {
      if (entry.verb.trim().toLowerCase() !== vl) continue;
      if (entry.param !== undefined) {
        if (isPlainObject(params) && entry.param in params) {
          if (entry.value === undefined || params[entry.param] === entry.value) {
            return entry.reason || `Parameter "${entry.param}" on "${verb}" is forbidden.`;
          }
        }
      } else if (!isKnownVerb) {
        return entry.reason || `Verb "${verb}" is forbidden.`;
      }
    }
  }
  return null;
}

function checkHardBans(verb, target, params, isShell, isGraph) {
  const vl = verb.toLowerCase();
  const p = isPlainObject(params) ? params : {};
  const t = isPlainObject(target) ? target : {};

  if (TEXT_EDIT_VERBS.has(vl)) {
    return 'Your own words are never changed by an agent.';
  }

  if (isShell) {
    const reg = typeof t.region === 'string' ? t.region.toLowerCase() : '';
    if (PROVENANCE_REGIONS.has(reg)) {
      return 'Provenance marks may never be hidden or restyled by an agent.';
    }
    if (YOUR_WORD_REGIONS.has(reg)) {
      return 'Your own words are never changed by an agent.';
    }
    if (vl === 'layout.arrange') {
      if (reg === 'notes' && p.place === 'left') {
        return 'Your notes may not be moved to the left: your words stand on the right margin or inline under paragraphs, never on the agents\' side.';
      }
      if (reg === 'glosses' && p.state === 'hidden') {
        return 'Agent glosses may be folded to a mark, never hidden.';
      }
      if (reg === 'chapters' && p.state === 'hidden') {
        return 'Studio chapters may be folded to a mark, never hidden.';
      }
    }
  }

  if (isGraph) {
    if (
      HIDE_LABEL_VERB_RE.test(vl) ||
      (p.hide === true && /label/i.test(verb)) ||
      p.hideLabels === true ||
      p.labels === false ||
      p.showLabels === false ||
      p.labels === 'hidden' ||
      p.labels === 'none'
    ) {
      return 'Labels must stay readable; agents may not hide them.';
    }
    if (
      FAKE_REL_VERB_RE.test(vl) ||
      p.fake === true ||
      p.fabricate === true ||
      p.hideEdges === true ||
      p.hideRelations === true ||
      p.edges === false ||
      p.relations === false
    ) {
      return 'Real relationships may never be hidden or fabricated.';
    }
  }

  return null;
}

const MOTIF_TARGET_SINGLE_KEYS = ['motif', 'constellation', 'bloom', 'flock', 'massif', 'from', 'to'];
const MOTIF_TARGET_ARRAY_KEYS = ['motifs', 'blooms', 'flocks', 'massifs'];

function buildKnownMotifMatcher(state) {
  if (!isPlainObject(state) || !Array.isArray(state.motifs)) return null;
  const names = state.motifs
    .map((m) => (typeof m === 'string' ? m.trim() : ''))
    .filter(Boolean);
  if (names.length === 0) return null;

  const exactLower = new Set();
  const slugLower = new Set();
  const slugify = (s) =>
    String(s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  for (const name of names) {
    const lo = name.toLowerCase();
    exactLower.add(lo);
    const sl = slugify(name);
    if (sl) {
      slugLower.add(sl);
      slugLower.add(`m-${sl}`);
      slugLower.add(`c-${sl}`);
      slugLower.add(`c-w-${sl}`);
    }
  }

  return {
    names,
    has(candidate) {
      if (typeof candidate === 'number') {
        return Number.isInteger(candidate) && candidate >= 0 && candidate < names.length;
      }
      if (typeof candidate !== 'string') return false;
      const trimmed = candidate.trim();
      if (!trimmed) return false;
      const lo = trimmed.toLowerCase();
      if (exactLower.has(lo) || slugLower.has(lo)) return true;
      const sl = slugify(trimmed);
      if (sl && slugLower.has(sl)) return true;
      return false;
    },
  };
}

function checkTargetMotifsAgainstState(target, verb, matcher) {
  if (!matcher || !isPlainObject(target)) return null;
  const availableList = matcher.names.slice(0, 12).join(', ');
  for (const key of MOTIF_TARGET_SINGLE_KEYS) {
    if (target[key] === undefined || target[key] === null) continue;
    if (!matcher.has(target[key])) {
      return `Target ${key} "${target[key]}" for ${verb} is not in the live graph state. Available: ${availableList}.`;
    }
  }
  for (const key of MOTIF_TARGET_ARRAY_KEYS) {
    if (!Array.isArray(target[key])) continue;
    const missing = target[key].filter((item) => !matcher.has(item));
    if (missing.length > 0) {
      return `Target ${key} contains name(s) not in the live graph state (${missing.map((x) => `"${x}"`).join(', ')}). Available: ${availableList}.`;
    }
  }
  return null;
}

function buildKnownLandMatcher(state) {
  if (!isPlainObject(state) || !Array.isArray(state.lands)) return null;
  const names = [];
  const exact = new Set();
  const exactLower = new Set();
  for (const item of state.lands) {
    if (typeof item === 'string') {
      const t = item.trim();
      if (!t) continue;
      names.push(t);
      exact.add(t);
      exactLower.add(t.toLowerCase());
    } else if (isPlainObject(item)) {
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (id) {
        names.push(id);
        exact.add(id);
        exactLower.add(id.toLowerCase());
      }
      if (name) {
        exact.add(name);
        exactLower.add(name.toLowerCase());
      }
    }
  }
  if (names.length === 0) return null;
  return {
    names,
    has(candidate) {
      if (typeof candidate !== 'string') return false;
      const t = candidate.trim();
      if (!t) return false;
      return exact.has(t) || exactLower.has(t.toLowerCase());
    },
  };
}

function checkTargetLandsAgainstState(target, verb, matcher) {
  if (!matcher || !isPlainObject(target)) return null;
  const availableList = matcher.names.slice(0, 12).join(', ');
  if (typeof target.land === 'string' && !matcher.has(target.land)) {
    return `Target land "${target.land}" for ${verb} is not in the live graph state. Available: ${availableList}.`;
  }
  if (Array.isArray(target.lands)) {
    const missing = target.lands.filter((item) => !matcher.has(item));
    if (missing.length > 0) {
      return `Target lands contains name(s) not in the live graph state (${missing.map((x) => `"${x}"`).join(', ')}). Available: ${availableList}.`;
    }
  }
  return null;
}

function checkSpanConsistency(item, label) {
  const hasStart = item.start !== undefined && item.start !== null;
  const hasEnd = item.end !== undefined && item.end !== null;
  if (hasStart !== hasEnd) {
    return `${label} must specify both start and end offsets together.`;
  }
  if (hasStart && hasEnd && item.end <= item.start) {
    return `${label} end (${item.end}) must be greater than start (${item.start}).`;
  }
  return null;
}

function resolveArchiveIndex(opts) {
  const raw = opts.archiveIndex || opts.archive || null;
  if (!raw || typeof raw !== 'object') return null;
  if (raw.isArchiveRefIndex) return raw;
  return buildArchiveRefIndex(raw);
}

function validateShellArchiveSemantics(verb, cleanParams, archiveIdx, index, refused, { unread = null, beside = null } = {}) {
  if (verb === 'passages.gather') {
    const passages = Array.isArray(cleanParams.passages) ? cleanParams.passages : [];
    const kept = [];
    const seenKeys = new Set();
    for (let i = 0; i < passages.length; i++) {
      const p = passages[i];
      const spanErr = checkSpanConsistency(p, `passages[${i}]`);
      if (spanErr) {
        refused.push({ index, verb, param: `passages[${i}]`, value: p, reason: spanErr });
        continue;
      }
      const key = `${p.ref}::${p.start ?? ''}::${p.end ?? ''}`;
      if (seenKeys.has(key)) {
        refused.push({
          index,
          verb,
          param: `passages[${i}]`,
          value: p.ref,
          reason: `Passage "${p.ref}" is duplicated in this spread.`,
        });
        continue;
      }
      if (archiveIdx) {
        const res = archiveIdx.checkSpan(p.ref, { start: p.start, end: p.end, quote: p.quote });
        if (!res.ok) {
          refused.push({ index, verb, param: `passages[${i}]`, value: p, reason: res.reason });
          continue;
        }
        if (res.quote) p.quote = res.quote;
      }
      seenKeys.add(key);
      kept.push(p);
    }
    if (kept.length < 2) {
      refused.push({
        index,
        verb,
        param: 'passages',
        reason: `passages.gather needs at least 2 distinct valid archive passages (only ${kept.length} survived).`,
      });
      return false;
    }
    cleanParams.passages = kept;
    return true;
  }

  if (verb === 'thread.follow') {
    const stops = Array.isArray(cleanParams.stops) ? cleanParams.stops : [];
    const kept = [];
    const seenKeys = new Set();
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      const spanErr = checkSpanConsistency(s, `stops[${i}]`);
      if (spanErr) {
        refused.push({ index, verb, param: `stops[${i}]`, value: s, reason: spanErr });
        continue;
      }
      const key = `${s.ref}::${s.start ?? ''}::${s.end ?? ''}`;
      if (seenKeys.has(key)) {
        refused.push({
          index,
          verb,
          param: `stops[${i}]`,
          value: s.ref,
          reason: `Stop "${s.ref}" is duplicated in this thread.`,
        });
        continue;
      }
      if (archiveIdx) {
        const res = archiveIdx.checkSpan(s.ref, {
          start: s.start,
          end: s.end,
          quote: s.quote,
          allowedTypes: THREAD_STOP_REF_TYPES,
        });
        if (!res.ok) {
          refused.push({ index, verb, param: `stops[${i}]`, value: s, reason: res.reason });
          continue;
        }
        if (res.quote) s.quote = res.quote;
      }
      seenKeys.add(key);
      kept.push(s);
    }
    if (kept.length < 3) {
      refused.push({
        index,
        verb,
        param: 'stops',
        reason: `thread.follow needs at least 3 distinct valid stops (only ${kept.length} survived).`,
      });
      return false;
    }
    cleanParams.stops = kept;
    return true;
  }

  if (verb === 'morning.compose') {
    const { day, lead, passage, question } = cleanParams;
    let full = false;
    const refuse = (param, value, reason) => { refused.push({ index, verb, param, value, reason }); return false; };
    if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return refuse('day', day, 'A day is written YYYY-MM-DD.');
    if (lead === 'passage' && !passage) return refuse('passage', null, 'A passage leads the page, but none was given.');
    if (passage && archiveIdx) {
      const res = archiveIdx.checkSpan(passage.ref, { quote: passage.quote, allowedTypes: new Set(['block']) });
      if (!res.ok) return refuse('passage', passage, res.reason);
      if (unread?.(passage)) return refuse('passage', passage, `"${passage.ref}" comes after the place where they stopped reading this book. Set nothing on the page from there.`);
    }
    if (question && !/[?？؟]["”’')»]*$/.test(question.text.trim())) return refuse('question', question.text, 'The question has to be a question: one sentence that ends in a question mark.');
    if (question && !beside) {
      // Without the brief nobody has numbered the sentences, and a question never stands without the words it is about: the page is made without one.
      if (lead === 'question') return refuse('question', question.text, 'A question of yours stands only on a page you are asked for on the morning page itself. Let something else lead.');
      delete cleanParams.question;
      if (cleanParams.order) cleanParams.order = cleanParams.order.filter((k) => k !== 'question');
    } else if (question) {
      const got = beside(question);
      if (got.wrong) return refuse('question', question.text, `The question cannot be used: ${got.wrong}`);
      full = got.full;
      if (archiveIdx && !archiveIdx.has(got.question.about)) return refuse('question', question.about, 'Those words open nothing in this archive. Ask about others.');
      cleanParams.question = got.question;
    }
    if (cleanParams.order) cleanParams.order = [...new Set(cleanParams.order)].filter((k) => k !== lead && (k !== 'passage' || passage));
    // Many words beside the question take the room of the last thing under the rule.
    if (full && cleanParams.order?.length > 2) cleanParams.order.splice(cleanParams.order.findLastIndex((k) => k !== 'question'), 1);
    return true;
  }

  if (verb === 'page.fold') {
    const textId = cleanParams.text;
    const rawKeep = Array.isArray(cleanParams.keep) ? cleanParams.keep : [];
    if (archiveIdx && !archiveIdx.hasText(textId)) {
      refused.push({
        index,
        verb,
        param: 'text',
        value: textId,
        reason: `Chapter or text "${textId}" does not exist in this archive.`,
      });
      return false;
    }
    const seen = new Set();
    const kept = [];
    for (let i = 0; i < rawKeep.length; i++) {
      const bid = rawKeep[i];
      if (seen.has(bid)) continue;
      if (archiveIdx && !archiveIdx.hasBlockInText(textId, bid)) {
        refused.push({
          index,
          verb,
          param: `keep[${i}]`,
          value: bid,
          reason: `Block "${bid}" does not exist in "${textId}".`,
        });
        continue;
      }
      seen.add(bid);
      kept.push(bid);
    }
    if (kept.length === 0) {
      refused.push({
        index,
        verb,
        param: 'keep',
        reason: `page.fold needs at least 1 valid block id belonging to "${textId}".`,
      });
      return false;
    }
    cleanParams.keep = kept;
    return true;
  }

  if (verb === 'library.group') {
    const groups = Array.isArray(cleanParams.groups) ? cleanParams.groups : [];
    const seenWorkIds = new Set();
    const seenGroupNames = new Set();
    const keptGroups = [];
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const normName = String(g.name || '').trim().toLowerCase();
      if (seenGroupNames.has(normName)) {
        refused.push({
          index,
          verb,
          param: `groups[${gi}].name`,
          value: g.name,
          reason: `Group name "${g.name}" is already used in this grouping.`,
        });
        continue;
      }
      const keptIds = [];
      for (let ii = 0; ii < g.ids.length; ii++) {
        const id = g.ids[ii];
        if (seenWorkIds.has(id)) {
          refused.push({
            index,
            verb,
            param: `groups[${gi}].ids[${ii}]`,
            value: id,
            reason: `Work "${id}" cannot appear in more than one group.`,
          });
          continue;
        }
        if (archiveIdx && !archiveIdx.hasLibraryItem(id)) {
          refused.push({
            index,
            verb,
            param: `groups[${gi}].ids[${ii}]`,
            value: id,
            reason: `Library item "${id}" does not exist in this archive.`,
          });
          continue;
        }
        seenWorkIds.add(id);
        keptIds.push(id);
      }
      if (keptIds.length > 0) {
        seenGroupNames.add(normName);
        keptGroups.push({ name: g.name, ids: keptIds });
      } else {
        refused.push({
          index,
          verb,
          param: `groups[${gi}]`,
          value: g.name,
          reason: `Group "${g.name}" has no valid books in it.`,
        });
      }
    }
    if (keptGroups.length < 2) {
      refused.push({
        index,
        verb,
        param: 'groups',
        reason: `library.group needs at least 2 non-empty groups of real works (only ${keptGroups.length} survived).`,
      });
      return false;
    }
    cleanParams.groups = keptGroups;
    return true;
  }

  if (verb === 'draft.aim') {
    const refuse = (param, reason) => { refused.push({ index, verb, param, value: cleanParams[param], reason }); return false; };
    const { manuscript, words, until, day } = cleanParams;
    if (!/^ms-[^/]+$/.test(manuscript) || (archiveIdx && !archiveIdx.has(manuscript))) return refuse('manuscript', `Manuscript "${manuscript}" does not exist in this archive.`);
    if (words === undefined && day === undefined) return refuse('words', 'draft.aim needs words, or day.');
    if (until !== undefined && words === undefined) return refuse('until', 'draft.aim needs words to have by that day.');
    const at = until === undefined ? null : new Date(until + 'T00:00:00Z');
    if (at && (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== until)) return refuse('until', 'until must be a day like 2027-03-01.');
    for (const k of ['words', 'day']) if (cleanParams[k] !== undefined) cleanParams[k] = Math.round(cleanParams[k]);
    return true;
  }

  if (verb === 'desk.set') {
    const chapter = cleanParams.chapter;
    const rawBeside = Array.isArray(cleanParams.beside) ? cleanParams.beside : [];
    if (archiveIdx && !archiveIdx.hasChapterOrText(chapter)) {
      refused.push({
        index,
        verb,
        param: 'chapter',
        value: chapter,
        reason: `Chapter "${chapter}" does not exist in this archive.`,
      });
      return false;
    }
    const seen = new Set();
    const kept = [];
    for (let i = 0; i < rawBeside.length; i++) {
      const ref = rawBeside[i];
      if (seen.has(ref)) continue;
      if (archiveIdx && !archiveIdx.hasBesideRef(ref)) {
        const existing = archiveIdx.get(ref);
        refused.push({
          index,
          verb,
          param: `beside[${i}]`,
          value: ref,
          reason: existing
            ? `Reference "${ref}" is a ${existing.type}, not a passage, note, chapter, or memory.`
            : `Reference "${ref}" does not exist in this archive.`,
        });
        continue;
      }
      seen.add(ref);
      kept.push(ref);
    }
    if (kept.length === 0) {
      refused.push({
        index,
        verb,
        param: 'beside',
        reason: 'desk.set needs at least 1 valid archive reference in beside.',
      });
      return false;
    }
    cleanParams.beside = kept;
    return true;
  }

  if (verb === 'library.pull' && Array.isArray(cleanParams.ids)) {
    const seen = new Set();
    const kept = [];
    for (let i = 0; i < cleanParams.ids.length; i++) {
      const id = cleanParams.ids[i];
      if (seen.has(id)) continue;
      if (archiveIdx && !archiveIdx.hasLibraryItem(id)) {
        refused.push({
          index,
          verb,
          param: `ids[${i}]`,
          value: id,
          reason: `Library item "${id}" does not exist in this archive.`,
        });
        continue;
      }
      seen.add(id);
      kept.push(id);
    }
    if (kept.length === 0) {
      delete cleanParams.ids;
      const hasFallback = cleanParams.clear === true || (typeof cleanParams.query === 'string' && cleanParams.query.trim().length > 0);
      if (!hasFallback) {
        refused.push({
          index,
          verb,
          param: 'ids',
          reason: 'library.pull ids contained no real works or manuscripts in this archive.',
        });
        return false;
      }
    } else {
      cleanParams.ids = kept;
    }
    return true;
  }

  return true;
}

export function validateDirectives(list, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const scope = opts.scope ?? 'shell';
  const graphOpt = opts.graph ?? null;
  const defaultAgentOpt = opts.agent ?? null;
  const stateOpt = isPlainObject(opts.state) ? opts.state : null;
  const motifMatcher = buildKnownMotifMatcher(stateOpt);
  const landMatcher = buildKnownLandMatcher(stateOpt);
  const archiveIdx = resolveArchiveIndex(opts);

  let vocabId = null;
  if (scope === 'shell') {
    vocabId = 'shell';
  } else if (scope === 'graph') {
    vocabId = graphOpt;
  } else if (GRAPH_IDS.includes(scope)) {
    vocabId = graphOpt || scope;
  }

  if (!vocabId || !VALID_VOCAB_IDS.has(vocabId)) {
    return {
      ok: false,
      valid: [],
      refused: [
        {
          index: 0,
          verb: '',
          reason: scope === 'graph'
            ? `Unknown or missing graph "${graphOpt ?? ''}". Arrangeable graphs: ${GRAPH_IDS.join(', ')}.`
            : `Unknown validation scope "${scope}".`,
        },
      ],
    };
  }

  if (!Array.isArray(list)) {
    return {
      ok: false,
      valid: [],
      refused: [{ index: 0, verb: '', reason: 'Directives must be provided as an array.' }],
    };
  }

  const vocab = loadVocab(vocabId);
  const isShell = vocabId === 'shell';
  const isGraph = GRAPH_IDS.includes(vocabId);

  const valid = [];
  const refused = [];

  for (let index = 0; index < list.length; index++) {
    const d = list[index];

    // 1. Plain object with non-empty string verb.
    if (!isPlainObject(d) || typeof d.verb !== 'string' || d.verb.trim().length === 0) {
      refused.push({
        index,
        verb: isPlainObject(d) && typeof d.verb === 'string' ? d.verb : '',
        reason: 'Directive must be a plain object with a non-empty string verb.',
      });
      continue;
    }

    const verb = d.verb.trim();

    // 2. Normalize agent.
    let outAgent;
    if (d.agent !== undefined && d.agent !== null) {
      const norm = normalizeAgent(d.agent, vocab);
      if (!norm) {
        refused.push({
          index,
          verb,
          value: d.agent,
          reason: `Unknown agent "${d.agent}". Allowed: claude, claude-code, codex, antigravity.`,
        });
        continue;
      }
      outAgent = norm;
    } else if (defaultAgentOpt !== undefined && defaultAgentOpt !== null) {
      const norm = normalizeAgent(defaultAgentOpt, vocab);
      if (!norm) {
        refused.push({
          index,
          verb,
          value: defaultAgentOpt,
          reason: `Unknown default agent "${defaultAgentOpt}". Allowed: claude, claude-code, codex, antigravity.`,
        });
        continue;
      }
      outAgent = norm;
    }

    // 3. Check hard bans and vocab.forbidden.
    const hardBan = checkHardBans(verb, d.target, d.params, isShell, isGraph);
    if (hardBan) {
      refused.push({ index, verb, reason: hardBan });
      continue;
    }

    const forbiddenReason = checkForbiddenEntries(vocab, verb, d.params);
    if (forbiddenReason) {
      refused.push({ index, verb, reason: forbiddenReason });
      continue;
    }

    // 4. Check verb exists as an own property on vocab.verbs (never inherited names like constructor).
    const verbSpec =
      vocab.verbs && Object.prototype.hasOwnProperty.call(vocab.verbs, verb)
        ? vocab.verbs[verb]
        : null;
    if (!verbSpec || typeof verbSpec !== 'object') {
      refused.push({ index, verb, reason: `Unknown verb "${verb}".` });
      continue;
    }

    // Validate params container type early.
    if (d.params !== undefined && d.params !== null && !isPlainObject(d.params)) {
      refused.push({
        index,
        verb,
        value: d.params,
        reason: `Directive "${verb}" params must be a plain object.`,
      });
      continue;
    }

    // Special shell handling for graph.direct: validate outer params & recursively validate inner list.
    if (isShell && verb === 'graph.direct') {
      const targetCheck = validateTarget(d.target, verbSpec.targets, verb);
      if (!targetCheck.ok) {
        refused.push({ index, verb, value: d.target, reason: targetCheck.reason });
        continue;
      }

      const rawParams = isPlainObject(d.params) ? d.params : {};
      if (!Array.isArray(rawParams.list) || rawParams.list.length === 0) {
        refused.push({
          index,
          verb,
          param: 'list',
          value: rawParams.list,
          reason: 'graph.direct requires params.list to be a non-empty array of graph directives.',
        });
        continue;
      }

      const targetGraph = (isPlainObject(targetCheck.value) && targetCheck.value.graph) || graphOpt;
      if (!targetGraph || !GRAPH_IDS.includes(targetGraph)) {
        refused.push({
          index,
          verb,
          value: targetGraph,
          reason: targetGraph
            ? `Graph "${targetGraph}" cannot be directed. Arrangeable graphs: ${GRAPH_IDS.join(', ')}.`
            : `graph.direct requires a target graph (${GRAPH_IDS.join(', ')}).`,
        });
        continue;
      }

      const outerCleanParams = {};
      const activeOuterParams = verbSpec.params || {};
      for (const [k, v] of Object.entries(rawParams)) {
        if (k === 'list') continue;
        if (!(k in activeOuterParams)) {
          refused.push({
            index,
            verb,
            param: k,
            value: v,
            reason: `Unknown parameter "${k}" for ${verb}.`,
          });
          continue;
        }
        const vRes = validateValue(v, activeOuterParams[k], k, verb, index, refused);
        if (vRes.ok) {
          outerCleanParams[k] = vRes.value;
        } else if (!vRes.alreadyRecorded) {
          refused.push({ index, verb, param: k, value: v, reason: vRes.reason });
        }
      }

      const inner = validateDirectives(rawParams.list, {
        scope: 'graph',
        graph: targetGraph,
        agent: outAgent ?? defaultAgentOpt,
        state: stateOpt,
      });

      for (const r of inner.refused) {
        const innerLabel = r.verb ? `${r.verb}${r.param ? '.' + r.param : ''}` : `list[${r.index}]`;
        refused.push({
          index,
          verb,
          param: r.param !== undefined ? `list[${r.index}].${r.param}` : `list[${r.index}]`,
          ...(r.value !== undefined ? { value: r.value } : {}),
          reason: `${targetGraph} (${innerLabel}): ${r.reason}`,
        });
      }

      if (inner.valid.length === 0) {
        if (inner.refused.length === 0) {
          refused.push({
            index,
            verb,
            reason: `No valid directives survived for graph "${targetGraph}".`,
          });
        }
        continue;
      }

      outerCleanParams.list = inner.valid;
      const reasonText =
        typeof d.why === 'string' && d.why.trim()
          ? d.why.trim()
          : (typeof d.reason === 'string' ? d.reason.trim() : '');
      const outDir = {};
      if (outAgent !== undefined) outDir.agent = outAgent;
      outDir.verb = verb;
      outDir.target = { graph: targetGraph };
      outDir.params = outerCleanParams;
      outDir.why = reasonText;
      outDir.reason = reasonText;
      valid.push(outDir);
      continue;
    }

    // 5. Validate target against verbSpec.targets.
    const targetCheck = validateTarget(d.target, verbSpec.targets, verb);
    if (!targetCheck.ok) {
      refused.push({ index, verb, value: d.target, reason: targetCheck.reason });
      continue;
    }
    const cleanTarget = targetCheck.value;

    // 5b. When live graph state carries a motif/cluster or land list, refuse unknown targets.
    if (isGraph && motifMatcher) {
      const stateMotifErr = checkTargetMotifsAgainstState(cleanTarget, verb, motifMatcher);
      if (stateMotifErr) {
        refused.push({ index, verb, value: cleanTarget, reason: stateMotifErr });
        continue;
      }
    }
    if (isGraph && landMatcher) {
      const stateLandErr = checkTargetLandsAgainstState(cleanTarget, verb, landMatcher);
      if (stateLandErr) {
        refused.push({ index, verb, value: cleanTarget, reason: stateLandErr });
        continue;
      }
    }

    // 6. Determine active param specs (verbSpec.params + byTargetField case).
    const activeParams = Object.assign({}, verbSpec.params || {});
    let requiresAnyParam = Boolean(verbSpec.requiresAnyParam);
    if (verbSpec.byTargetField && isPlainObject(cleanTarget)) {
      const fieldVal = cleanTarget[verbSpec.byTargetField.field];
      const cases = verbSpec.byTargetField.cases;
      const caseSpec =
        cases && typeof fieldVal === 'string' && Object.prototype.hasOwnProperty.call(cases, fieldVal)
          ? cases[fieldVal]
          : null;
      if (caseSpec) {
        Object.assign(activeParams, caseSpec.params || {});
        if (caseSpec.requiresAnyParam) requiresAnyParam = true;
      }
    }

    // 7. Validate each key in d.params.
    const rawParams = isPlainObject(d.params) ? Object.assign({}, d.params) : {};

    const incomingKeys = Object.keys(rawParams);
    const cleanParams = {};
    const refusedParamKeys = new Set();

    for (const k of incomingKeys) {
      const v = rawParams[k];
      if (!Object.prototype.hasOwnProperty.call(activeParams, k)) {
        refusedParamKeys.add(k);
        refused.push({
          index,
          verb,
          param: k,
          value: v,
          reason: `Unknown parameter "${k}" for ${verb}.`,
        });
        continue;
      }

      // Special shell check: theme.switch theme & light condition compatibility.
      if (isShell && verb === 'theme.switch' && k === 'theme') {
        if (typeof v !== 'string' || !vocab.themes || !vocab.themes[v]) {
          refusedParamKeys.add(k);
          refused.push({
            index,
            verb,
            param: k,
            value: v,
            reason: `Unknown theme "${v}". Available themes: ${Object.keys(vocab.themes || {}).join(', ')}.`,
          });
          continue;
        }
        cleanParams.theme = v;
        continue;
      }

      const vRes = validateValue(v, activeParams[k], k, verb, index, refused);
      if (vRes.ok) {
        cleanParams[k] = vRes.value;
      } else {
        refusedParamKeys.add(k);
        if (!vRes.alreadyRecorded) {
          refused.push({ index, verb, param: k, value: v, reason: vRes.reason });
        }
      }
    }

    // Cross-param check for theme.switch: ensure theme supports requested light condition.
    if (isShell && verb === 'theme.switch' && cleanParams.theme && cleanParams.light !== undefined) {
      const themeInfo = vocab.themes && vocab.themes[cleanParams.theme];
      const conds = (themeInfo && Array.isArray(themeInfo.conditions)) ? themeInfo.conditions : [];
      if (!conds.includes(cleanParams.light)) {
        refusedParamKeys.add('light');
        refused.push({
          index,
          verb,
          param: 'light',
          value: cleanParams.light,
          reason: `Theme "${cleanParams.theme}" does not support light condition "${cleanParams.light}". Supported: ${conds.join(', ')}.`,
        });
        delete cleanParams.light;
      }
    }

    // Special shell check for library.pull: require clear === true, non-empty query, or non-empty ids.
    if (isShell && verb === 'library.pull') {
      const hasClear = cleanParams.clear === true;
      const hasQuery = typeof cleanParams.query === 'string' && cleanParams.query.trim().length > 0;
      const hasIds = Array.isArray(cleanParams.ids) && cleanParams.ids.length > 0;
      if (!hasClear && !hasQuery && !hasIds) {
        if (refusedParamKeys.size === 0) {
          refused.push({
            index,
            verb,
            reason: 'library.pull requires params.clear === true, a non-empty string params.query, or non-empty params.ids.',
          });
        }
        continue;
      }
    }

    // 8. Check required params and prevent empty no-op directives when all params were removed.
    let missingRequired = false;
    for (const [pk, pSpec] of Object.entries(activeParams)) {
      // mustHold: it can be left out, but nothing is done instead when it is given and wrong.
      const needed = isPlainObject(pSpec) && (pSpec.required || (pSpec.mustHold && refusedParamKeys.has(pk)));
      if (needed && !(pk in cleanParams)) {
        missingRequired = true;
        if (!refusedParamKeys.has(pk)) {
          refused.push({
            index,
            verb,
            param: pk,
            reason: `Missing required parameter "${pk}" for ${verb}.`,
          });
        }
      }
    }
    if (missingRequired) continue;

    const cleanCount = Object.keys(cleanParams).length;
    const hasDefinedParams = Object.keys(activeParams).length > 0;
    if (cleanCount === 0 && (requiresAnyParam || (hasDefinedParams && incomingKeys.length > 0))) {
      if (refusedParamKeys.size === 0) {
        refused.push({
          index,
          verb,
          reason: `${verb} requires at least one valid parameter (${Object.keys(activeParams).join(', ')}).`,
        });
      }
      continue;
    }

    // 8b. Archive reference and span verification for page/library rearranging verbs.
    if (
      isShell &&
      (verb === 'passages.gather' ||
        verb === 'thread.follow' ||
        verb === 'page.fold' ||
        verb === 'library.group' ||
        verb === 'desk.set' ||
        verb === 'morning.compose' ||
        verb === 'draft.aim' ||
        (verb === 'library.pull' && Array.isArray(cleanParams.ids)))
    ) {
      const okSemantics = validateShellArchiveSemantics(verb, cleanParams, archiveIdx, index, refused, opts);
      if (!okSemantics) continue;
    }

    // 9. Keep clean directive.
    // Nothing says why on the morning page: what an agent gives as its reason is its own reading of what you wrote.
    const reasonText = verb === 'morning.compose' ? '' :
      typeof d.why === 'string' && d.why.trim()
        ? d.why.trim()
        : (typeof d.reason === 'string' ? d.reason.trim() : '');
    const outDir = {};
    if (outAgent !== undefined) outDir.agent = outAgent;
    outDir.verb = verb;
    outDir.target = cleanTarget;
    outDir.params = cleanParams;
    outDir.why = reasonText;
    outDir.reason = reasonText;
    valid.push(outDir);
  }

  return {
    ok: refused.length === 0,
    valid,
    refused,
  };
}
