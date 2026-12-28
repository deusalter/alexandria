const FENCE_TAGS = [
  { tag: '```alexandria-actions', kind: 'actions' },
  { tag: '```alexandria-story', kind: 'story' },
];
const MAX_TAG_LEN = Math.max(...FENCE_TAGS.map((f) => f.tag.length));

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Streaming splitter for unified agent replies (words, rearrangement, or both)
 * and Explain replies (visible answer + hidden ```alexandria-story summary).
 *
 * Streams prose deltas immediately as words arrive, holding back only a tiny tail
 * buffer when seeing backticks at line start so an opening ```alexandria-actions or
 * ```alexandria-story fence never flickers into visible prose. Once a fence opens,
 * buffers its body silently until closing ``` and returns parsed results on finish().
 */
export function createActionStreamSplitter(onProseDelta) {
  let pending = '';
  let prose = '';
  let activeKind = null; // 'actions' | 'story' | null
  let actionsClosed = false;
  let emittedAfterClose = false;
  let actionsBuf = '';
  let storyBuf = '';
  let rawAll = '';
  let atLineStart = true;

  const emitProse = (text) => {
    if (!text) return;
    prose += text;
    atLineStart = text.endsWith('\n') || text.endsWith('\r');
    if (typeof onProseDelta === 'function') onProseDelta(text);
  };

  function findLineStartFence(str) {
    let best = null;
    for (const spec of FENCE_TAGS) {
      let from = 0;
      while (from < str.length) {
        const idx = str.indexOf(spec.tag, from);
        if (idx === -1) break;
        const precededByStart = idx === 0 ? atLineStart : (str[idx - 1] === '\n' || str[idx - 1] === '\r');
        const afterPos = idx + spec.tag.length;
        const followedOk =
          afterPos >= str.length ||
          str[afterPos] === '\n' ||
          str[afterPos] === '\r' ||
          str[afterPos] === ' ' ||
          str[afterPos] === '\t';
        if (precededByStart && followedOk) {
          if (!best || idx < best.idx) best = { idx, kind: spec.kind, len: spec.tag.length };
          break;
        }
        from = idx + 1;
      }
    }
    return best;
  }

  function closeFenceFromBuffer(buf, kind) {
    const closeIdx = buf.indexOf('\n```');
    if (closeIdx === -1) return { closed: false, body: buf, after: '' };
    const body = buf.slice(0, closeIdx);
    // Strip the closing fence line (``` plus optional spaces/CR/LF).
    const rest = buf.slice(closeIdx + 4).replace(/^[ \t]*\r?\n?/, '');
    if (kind === 'actions') actionsClosed = true;
    return { closed: true, body, after: rest };
  }

  function processPending() {
    while (pending) {
      const hit = findLineStartFence(pending);
      if (hit) {
        const before = pending.slice(0, hit.idx);
        if (before) emitProse(before);
        const afterTag = pending.slice(hit.idx + hit.len).replace(/^[ \t]*\r?\n/, '');
        pending = '';
        activeKind = hit.kind;
        const res = closeFenceFromBuffer(afterTag, activeKind);
        if (activeKind === 'actions') actionsBuf = res.body;
        else storyBuf = res.body;
        if (res.closed) {
          activeKind = null;
          atLineStart = true;
          if (res.after) {
            pending = res.after;
            continue;
          }
        }
        return;
      }

      // Hold back only the longest suffix of `pending` that could be a line-start prefix of a known fence tag.
      let holdLen = 0;
      const maxCheck = Math.min(pending.length, MAX_TAG_LEN - 1);
      for (let len = maxCheck; len >= 1; len--) {
        const startPos = pending.length - len;
        const precededOk = startPos === 0 ? atLineStart : (pending[startPos - 1] === '\n' || pending[startPos - 1] === '\r');
        if (!precededOk) continue;
        const suffix = pending.slice(startPos);
        if (FENCE_TAGS.some((spec) => spec.tag.startsWith(suffix))) {
          holdLen = len;
          break;
        }
      }

      const flushLen = pending.length - holdLen;
      if (flushLen > 0) {
        const toEmit = pending.slice(0, flushLen);
        pending = pending.slice(flushLen);
        if (actionsClosed && !emittedAfterClose) {
          if (toEmit.trim()) {
            emittedAfterClose = true;
            emitProse(toEmit);
          }
        } else {
          emitProse(toEmit);
        }
      }
      return;
    }
  }

  function push(chunk) {
    if (typeof chunk !== 'string' || !chunk) return;
    rawAll += chunk;

    if (activeKind) {
      if (activeKind === 'actions') {
        actionsBuf += chunk;
        const res = closeFenceFromBuffer(actionsBuf, 'actions');
        actionsBuf = res.body;
        if (res.closed) {
          activeKind = null;
          atLineStart = true;
          if (res.after) {
            pending += res.after;
            processPending();
          }
        }
      } else if (activeKind === 'story') {
        storyBuf += chunk;
        const res = closeFenceFromBuffer(storyBuf, 'story');
        storyBuf = res.body;
        if (res.closed) {
          activeKind = null;
          atLineStart = true;
          if (res.after) {
            pending += res.after;
            processPending();
          }
        }
      }
      return;
    }

    pending += chunk;
    processPending();
  }

  function finish() {
    if (!activeKind && pending) {
      if (!actionsClosed || emittedAfterClose || pending.trim()) {
        emitProse(pending);
      }
      pending = '';
    }

    let actions = null;
    let parseError = null;
    let finalProse = prose.trim();

    if (actionsBuf.trim()) {
      const cleaned = actionsBuf.replace(/```[ \t]*$/, '').trim();
      try {
        const parsed = JSON.parse(cleaned);
        if (isPlainObject(parsed)) {
          actions = parsed;
        } else {
          parseError = 'alexandria-actions block must be a JSON object.';
        }
      } catch (err) {
        parseError = `Invalid alexandria-actions JSON: ${err?.message || err}`;
      }
      // If the fenced block failed to parse as valid actions JSON, preserve the raw text in prose
      // rather than silently dropping it.
      if (parseError && !actions) {
        const recovered = `\`\`\`alexandria-actions\n${actionsBuf}${actionsClosed ? '\n```' : ''}`;
        finalProse = finalProse ? `${finalProse}\n\n${recovered}` : recovered;
      }
    } else if (!actionsClosed && !storyBuf.trim() && finalProse.startsWith('{') && finalProse.endsWith('}')) {
      // Fallback: if the agent emitted a pure JSON arrangement object { say, do, memory?, crux? }
      // without prose or a fence, extract it cleanly.
      try {
        const parsed = JSON.parse(finalProse);
        if (isPlainObject(parsed) && (Array.isArray(parsed.do) || Array.isArray(parsed.memory))) {
          actions = parsed;
          finalProse = typeof parsed.say === 'string' ? parsed.say.trim() : '';
        }
      } catch {
        // Keep as prose if not JSON.
      }
    }

    const directives = Array.isArray(actions?.do) ? actions.do : [];
    const memory = Array.isArray(actions?.memory) ? actions.memory : [];
    const crux = typeof actions?.crux === 'string' && actions.crux.trim()
      ? actions.crux.trim()
      : null;
    const cleanedStory = storyBuf.replace(/```[ \t]*$/, '').trim();
    const story = cleanedStory
      || (typeof actions?.story === 'string' && actions.story.trim() ? actions.story.trim() : null);

    return {
      raw: rawAll,
      prose: finalProse,
      actions,
      do: directives,
      memory,
      crux,
      story,
      parseError,
    };
  }

  return { push, finish };
}
