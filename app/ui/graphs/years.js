// years.js — shared year scale derived from the archive's node years and today's date.
// Never assumes fixed bounds or a fixed step count; caps steps at 16 by grouping years
// when the archive spans more, and ignores 0 or missing years so they never stretch the scale.

export const MAX_STEPS = 16;

export function parseYear(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.floor(v) : null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    return Number.isFinite(y) ? y : null;
  }
  if (typeof v === 'string') {
    const m = v.trim().match(/^(-?\d{4})/);
    if (m) return parseInt(m[1], 10);
    const ms = Date.parse(v);
    if (Number.isFinite(ms)) return new Date(ms).getFullYear();
  }
  return null;
}

export function todayYear(metaToday, now = new Date()) {
  const nowY = parseYear(now) ?? new Date().getFullYear();
  const metaY = parseYear(metaToday);
  return metaY !== null ? Math.max(nowY, metaY) : nowY;
}

export function yearScale(nodeYears, today, maxSteps = MAX_STEPS) {
  const cap = Math.max(1, Math.floor(maxSteps) || MAX_STEPS);
  const nowYear = parseYear(today) ?? new Date().getFullYear();
  let minY = Infinity;
  let maxY = -Infinity;
  if (nodeYears) {
    for (let i = 0; i < nodeYears.length; i++) {
      const raw = nodeYears[i];
      if (raw == null || raw === '') continue;
      const y = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(y) || y <= 0) continue;
      const yr = Math.floor(y);
      if (yr < minY) minY = yr;
      if (yr > maxY) maxY = yr;
    }
  }
  const hasValid = minY <= maxY;
  const last = hasValid ? Math.max(nowYear, maxY) : nowYear;
  const first = hasValid ? Math.min(minY, last) : last;
  const span = last - first + 1;
  const single = span <= 1;
  const stepSize = single ? 1 : Math.ceil(span / cap);
  const steps = [];
  for (let y = first; y <= last; y += stepSize) {
    const to = Math.min(last, y + stepSize - 1);
    steps.push({
      index: steps.length,
      from: y,
      to,
      label: y === to ? String(y) : `${y}–${to}`,
    });
  }
  const stepOf = (y) => {
    if (single || !Number.isFinite(y) || y <= 0) return 0;
    const yr = Math.floor(y);
    if (yr <= first) return 0;
    if (yr >= last) return steps.length - 1;
    return Math.min(steps.length - 1, Math.floor((yr - first) / stepSize));
  };
  const clamp = (y) => {
    const n = Number(y);
    if (!Number.isFinite(n)) return last;
    return Math.max(first, Math.min(last, Math.round(n)));
  };
  const norm = (y) => {
    if (single) return 1;
    const n = Number(y);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.max(0, Math.min(1, (n - first) / (last - first)));
  };
  return {
    first,
    last,
    today: nowYear,
    span,
    single,
    stepSize,
    steps,
    before: first - 0.6,
    end: last + 0.999,
    recentFrom: last - 1,
    refusal: `All records in this archive belong to ${first}, so there is no span of years to show.`,
    stepOf,
    clamp,
    norm,
  };
}
