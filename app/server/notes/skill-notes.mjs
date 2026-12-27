// A vault may keep the same skill in several tools' folders. Present one visible tree of
// editable notes to both the preview and the ordinary incremental importer.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const scripts = /\.(?:py|rb|js|mjs|cjs|ts|sh|bash|zsh|ps1|bat|cmd|lua|pl|sql|r)$/i;
const documents = /\.(?:md|markdown|txt|json|toml|ya?ml|csv|xml|html|css|ini)$/i;
const key = s => s.normalize('NFC').toLowerCase();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Each component is checked independently. In particular, never read through a linked skills directory.
async function directory(at) {
  const st = await fs.lstat(at).catch(() => null);
  return st?.isDirectory() && !st.isSymbolicLink();
}
const entries = async at => (await fs.readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'));

async function bundle(at, from, skipped, skip) {
  const files = [];
  async function visit(dir, prefix) {
    for (const entry of await entries(dir)) {
      const absPath = path.join(dir, entry.name), rel = prefix + entry.name;
      const stat = await fs.lstat(absPath);
      const script = scripts.test(entry.name);
      const reason = skip(entry.name, stat.isDirectory(), stat.isSymbolicLink() || entry.isSymbolicLink());
      if (entry.name.includes('\\')) continue;
      if (reason && !(script && reason.startsWith('Program or script'))) {
        skipped.push({ path: from + '/' + rel, why: reason });
        continue;
      }
      if (stat.isDirectory()) { await visit(absPath, rel + '/'); continue; }
      if (!stat.isFile() || (!documents.test(entry.name) && !script) || stat.size > 16 * 1024 * 1024) {
        skipped.push({ path: from + '/' + rel, why: 'Not a skill text file' });
        continue;
      }
      const bytes = await fs.readFile(absPath);
      if (bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes)) {
        skipped.push({ path: from + '/' + rel, why: 'Not UTF-8 text' });
        continue;
      }
      const md = /\.(?:md|markdown)$/i.test(rel);
      files.push({ absPath, rel, name: md ? rel : rel + '.md', hash: digest(bytes), size: bytes.length,
        mtimeMs: Math.round(stat.mtimeMs), bornMs: Math.round(stat.birthtimeMs || 0) });
    }
  }
  await visit(at, '');
  return files;
}

export async function addSkills(roots, files, folders, skipped, skip) {
  const seen = new Map(), taken = new Set([...folders, ...files.map(f => f.relPath)].map(key));
  const ordinary = new Map(files.map(f => [f.relPath, f]));
  const brought = new Set(), asText = new Set();
  for (const { at, from, into, provider } of roots.sort((a, b) => a.provider.localeCompare(b.provider))) {
    if (!await directory(at)) continue;
    for (const entry of await entries(at).catch(() => [])) {
      const dir = path.join(at, entry.name);
      if (entry.name.includes('\\') || !entry.isDirectory() || skip(entry.name, true, entry.isSymbolicLink()) || !await directory(dir)) continue;
      if (!(await fs.lstat(path.join(dir, 'SKILL.md')).catch(() => null))?.isFile()) continue;
      const source = from + '/' + entry.name;
      let notes;
      try { notes = await bundle(dir, source, provider ? skipped : [], skip); }
      catch (err) { skipped.push({ path: source, why: 'Unreadable skill (' + err.code + ')' }); continue; }
      if (!notes.some(f => key(f.rel) === 'skill.md')) continue;
      const print = JSON.stringify(notes.map(f => [f.rel, f.hash]));
      const dest = into + '/' + entry.name;
      if (!seen.has(key(dest))) seen.set(key(dest), new Set());
      if (seen.get(key(dest)).has(print)) continue;
      seen.get(key(dest)).add(print);
      let folder = dest;
      if (!provider) {
        // The normal walk already has the visible notes and attachments. Preserve their names on a second move.
        notes = notes.filter(f => {
          const existing = ordinary.get(source + '/' + f.rel);
          if (existing && scripts.test(f.rel)) asText.add(existing);
          else if (existing) { existing.skill = true; return false; }
          return true;
        });
      }
      for (let i = 1; provider && taken.has(key(folder)); i++) folder = dest + ' (' + provider + (i > 1 ? ' ' + i : '') + ')';
      taken.add(key(folder));
      folders.add(into);
      for (const f of notes.sort((a, b) => Number(a.rel !== a.name) - Number(b.rel !== b.name))) {
        brought.add(source + '/' + f.rel);
        let relPath = folder + '/' + f.name;
        for (let i = 2; taken.has(key(relPath)); i++) relPath = folder + '/' + f.name.slice(0, -3) + ' ' + i + '.md';
        taken.add(key(relPath));
        const name = path.posix.basename(relPath), ext = path.posix.extname(name).toLowerCase();
        const sub = path.posix.dirname(relPath);
        for (let p = sub; p !== into; p = path.posix.dirname(p)) folders.add(p);
        files.push({ absPath: f.absPath, relPath, name, ext, folder: sub, stem: name.slice(0, -ext.length), size: f.size,
          mtimeMs: f.mtimeMs, bornMs: f.bornMs, isNote: true, isMarkdown: true, kind: 'markdown', skill: true });
      }
    }
  }
  if (asText.size) for (let i = files.length - 1; i >= 0; i--) if (asText.has(files[i])) files.splice(i, 1);
  for (let i = skipped.length - 1; i >= 0; i--) if (brought.has(skipped[i].path)) skipped.splice(i, 1);
}
