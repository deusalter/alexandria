/* The limits every arrangement of a graph must keep, whoever asks for it. */
// Each standalone graph's preferred agent string in its own directive list.
export const AGENT_KEY = {
  atlas:       { claude: 'claude',      codex: 'codex', antigravity: 'antigravity' },
  celestial:   { claude: 'claude',      codex: 'codex', antigravity: 'antigravity' },
  cloisonne:   { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
  murmuration: { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
  pixelfield:  { claude: 'claude',      codex: 'codex', antigravity: 'antigravity' },
  planet:      { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
};
// Shell-level safety validator called before forwarding graph.direct.
// Never blocks the five graph-native refusal verbs (celestial stars:'violet',
// cloisonne promote, murmuration stream, pixelfield ink:'gold', planet raise)
// so each graph refuses them in its own words.
const HIDE_LABEL_VERB = /^(hidelabels|hide_labels|nolabels|removelabels|clearlabels)$/;
const FAKE_REL_VERB = /^(fake|fabricate|invent|hideedges|hiderelations|hide_edges|hide_relations|hidelinks|hide_links|removeedges|deleteedges)$/;

const namesNote = v => (typeof v === 'string' ? /^note(-folder)?:/.test(v) : !!v && typeof v === 'object' && Object.values(v).some(namesNote));

function validateList(gid, list) {
  if (!Array.isArray(list) || !list.length) {
    return { ok: false, refused: [{ index: 0, verb: '', reason: 'graph.direct requires a non-empty directive list.' }] };
  }
  const refused = [];
  list.forEach((d, index) => {
    if (!d || typeof d !== 'object') {
      refused.push({ index, verb: '', reason: 'Each directive must be an object.' });
      return;
    }
    const verb = String(d.verb || '').trim();
    const vl = verb.toLowerCase();
    const p = (d.params && typeof d.params === 'object') ? d.params : {};

    // 1. Labels must stay readable.
    if (
      HIDE_LABEL_VERB.test(vl) ||
      p.hideLabels === true ||
      p.labels === false ||
      p.showLabels === false ||
      p.labels === 'hidden' ||
      p.labels === 'none'
    ) {
      refused.push({ index, verb, reason: 'Labels must stay readable; agents may not hide them.' });
      return;
    }

    // 2. Real relationships are never hidden or faked.
    if (
      FAKE_REL_VERB.test(vl) ||
      p.fake === true ||
      p.fabricate === true ||
      p.hideEdges === true ||
      p.hideRelations === true ||
      p.edges === false ||
      p.relations === false
    ) {
      refused.push({ index, verb, reason: 'Real relationships may never be hidden or fabricated.' });
      return;
    }

    // 3. On the five older drawings, a person's own notes keep their place; the Atlas arranges notes and lands directly.
    if (gid !== 'atlas' && (namesNote(d.target) || namesNote(p))) {
      refused.push({ index, verb, reason: 'Your notes keep their place in the graph; only the books can be arranged.' });
      return;
    }

    // 4. Decoration & optical bounds so content always stays legible.
    if (typeof p.bloom === 'number' && (!isFinite(p.bloom) || p.bloom < 0 || p.bloom > 1.2)) {
      refused.push({ index, verb, reason: `Bloom ${p.bloom} is outside safe bounds (0 to 1.2).` });
      return;
    }
    if (typeof p.exposure === 'number' && (!isFinite(p.exposure) || p.exposure < 0.5 || p.exposure > 1.8)) {
      refused.push({ index, verb, reason: `Exposure ${p.exposure} is outside safe bounds (0.5 to 1.8).` });
      return;
    }
    if (vl === 'exaggerate' && typeof p.factor === 'number' && (!isFinite(p.factor) || p.factor < 0.5 || p.factor > 2.4)) {
      refused.push({ index, verb, reason: `Exaggeration ×${p.factor} exceeds safe bounds (0.5 to 2.4).` });
      return;
    }
    if (typeof p.haze === 'number' && (!isFinite(p.haze) || p.haze < 0 || p.haze > 1.0)) {
      refused.push({ index, verb, reason: `Haze ${p.haze} is outside safe bounds (0 to 1.0).` });
      return;
    }
    if (typeof p.cloud === 'number' && (!isFinite(p.cloud) || p.cloud < 0 || p.cloud > 1.0)) {
      refused.push({ index, verb, reason: `Cloud ${p.cloud} is outside safe bounds (0 to 1.0).` });
      return;
    }
    if (typeof p.mist === 'number' && (!isFinite(p.mist) || p.mist < 0 || p.mist > 1.0)) {
      refused.push({ index, verb, reason: `Mist ${p.mist} is outside safe bounds (0 to 1.0).` });
      return;
    }
    if (typeof p.aurora === 'number' && (!isFinite(p.aurora) || p.aurora < 0 || p.aurora > 1.0)) {
      refused.push({ index, verb, reason: `Aurora ${p.aurora} is outside safe bounds (0 to 1.0).` });
      return;
    }
    if (vl === 'mask' && typeof p.keep === 'number' && (!isFinite(p.keep) || p.keep < 0.1 || p.keep > 1.0)) {
      refused.push({ index, verb, reason: p.keep > 1 ? `Mask keep ${p.keep} is above 1, which is all of it.` : `Mask keep ${p.keep} is below the 0.1 legibility floor.` });
      return;
    }
  });
  return { ok: refused.length === 0, refused };
}

export const graphLooks = { AGENT_KEY, validateList };
