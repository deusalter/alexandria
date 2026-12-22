// early.js — the canvas and its programs, begun as soon as the canvas is there, while the archive is still on its way
// (index.html loads this right after the canvas; main.js waits for the programs when it has laid out the sky).
import * as S from './shaders.js';
import { beginPrograms } from '../../programs.js';

const context = document
  .getElementById('gl')
  .getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
/** Null where the browser cannot draw it. */
export const gl = context && context.getExtension('EXT_color_buffer_float') ? context : null;
if (gl) gl.getExtension('OES_texture_float_linear');
export const programs =
  gl &&
  beginPrograms(gl, {
    star: [S.STAR_VS, S.STAR_FS],
    edge: [S.EDGE_VS, S.EDGE_FS],
    line: [S.LINE_VS, S.LINE_FS],
    fig: [S.FIG_VS, S.FIG_FS],
    comet: [S.COMET_VS, S.COMET_FS],
    splat: [S.SPLAT_VS, S.SPLAT_FS],
    down: [S.FS_VS, S.DOWN_FS],
    up: [S.FS_VS, S.UP_FS],
    comp: [S.FS_VS, S.COMP_FS],
  });
