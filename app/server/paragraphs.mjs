export function splitParagraphs(text) {
  const trimmed = String(text || '').trim();
  return trimmed ? trimmed.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean) : [];
}
