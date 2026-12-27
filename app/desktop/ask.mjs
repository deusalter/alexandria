/* The questions Alexandria asks (writing not saved, an update, a file that would not open) are drawn by the page, in its theme,
   while a page is there and answers. The system draws them when it cannot: before the window, after a crash, or when the page
   says nothing within `wait`. The old way is always handed in, as what to fall back on. One question stands at a time. */

export function createAsker({ wait = 1500, beat = 2000 } = {}) {
  let page = null, asking = null, line = Promise.resolve(), last = 0;
  const coming = new Set(); // who waits for a page that may be about to say that it draws

  const inTime = (promise) => new Promise((done) => {
    const late = setTimeout(() => done(false), wait);
    promise.then(() => { clearTimeout(late); done(true); }, () => { clearTimeout(late); done(false); });
  });
  const ready = (wc) => inTime(page === wc ? Promise.resolve() : new Promise((done) => {
    const see = (now) => { if (now === wc) { coming.delete(see); done(); } };
    coming.add(see);
    setTimeout(() => coming.delete(see), wait);
  }));

  async function one(win, q, system, bring) {
    const wc = win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null;
    if (!wc || !(await ready(wc))) return system();
    const buttons = q.buttons?.length ? q.buttons : ['OK'], cancel = q.cancelId ?? 0, id = ++last;
    bring?.(win); // a question in a window that is put away is a question nobody sees
    return new Promise((resolve) => {
      let first = null, heart = null, beating = false;
      const end = (result) => {
        if (asking?.id !== id) return;
        asking = null;
        clearTimeout(first);
        clearInterval(heart);
        resolve(result());
      };
      const silent = () => {
        try { wc.send('desktop:question', { id, withdraw: true }); } catch { /* it is gone */ }
        end(system);
      };
      asking = {
        id,
        wc,
        shown: () => {
          clearTimeout(first);
          clearInterval(heart);
          heart = setInterval(async () => { // the person may take their time; the page may not stop answering
            if (beating) return;
            beating = true;
            const here = await inTime(wc.executeJavaScript('0'));
            beating = false;
            if (!here && asking?.id === id) silent();
          }, beat);
        },
        answered: (response) => end(() => (Number.isInteger(response) && response >= 0 && response < buttons.length ? response : cancel)),
        replaced: () => end(() => cancel), // another page stands there now, or none: nothing is done by itself
      };
      first = setTimeout(silent, wait);
      try {
        const { type, title, message, detail, defaultId = 0 } = q;
        wc.send('desktop:question', { id, type, title, message, detail, buttons, defaultId, cancelId: cancel });
      } catch {
        silent();
      }
    });
  }

  return {
    draws(wc) { page = wc; for (const see of [...coming]) see(wc); },
    /** The page is another now, or gone. */
    left(wc) { if (page === wc) page = null; if (asking?.wc === wc) asking.replaced(); },
    drawsFor: (wc) => page === wc,
    shown(wc, id) { if (asking?.wc === wc && asking.id === id) asking.shown(); },
    answered(wc, id, response) { if (asking?.wc === wc && asking.id === id) asking.answered(response); },
    /** A question stands in the page now. */
    get standing() { return Boolean(asking); },
    /** Resolves with the place of the button that was chosen, as dialog.showMessageBoxSync counts them. */
    ask(win, q, system, { bring } = {}) {
      if (!win) return Promise.resolve().then(system); // a window whose page never draws keeps nobody waiting
      const run = line.then(() => one(win, q, system, bring));
      line = run.catch(() => {});
      return run;
    },
  };
}
