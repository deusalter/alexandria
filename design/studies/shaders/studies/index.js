// studies/index.js — the catalogue, in wall order.
import paper from './paper.js';
import vellum from './vellum.js';
import chart from './chart.js';
import caustics from './caustics.js';
import nebula from './nebula.js';
import ink from './ink.js';
import impression from './impression.js';
import engraving from './engraving.js';
import rubbing from './rubbing.js';
import goldleaf from './goldleaf.js';
import cyanotype from './cyanotype.js';
import riso from './riso.js';
import dither from './dither.js';
import signatures from './signatures.js';
import moire from './moire.js';
import derez from './derez.js';
import marbling from './marbling.js';
import watercolour from './watercolour.js';
import reaction from './reaction.js';
import physarum from './physarum.js';
import bioluminescence from './bioluminescence.js';
import radiolarian from './radiolarian.js';

export const groups = [
  { name: 'Grounds', short: 'ground', gloss: 'what the page, the sea and the night are made of' },
  { name: 'Impressions', short: 'mark', gloss: 'how a voice meets the surface' },
  { name: 'Screens', short: 'screen', gloss: 'the quantised regime: provenance, confidence, forgetting' },
  { name: 'Living margins', short: 'living', gloss: 'simulations that grow, glow and settle' },
];
export const studies = [
  paper, vellum, chart, caustics, nebula,
  ink, impression, engraving, rubbing, goldleaf, cyanotype, riso,
  dither, signatures, moire, derez,
  marbling, watercolour, reaction, physarum, bioluminescence, radiolarian,
];
export const byId = Object.fromEntries(studies.map((s) => [s.id, s]));
