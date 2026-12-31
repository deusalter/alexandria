/* The calendar day a moment belongs to ('YYYY-MM-DD'). A day begins at four in the morning. */
export function dayOf(now = new Date()) {
  const d = new Date(now);
  d.setHours(d.getHours() - 4);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
