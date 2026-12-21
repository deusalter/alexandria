// DISPERSION — the band, the voices, the grounds. Values in OKLCH; hex derived.
import { oklch, contrast } from './color.js';

// The five voices. `hue` is the band; `process` is how the machine quantises light.
export const VOICES = {
  book:        { id: 'book',        label: 'the book',    hue: null, process: 'type' },
  human:       { id: 'human',       label: 'Ines',        hue: 33,   process: 'continuous', sigil: 'solid' },
  claude:      { id: 'claude',      label: 'Claude Code', hue: 243,  process: 'diffusion',  handle: '@claude' },
  codex:       { id: 'codex',       label: 'Codex',       hue: 148,  process: 'ordered',    handle: '@codex' },
  antigravity: { id: 'antigravity', label: 'Antigravity', hue: 338,  process: 'reaction',   handle: '@antigravity' },
  correspondent:{ id: 'correspondent', label: 'a letter', hue: 70,  process: 'halftone' },
};
export const AGENTS = ['claude', 'codex', 'antigravity'];

// Grounds: the eight positions of the band, each with a day and a night light.
// `ink` is body ink for that ground; text contrast is checked in lab/contrast.mjs.
const G = (L, C, h) => oklch(L, C, h);
// Each position on the band: route, label, and its light by day and by night.
export const BAND = [
  { id: 'library',      route: 'library',      key: '1', label: 'Library',     day: { ground: G(0.19, 0.03, 280), ink: G(0.93, 0.02, 95) } },
  { id: 'human-memory', route: 'human-memory', key: '2', label: 'Memory',      day: { ground: G(0.36, 0.125, 31), ink: G(0.95, 0.03, 70) }, night: { ground: G(0.26, 0.095, 28), ink: G(0.9, 0.035, 65) } },
  { id: 'studio',       route: 'studio',       key: '3', label: 'Studio',      day: { ground: G(0.885, 0.085, 52), ink: G(0.25, 0.05, 30) },  night: { ground: G(0.235, 0.085, 22), ink: G(0.88, 0.055, 55) } },
  { id: 'reader',       route: 'reader',       key: '4', label: 'Reader',      day: { ground: G(0.905, 0.125, 98), ink: G(0.255, 0.05, 285) }, night: { ground: G(0.25, 0.135, 280), ink: G(0.895, 0.05, 95) } },
  { id: 'summon',       route: 'summon',       key: '5', label: 'Summon',      day: { ground: G(0.905, 0.125, 98), ink: G(0.255, 0.05, 285) }, night: { ground: G(0.25, 0.135, 280), ink: G(0.895, 0.05, 95) } },
  { id: 'codex',        route: 'agent-memory/codex',       key: '6', label: 'Codex',       day: { ground: G(0.86, 0.15, 148), ink: G(0.24, 0.05, 160) } },
  { id: 'claude',       route: 'agent-memory/claude',      key: '', label: 'Claude',      day: { ground: G(0.84, 0.1, 235),  ink: G(0.24, 0.05, 260) } },
  { id: 'antigravity',  route: 'agent-memory/antigravity', key: '', label: 'Antigravity', day: { ground: G(0.82, 0.12, 338), ink: G(0.24, 0.05, 330) } },
  { id: 'discovery',    route: 'discovery',    key: '7', label: 'Discovery',   day: { ground: G(0.16, 0.015, 280), ink: G(0.94, 0.01, 95) } },
  { id: 'graph',        route: 'graph',        key: '8', label: 'Graph',       day: { ground: G(0.17, 0.1, 282),  ink: G(0.92, 0.03, 95) } },
];
export const bandById = id => BAND.find(b => b.id === id);

// Voice colours, per kind of ground. `text` = for short glosses/labels on that ground (≥ 4.5:1),
// `iso` = the same hue at the ground's lightness (isoluminant: a hue shift with no luminance edge),
// `full` = the most saturated version available (marks, sigils, band).
export function voiceInk(voice, ground) {
  const v = VOICES[voice]; if (!v || v.hue == null) return null;
  const dark = ground.L < 0.6;
  // pick the lightness that gives >= 5:1 against the ground, as saturated as gamut allows
  let L = dark ? 0.78 : 0.47, best = null;
  for (let i = 0; i < 40; i++) {
    const c = oklch(L, 0.3, v.hue);
    if (contrast(c, ground) >= (dark ? 6 : 5.2)) { best = c; break; }
    L += dark ? 0.01 : -0.01;
  }
  return best || oklch(L, 0.3, v.hue);
}
export function voiceIso(voice, ground, cmax = 0.3) {
  const v = VOICES[voice]; if (!v || v.hue == null) return ground;
  return oklch(ground.L, cmax, v.hue);
}
export function voiceFull(voice) {
  const v = VOICES[voice];
  const L = { human: 0.63, claude: 0.6, codex: 0.68, antigravity: 0.6, correspondent: 0.8 }[voice] ?? 0.6;
  return oklch(L, 0.35, v.hue);
}
