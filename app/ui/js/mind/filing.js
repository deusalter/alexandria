import { api } from '../archive.js';
import { h } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { toast } from '../pieces.js';

export const filing = params => api('GET', '/api/notes/filing?' + new URLSearchParams(params));

export function folderWord(folder, path, change, { beside, fresh, onOpenBar } = {}) {
  let hasFiling = false;
  const word = h('button', { type: 'button', class: 'ns-folder', hidden: true, onclick: async () => {
    try {
      const curFolder = folder();
      if (!curFolder) return;
      if (!hasFiling && !beside && onOpenBar) {
        const { root, folders } = await filing({ folder: curFolder, choices: 1, path: path() || '' }).catch(() => ({}));
        if (root && folders?.length) {
          hasFiling = true;
          word.setAttribute('aria-haspopup', 'menu');
          if (word.isConnected) openMenu(word, [root, ...folders].map(f => ({
            label: f === root ? root : f.slice(root.length + 1).replaceAll('/', ' › '),
            on: f === curFolder, act: () => { if (f !== curFolder) change(f); },
          })), { label: 'Move to' });
          return;
        }
        onOpenBar(curFolder);
        return;
      }
      const { root, folders } = await filing({ folder: curFolder, choices: 1, path: path() || '' });
      if (root && folders?.length) {
        if (word.isConnected) openMenu(word, [root, ...folders].map(f => ({
          label: f === root ? root : f.slice(root.length + 1).replaceAll('/', ' › '),
          on: f === curFolder, act: () => { if (f !== curFolder) change(f); },
        })), { label: 'Move to' });
        return;
      }
      const { allFolders = [] } = await api('GET', '/api/notes/tree?folder=&allFolders=1');
      const choices = ['', ...allFolders];
      if (choices.length <= 1) return toast('No other folder is open.');
      if (word.isConnected) openMenu(word, choices.map(f => ({
        label: f ? f.replaceAll('/', ' › ') : 'Notes',
        on: f === (curFolder || ''),
        act: () => { if (f !== (curFolder || '')) change(f); },
      })), { label: 'Move to' });
    } catch { toast('The folders could not be read.'); }
  } });
  const draw = (accent = false) => {
    const f = folder();
    word.hidden = !f;
    if (!f) return;
    word.classList.toggle('placed', accent);
    word.title = f.replaceAll('/', ' › ');
    word.setAttribute('aria-label', 'Folder, ' + word.title);
    if (hasFiling || beside) word.setAttribute('aria-haspopup', 'menu');
    else word.removeAttribute('aria-haspopup');
    word.replaceChildren(h('span', null, f.split('/').at(-1)), ...(beside ? [arrow()] : []));
  };
  if (folder() && (!beside || fresh)) draw(false);
  if (folder()) filing({ folder: folder(), path: path() || '' }).then(({ root }) => {
    if (root) {
      hasFiling = true;
      draw(fresh);
    }
  }).catch(() => {});
  return { word, draw };
}
