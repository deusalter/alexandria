// Pure formatting and parsing between a structured chapter plan and one plain page of text.
// Kept free of DOM and CodeMirror imports so planKeeper can share it in plain Node and across departures.
const EXPLICIT_HEADING_RE = /^##[ \t]+(scenes|lines|open)[ \t]*#*[ \t]*$/i;
const BARE_HEADING_RE = /^(scenes|lines|open)[ \t]*$/i;
const isHeadingLine = (line) => EXPLICIT_HEADING_RE.test(line.trim()) || BARE_HEADING_RE.test(line.trim());

/** Format a structured chapter plan into one readable plain page of text. */
export function planToText(plan, fallbackSummary = '') {
  const blocks = [];
  const prose = String(plan?.plan || '').replace(/\r\n?/g, '\n').trim();
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const lines = Array.isArray(plan?.lines) ? plan.lines.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const questions = Array.isArray(plan?.questions) ? plan.questions.map((s) => String(s || '').trim()).filter(Boolean) : [];

  if (prose) {
    blocks.push(
      prose.split('\n').map((l) => (isHeadingLine(l.replace(/^\\+/, '')) ? '\\' + l : l)).join('\n')
    );
  } else if (!scenes.length && !lines.length && !questions.length && String(fallbackSummary || '').trim()) {
    const fb = String(fallbackSummary).trim();
    blocks.push(fb.split('\n').map((l) => (isHeadingLine(l.replace(/^\\+/, '')) ? '\\' + l : l)).join('\n'));
  }

  if (scenes.length) blocks.push('Scenes\n' + scenes.map((s) => '- ' + s).join('\n'));
  if (lines.length) blocks.push('Lines\n' + lines.map((s) => '> ' + s).join('\n'));
  if (questions.length) blocks.push('Open\n' + questions.map((s) => '- ' + s).join('\n'));

  return blocks.join('\n\n');
}

/** Parse one plain page of text back into structured plan fields without touching status/frontmatter. */
export function textToPlan(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const buckets = { plan: [], scenes: [], lines: [], questions: [] };
  const allLines = text.split('\n');
  let mode = 'plan';

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const trimmed = line.trim();
    const prevBlank = i === 0 || !allLines[i - 1].trim();
    const m = EXPLICIT_HEADING_RE.exec(trimmed) || (prevBlank && BARE_HEADING_RE.exec(trimmed));
    if (m) {
      const key = m[1].toLowerCase();
      mode = key === 'open' ? 'questions' : key;
      continue;
    }
    if (mode === 'plan') {
      buckets.plan.push(line.startsWith('\\') && isHeadingLine(line.slice(1).replace(/^\\+/, '')) ? line.slice(1) : line);
    } else {
      if (!trimmed) continue;
      if (mode === 'lines') {
        buckets.lines.push(trimmed.replace(/^(?:>[ \t]?|[-*+•][ \t]+)/, '').trim());
      } else {
        buckets[mode].push(trimmed.replace(/^[-*+•][ \t]+/, '').trim());
      }
    }
  }

  return {
    plan: buckets.plan.join('\n').trim(),
    scenes: buckets.scenes.filter(Boolean),
    lines: buckets.lines.filter(Boolean),
    questions: buckets.questions.filter(Boolean),
  };
}
