/* Dropping or pasting a picture into a note saves it beside the note and writes its embed into the page. */
import { api } from '../archive.js';
import { toast } from '../pieces.js';
import { ask, fileName } from './folders.js';

const PICTURE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
};

const pad2 = n => String(n).padStart(2, '0');
function pastedStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

export function isPictureFile(file) {
  if (!file) return false;
  const mime = String(file.type || '').toLowerCase();
  if (MIME_EXT[mime]) return true;
  return PICTURE_EXT.test(String(file.name || ''));
}

function nameParts(file) {
  const rawName = String(file.name || '');
  const extMatch = PICTURE_EXT.exec(rawName);
  const ext = (extMatch ? extMatch[0].toLowerCase() : MIME_EXT[String(file.type || '').toLowerCase()]) || '.png';
  const stemRaw = extMatch ? rawName.slice(0, -extMatch[0].length) : rawName.replace(/\.[^.]+$/, '');
  if (!stemRaw.trim() || /^image$/i.test(stemRaw.trim())) {
    return { base: `Pasted image ${pastedStamp()}`, ext };
  }
  const clean = fileName(stemRaw).slice(0, 80).trim() || 'Picture';
  return { base: clean, ext };
}

async function uploadPicture(file, folder) {
  const { base, ext } = nameParts(file);
  const contentType = file.type || 'application/octet-stream';
  const send = async relPath => {
    const res = await api('POST', '/api/notes/attachment?path=' + encodeURIComponent(relPath), file, {
      raw: true,
      headers: { 'Content-Type': contentType },
    });
    return res.note;
  };
  for (let i = 1; i <= 99; i++) {
    const name = i === 1 ? base + ext : `${base} ${i}${ext}`;
    const relPath = folder ? `${folder}/${name}` : name;
    try {
      return await send(relPath);
    } catch (e) {
      if (e?.status === 409) continue;
      throw e;
    }
  }
  const fallback = `${base} ${Date.now()}${ext}`;
  return send(folder ? `${folder}/${fallback}` : fallback);
}

async function embedTargetFor(uploadedPath, folder, currentPath) {
  const base = uploadedPath.split('/').pop();
  if (!folder) return base;
  const from = currentPath || `${folder}/new.md`;
  const resolved = await ask('/api/notes/resolve', { target: base, from }).catch(() => null);
  return resolved?.resolvedPath === uploadedPath ? base : uploadedPath;
}

/** Listens for dropped or pasted pictures on a note scroll container. Returns a cleanup function. */
export function attachPictureDrop(scroll, { folder, currentPath, mark, onInserted, onLeftInserted }) {
  let depth = 0;
  let overBlock = null;
  let queue = Promise.resolve();

  const hasFiles = e => Boolean(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
  const setOverBlock = next => {
    if (overBlock === next) return;
    overBlock?.classList.remove('is-drop-after');
    overBlock = next || null;
    overBlock?.classList.add('is-drop-after');
  };
  const clearDrop = () => {
    depth = 0;
    scroll.classList.remove('is-drop-picture');
    setOverBlock(null);
  };

  function addPictures(files, { mode, afterIndex = null }) {
    const pics = files.filter(isPictureFile);
    if (!pics.length) {
      if (mode === 'drop' && files.length) toast('Only pictures can be dropped into a note.');
      return;
    }
    const anchor = mode === 'paste' || afterIndex === 'open' ? mark?.() : null;
    const curFolder = folder() || '';
    const curPath = currentPath();
    queue = queue.then(async () => {
      const saved = [];
      try {
        for (const file of pics) {
          const uploaded = await uploadPicture(file, curFolder);
          const target = await embedTargetFor(uploaded.path, curFolder, currentPath() || curPath);
          saved.push({ target, path: uploaded.path });
        }
      } catch (e) {
        toast(e?.message || 'That picture could not be saved.');
      }
      if (!saved.length) {
        anchor?.release?.();
        return;
      }
      if (scroll.isConnected) {
        onInserted(saved, { mode, afterIndex, anchor });
      } else {
        anchor?.release?.();
        await onLeftInserted?.(saved, { mode, afterIndex });
      }
    });
  }

  const onDragEnter = e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    scroll.classList.add('is-drop-picture');
  };
  const onDragOver = e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    scroll.classList.add('is-drop-picture');
    setOverBlock(e.target?.closest?.('.sheet > .md-block') || null);
  };
  const onDragLeave = e => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) clearDrop();
  };
  const onDrop = e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const blk = e.target?.closest?.('.sheet > .md-block');
    const inEdit = !blk && e.target?.closest?.('.sheet > .md-edit');
    const afterIndex = blk && blk.dataset.i != null ? +blk.dataset.i : inEdit ? 'open' : null;
    const files = [...(e.dataTransfer.files || [])];
    clearDrop();
    addPictures(files, { mode: 'drop', afterIndex });
  };
  const onPaste = e => {
    if (e.target?.closest?.('.ns-title, .md-prop-edit')) return;
    const cd = e.clipboardData;
    if (!cd) return;
    if (cd.getData && cd.getData('text/plain')) return;
    let files = [...(cd.files || [])];
    if (!files.length && cd.items) {
      files = [...cd.items].filter(it => it.kind === 'file').map(it => it.getAsFile()).filter(Boolean);
    }
    const pics = files.filter(isPictureFile);
    if (!pics.length) return;
    e.preventDefault();
    e.stopPropagation();
    addPictures(pics, { mode: 'paste' });
  };

  scroll.addEventListener('dragenter', onDragEnter);
  scroll.addEventListener('dragover', onDragOver);
  scroll.addEventListener('dragleave', onDragLeave);
  scroll.addEventListener('drop', onDrop);
  scroll.addEventListener('paste', onPaste);

  return () => {
    clearDrop();
    scroll.removeEventListener('dragenter', onDragEnter);
    scroll.removeEventListener('dragover', onDragOver);
    scroll.removeEventListener('dragleave', onDragLeave);
    scroll.removeEventListener('drop', onDrop);
    scroll.removeEventListener('paste', onPaste);
  };
}
