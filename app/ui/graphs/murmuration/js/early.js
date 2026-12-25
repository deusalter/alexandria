// early.js — the canvas and its programs, begun as soon as the canvas is there, while the archive is still on its way
// (index.html loads this right after the canvas; main.js waits for the programs when the flocks are laid out).
import * as SH from './shaders.js';
import { beginPrograms } from '../../programs.js';

const context = document
  .getElementById('gl')
  .getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
/** Null where the browser cannot draw it. */
export const gl = context && context.getExtension('EXT_color_buffer_float') ? context : null;
export const programs =
  gl &&
  beginPrograms(gl, {
    sim: [SH.TRI_VS, SH.SIM_FS],
    flight: [SH.TRI_VS, SH.FLIGHT_FS],
    bird: [SH.BIRD_VS, SH.BIRD_FS],
    edge: [SH.EDGE_VS, SH.EDGE_FS],
    bundle: [SH.BUNDLE_VS, SH.BUNDLE_FS],
    sky: [SH.TRI_VS, SH.SKY_FS],
    composite: [SH.TRI_VS, SH.COMPOSITE_FS],
  });
