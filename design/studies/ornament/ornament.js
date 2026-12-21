// ornament.js — the registry. One import gives every engine.
//
//   <script src="/design/shared/corpus.all.js"></script>
//   <script type="module">
//     import { draw } from '/design/studies/ornament/ornament.js';
//     draw('radiolaria', document.querySelector('#mark'), 'w-moby-dick', { ground: 'dark', size: 240 });
//   </script>
//
// draw(engineId, target, data, options)
//   target   an <svg>, a <canvas> (or its 2D context), any other element (an <svg> is put inside it),
//            or null to get a standalone SVG string back
//   data     a corpus id (resolved through the engine's own adapter) or a plain data object
//   options  { ground: 'light'|'dark', weight: 1, seed: 0, size: <rendered px, for level of detail>,
//              background: false, style: <engine style>, …engine options }
import * as radiolaria from './engines/radiolaria.js';
import * as siphonophore from './engines/siphonophore.js';
import * as constellation from './engines/constellation.js';
import * as vine from './engines/vine.js';
import * as asemic from './engines/asemic.js';
import * as sigil from './engines/sigil.js';
import * as volvelle from './engines/volvelle.js';
import * as fleuron from './engines/fleuron.js';
import * as chart from './engines/chart.js';
import * as hatching from './engines/hatching.js';
import * as manicule from './engines/manicule.js';
import * as neuron from './engines/neuron.js';
import * as strata from './engines/strata.js';

export const engines = { radiolaria, siphonophore, constellation, vine, asemic, sigil, volvelle, fleuron, chart, hatching, manicule, neuron, strata };
export const order = Object.keys(engines);

export function resolve(id, data) {
  const e = engines[id];
  if (!e) throw new Error('ornament: no engine "' + id + '"');
  return typeof data === 'string' ? e.meta.data(globalThis.ALEXANDRIA, data) : data;
}
export function draw(id, target, data, options) {
  return engines[id].draw(target, resolve(id, data), options);
}
export function svg(id, data, options) { return draw(id, null, data, options); }
export * as core from './lib/core.js';
