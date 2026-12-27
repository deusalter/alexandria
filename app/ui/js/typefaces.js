// Only the family chosen travels with an archive. For a private face this is an opaque device key.
import { emit } from './bus.js';

export const families = ['EB Garamond', 'Source Serif 4', 'Literata', 'Alegreya', 'Source Sans 3', 'Courier Prime', 'Atkinson Hyperlegible', 'OpenDyslexic'];
export const voices = { reading: 'Reading', writing: 'Writing', interface: 'Names and buttons' };
export const easier = name => name === 'Atkinson Hyperlegible' || name === 'OpenDyslexic';
export const own = id => typeof id === 'string' && /^local:[a-f0-9-]{36}$/.test(id);
const privateFaces = new Map();
// Heights of a lowercase x per 1000 units. Give the chosen cuts their own metrics,
// leaving the very same files alone when a theme uses them in its drawings.
const heights = [406.25, 453.125, 515.625, 468.75, 500, 453.125, 500, 562.5];
let cuts;
function adjusted(name) {
  const sheet = document.querySelector('link[href$="fonts/fonts.css"]')?.sheet;
  if (!sheet) return '"' + name + '"';
  cuts ||= [...sheet.cssRules].filter(rule => rule instanceof CSSFontFaceRule);
  const alias = 'Page ' + name;
  const matches = cuts.filter(r => r.style.getPropertyValue('font-family').replace(/["']/g, '') === name);
  if (!matches.length) return '"' + name + '"';
  for (const rule of matches) {
    const index = sheet.insertRule(rule.cssText, sheet.cssRules.length), style = sheet.cssRules[index].style;
    style.setProperty('font-family', '"' + alias + '"');
    style.setProperty('size-adjust', 47000 / heights[families.indexOf(name)] + '%');
  }
  return '"' + alias + '"';
}
const aliases = new Map();
let tune = {};
export function chosenFace(store, voice, book) {
  const special = book && store.get('face.book.' + book, null);
  const value = special ?? tune[voice] ?? store.get('face.' + voice, '');
  return families.includes(value) || own(value) ? value : '';
}
export const titleOf = id => privateFaces.get(id)?.name || (families.includes(id) ? id : 'As the theme');
export function family(id) {
  if (families.includes(id)) {
    if (!aliases.has(id)) aliases.set(id, adjusted(id));
    return aliases.get(id);
  }
  return privateFaces.get(id)?.family || '';
}
export function resolveFace(id, ready) {
  if (!own(id) || privateFaces.has(id)) return;
  import('./private-face.js').then(async m => {
    const face = await m.restore(id.slice(6));
    if (face) { privateFaces.set(id, face); ready(); }
  }).catch(() => {}); // The other computer might not have it.
}
export function choose(store, voice, book, id, face) {
  if (face) privateFaces.set(id, face);
  store.set(book ? 'face.book.' + book : 'face.' + voice, id);
  if (!book && tune[voice] != null) emit('face:chosen', voice);
  if (voice === 'interface') names(store);
}

let applied;
export function names(store, next = tune, preview, local) {
  tune = next;
  const id = preview ?? chosenFace(store, 'interface');
  applied = id;
  resolveFace(id, () => { if (applied === id) names(store); });
  const face = local || family(id);
  for (const kind of ['label', 'display']) {
    if (face) document.body.style.setProperty('--f-' + kind, face + ', var(--theme-' + kind + ')');
    else document.body.style.removeProperty('--f-' + kind);
  }
  emit('face:bar');
}
