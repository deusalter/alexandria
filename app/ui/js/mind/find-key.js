/* "/" goes to the place's own Find while it shows one. Everywhere else it opens Search. */
const typing = t => t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);

/** The answer of a place to a key (docs/PLACES.md, `key`). `find()` is the field, or null. */
export const slashTo = find => e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || typing(e.target)) return false;
  const field = find();
  if (field) field.focus();
  return !!field;
};
