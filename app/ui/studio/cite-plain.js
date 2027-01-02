// Re-export from ui/js/cite-plain.js so shell/search/morning stay independent of ui/studio/.
export {
  authorShortFromSource,
  buildSourceIndex,
  formatCitationText,
  getCachedSourcesIndex,
  invalidateSourcesIndex,
  loadSourcesIndex,
  replaceCitationsInText,
  setCachedSourcesIndex,
} from '../js/cite-plain.js';
