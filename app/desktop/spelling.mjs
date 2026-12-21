/**
 * Spellchecker language resolution matching the person's OS language(s)
 * against Electron's available Hunspell dictionaries.
 */

function normalizeTag(tag) {
  return String(tag || '').trim().replace(/_/g, '-');
}

function findMatchingLanguage(requested, available) {
  const normReq = normalizeTag(requested).toLowerCase();
  if (!normReq) return null;

  // 1. Exact case-insensitive match (e.g. en-GB -> en-GB)
  for (const avail of available) {
    if (normalizeTag(avail).toLowerCase() === normReq) return avail;
  }

  // 2. Base language match (e.g. fr-CA -> fr or fr-FR)
  const base = normReq.split('-')[0];
  for (const avail of available) {
    const availNorm = normalizeTag(avail).toLowerCase();
    if (availNorm === base || availNorm.startsWith(`${base}-`)) return avail;
  }

  return null;
}

export function resolveSpellLanguages({
  preferredLocales = [],
  availableLanguages = [],
  savedLanguages = null,
} = {}) {
  const available = Array.isArray(availableLanguages) ? availableLanguages.filter(Boolean) : [];
  if (!available.length) return [];

  if (Array.isArray(savedLanguages) && savedLanguages.length) {
    const matchedSaved = [];
    for (const lang of savedLanguages) {
      const hit = findMatchingLanguage(lang, available);
      if (hit && !matchedSaved.includes(hit)) matchedSaved.push(hit);
    }
    if (matchedSaved.length) return matchedSaved;
  }

  const matched = [];
  for (const loc of preferredLocales) {
    const hit = findMatchingLanguage(loc, available);
    if (hit && !matched.includes(hit)) {
      matched.push(hit);
      if (matched.length >= 2) break;
    }
  }
  if (matched.length) return matched;

  const fallbackEn = findMatchingLanguage('en-US', available) || findMatchingLanguage('en', available);
  return fallbackEn ? [fallbackEn] : [available[0]];
}

export function applySpellcheckSettings(ses, { enabled = true, savedLanguages = null, preferredLocales = [] } = {}) {
  if (!ses) return { enabled: false, languages: [] };
  const available = Array.isArray(ses.availableSpellCheckerLanguages) ? ses.availableSpellCheckerLanguages : [];

  if (typeof ses.setSpellCheckerEnabled === 'function') {
    ses.setSpellCheckerEnabled(Boolean(enabled));
  }

  const languages = resolveSpellLanguages({
    preferredLocales,
    availableLanguages: available,
    savedLanguages,
  });

  if (enabled && languages.length && typeof ses.setSpellCheckerLanguages === 'function') {
    try {
      ses.setSpellCheckerLanguages(languages);
    } catch {
      // Some platforms (macOS) use native system spellcheck languages automatically.
    }
  }

  return { enabled: Boolean(enabled), languages, available };
}
