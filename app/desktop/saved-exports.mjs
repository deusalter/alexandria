import path from 'node:path';

// Only Chromium supplies the path. The page can ask about an opaque URL it
// made for a download, even after it has released the bytes of that blob.
export function savedExports(showItem) {
  const downloads = new WeakMap();
  function observe(win, origin) {
    const sender = win.webContents, session = sender.session, files = new Map();
    downloads.set(sender, files);
    function started(_event, item, owner) {
      if (owner !== sender) return;
      const url = item.getURL();
      if (!url.startsWith('blob:' + origin + '/')) return;
      item.once('done', (_event, state) => {
        if (!downloads.has(sender) || sender.isDestroyed()) return;
        const file = state === 'completed' && item.getSavePath();
        if (file) {
          files.set(url, file);
          if (files.size > 24) files.delete(files.keys().next().value);
        }
        sender.send('desktop:export-finished', url, file ? path.basename(file) : null);
      });
    }
    session.on('will-download', started);
    win.once('closed', () => {
      session.removeListener('will-download', started);
      downloads.delete(sender);
    });
  }
  function reveal(event, url) {
    const file = downloads.get(event.sender)?.get(url);
    if (!file || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
    showItem(file);
    return true;
  }
  return { observe, reveal };
}
