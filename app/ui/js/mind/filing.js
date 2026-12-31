import { api } from '../archive.js';
import { h } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { toast } from '../pieces.js';

export const filing = params => api('GET', '/api/notes/filing?' + new URLSearchParams(params));

export function folderWord(folder, path, change, { beside, fresh } = {}) {
  const word = h('button', { type: 'button', class: 'ns-folder', hidden: true, 'aria-haspopup': 'menu', onclick: async () => {
    try {
      const { root, folders } = await filing({ folder: folder(), choices: 1, path: path() || '' });
      if (root && folders?.length) {
        if (word.isConnected) openMenu(word, [root, ...folders].map(f => ({
          label: f === root ? root : f.slice(root.length + 1).replaceAll('/', ' › '),
          on: f === folder(), act: () => { if (f !== folder()) change(f); },
        })), { label: 'Move to' });
        return;
      }
      const { allFolders = [] } = await api('GET', '/api/notes/tree?folder=&allFolders=1');
      const choices = ['', ...allFolders];
      if (choices.length <= 1) return toast('No other folder is open.');
      if (word.isConnected) openMenu(word, choices.map(f => ({
        label: f ? f.replaceAll('/', ' › ') : 'Notes',
        on: f === (folder() || ''),
        act: () => { if (f !== (folder() || '')) change(f); },
      })), { label: 'Move to' });
    } catch { toast('The folders could not be read.'); }
  } });
  const draw = (accent = false) => {
    word.hidden = !folder();
    word.classList.toggle('placed', accent);
    word.title = folder().replaceAll('/', ' › ');
    word.setAttribute('aria-label', 'Folder, ' + word.title);
    word.replaceChildren(h('span', null, folder().split('/').at(-1)), ...(beside ? [arrow()] : []));
  };
  if (fresh && folder()) draw(false);
  if (folder()) filing({ folder: folder(), path: path() || ''}).then(({ root }) => { if (root) draw(fresh); }).catch(() => {});
  return { word, draw };
}
