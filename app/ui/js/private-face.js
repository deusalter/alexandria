// No enumeration to restore a chosen family. A missing file or name simply leaves the theme in use.
const desktop = window.alexandriaDesktop;
const loaded = new Map();
function browser(id, record) {
  return new Promise((resolve, reject) => {
    const open = window.indexedDB.open('alexandria-faces', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('faces');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('faces', record ? 'readwrite' : 'readonly'), table = tx.objectStore('faces');
      const request = record ? table.put(record, id) : table.get(id);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
export async function save({ name, data }) {
  const id = desktop?.keepFace ? await desktop.keepFace(name, data) : await browser(crypto.randomUUID(), { name, data });
  if (!id) throw Error('Could not keep this face.');
  return 'local:' + id;
}
export function restore(id) {
  if (!loaded.has(id)) loaded.set(id, (async () => {
    const record = await (desktop?.getFace ? desktop.getFace(id) : browser(id));
    if (!record) return null;
    return record.data ? fileFace(record.name, record.data) : installed(record.name);
  })());
  return loaded.get(id);
}
const installed = name => ({ name, family: '"' + String(name).replace(/["\\]/g, '\\$&') + '"' });
export async function localFamilies() {
  const found = await window.queryLocalFonts();
  return [...new Set(found.map(f => f.family).filter(n => n && !n.startsWith('.')))]
    .sort((a, b) => a.localeCompare(b))
    .map(installed);
}
async function fileFace(name, data) {
  const bytes = Uint8Array.from(window.atob(data), c => c.charCodeAt(0));
  const family = 'own-' + crypto.randomUUID(), face = new window.FontFace(family, bytes);
  await face.load();
  document.fonts.add(face);
  return { name, family, data };
}
export async function dropped(file) {
  if (!file || file.size > 16 * 1024 * 1024 || !/\.(ttf|otf|woff2?)$/i.test(file.name)) throw Error('Choose a font file up to 16 MB.');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
  return fileFace(file.name.replace(/\.[^.]+$/, ''), data);
}
