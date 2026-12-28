/**
 * The top edge of a window on Windows. There is no title bar and no row of menus: the page runs up to the edge, its own
 * bar moves the window, and the three buttons of the window stand at the end of that bar, on its ground and in its ink.
 * What the menus hold keeps its keys, and has its place in the page or under the right mouse button.
 */
const CLEAR = '#00000000';
const DAY = '#2b2620', NIGHT = '#d9d2c4';
export const OWN_EDGE = process.platform === 'win32';

const HEX = /^#[0-9a-f]{6}$/i;
/** Where the buttons stand and what they are drawn with. height: of the bar, in the window's own measure. */
export function buttonsOf({ night = false, ink = '', height = 0 } = {}) {
  return { color: CLEAR, symbolColor: HEX.test(ink) ? ink : night ? NIGHT : DAY, height: Math.round(Math.min(Math.max(Number(height) || 40, 28), 120)) };
}

/** What a window is made with, to have such an edge. */
export const edgeOptions = (given) => (OWN_EDGE ? { titleBarStyle: 'hidden', titleBarOverlay: buttonsOf(given) } : { autoHideMenuBar: true });

const drawn = new WeakMap(), looking = new WeakMap();
/** Draws the buttons of a window anew, when something about them has changed. Without an ink they stand on a picture (the Graph in the whole
    window): then it is looked at what is under them, now and when it has been drawn. */
export function drawButtons(win, given) {
  if (!OWN_EDGE || !win || win.isDestroyed()) return;
  clearTimeout(looking.get(win));
  if (given.ink === '') {
    const look = async (again) => {
      const night = await darkUnder(win).catch(() => null);
      if (win.isDestroyed() || looking.get(win) !== mine) return;
      if (night !== null) draw(win, { ...given, night });
      if (again) looking.set(win, (mine = setTimeout(look, again)));
    };
    let mine = setTimeout(look, 250, 1500);
    looking.set(win, mine);
    return;
  }
  looking.delete(win);
  draw(win, given);
}
/** Whether what the page shows where the buttons are is dark. */
async function darkUnder(win) {
  const { width } = win.getContentBounds(), shot = (await win.webContents.capturePage({ x: Math.max(0, width - 138), y: 0, width: 138, height: 40 })).resize({ width: 8, height: 4 }).toBitmap();
  let sum = 0;
  for (let i = 0; i < shot.length; i += 4) sum += 0.114 * shot[i] + 0.587 * shot[i + 1] + 0.299 * shot[i + 2];
  return shot.length ? sum / (shot.length / 4) < 128 : null;
}
function draw(win, given) {
  const next = buttonsOf(given), same = JSON.stringify(next);
  if (drawn.get(win) === same) return;
  try { win.setTitleBarOverlay(next); drawn.set(win, same); } catch { /* a window without them */ }
}

/** The bar moves the window, and nothing in it stands under the buttons (--desktop-right: how far they reach in). While you read on, the bar
    is out of the way and has to feel the pointer that reaches for it: then it does not move the window. */
export const TOP_EDGE_CSS = `
html.desktop-win:not([data-nav="left"]) #head {
  -webkit-app-region: drag;
  padding-right: max(var(--edge), calc(var(--desktop-right, 0px) + var(--s-4)));
}
html.desktop-win[data-nav="left"] #head {
  -webkit-app-region: drag;
}
html.desktop-win[data-nav="left"] #win-drag {
  pointer-events: auto;
  -webkit-app-region: drag;
}
html.desktop-win[data-nav="left"] #head :is(a, button, input, select, textarea, [role="button"], [role="option"], [role="tab"], [tabindex], #rail-here),
html.desktop-win:not([data-nav="left"]) #head :is(a, button, input, [role="button"], [tabindex]),
html.desktop-win :is(body.quiet, body.chrome-quiet, body.graph-wide) #head,
html.desktop-win:is(.desktop-focus-mode, .desktop-fullscreen) :is(#head, #win-drag),
html.desktop-win :is(body.graph-wide, body.only-page) #win-drag,
html.desktop-win :is(#finder, dialog, [popover], .menu-list) {
  -webkit-app-region: no-drag;
}
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) .lib-lead,
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) .sh-head,
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) .tb-head,
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) .cd-head,
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) .bs-head {
  padding-right: max(var(--edge), calc(var(--desktop-right, 0px) + var(--s-4)));
}
html.desktop-win[data-nav="left"]:not(.desktop-fullscreen) #hand {
  padding-top: calc(var(--s-4) + 36px);
}
html.desktop-win #finder .fi-field { margin-right: max(var(--edge), calc(var(--desktop-right, 0px) + var(--s-4))); }
`;
