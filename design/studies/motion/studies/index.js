import passageNode from './01-passage-node.js';
import summons from './02-summons.js';
import answer from './03-answer.js';
import residue from './04-residue.js';
import discovery from './05-discovery.js';
import opening from './06-opening.js';
import advancing from './07-advancing.js';
import hyperfocus from './08-hyperfocus.js';
import provenance from './09-provenance.js';
import strata from './10-strata.js';
import semanticZoom from './11-semantic-zoom.js';
import annotation from './12-annotation.js';

export const STUDIES = [passageNode, summons, answer, residue, discovery, opening, advancing, hyperfocus, provenance, strata, semanticZoom, annotation];

// One sentence per study, for the gallery and meta.json (the full answer lives on each study).
const SHORT = {
  'passage-node': 'The selected glyphs fly as one rigid word-shape to become the node’s label, while the graph opens as an iris around them and the page only dims.',
  summons: 'Each agent arrives in its own temperament: Claude reads at reading pace on a critical spring, Codex measures in quantised steps, and Antigravity swings distant things in on a loose spring.',
  answer: 'Decide the layout before the ink arrives and never show a half-made word; marks-then-letters lets the reveal run at reading pace however bursty the stream.',
  residue: 'A copy of the answer flies into Claude’s memory as two slips, and the answer on the page folds into a gloss of under forty words.',
  discovery: 'Three distant quotations brighten in phase and then tighten into one dated line, which keeping stiffens, contesting kinks and dismissing lets go slack.',
  opening: 'Something the shelf already has becomes something the page needs: the spine’s edge becomes the margin, the title becomes the first line, or the gap becomes the page.',
  advancing: 'Every advance gives the eye one thing to follow and lands it on the first unread word.',
  hyperfocus: 'The world recedes from the outside in within 170 ms of the first key, and after a 1.2 s grace it returns from the inside out, more slowly than it left.',
  provenance: 'Holding Alt leaves the book’s text still and sorts every other word into its owner’s column, and letting go recombines the page faster than it came apart.',
  strata: 'Years lie as strata; the column compresses with the speed of the dive and splits along a fissure where the dated entry surfaces.',
  'semantic-zoom': 'Labels never scale with the camera: each scale owns its own place and fade window, and the windows overlap so that names hand over rather than pop.',
  annotation: 'The selection condenses to an underline, then an anchor, a leader and a typed note, while the margin makes room on critically damped springs.',
};
STUDIES.forEach((s) => (s.short = SHORT[s.id]));
