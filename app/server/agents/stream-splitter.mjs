const FENCE_TAG = '```alexandria-actions';
const TAIL_HOLD_CHARS = FENCE_TAG.length + 4;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Streaming splitter for unified agent replies (words, rearrangement, or both).
 *
 * Streams prose deltas immediately as words arrive, holding back only a tiny tail
 * buffer when seeing backticks so an opening ```alexandria-actions fence never flickers
 * into visible prose. Once the fence opens, buffers the JSON action block silently until
 * closing ``` and parses it cleanly on finish().
 */
export function createActionStreamSplitter(onProseDelta) {
  let pending = '';
  let prose = '';
  let inActions = false;
  let actionsClosed = false;
  let emittedAfterClose = false;
  let actionsBuf = '';
  let rawAll = '';
  let atLineStart = true;

  const emitProse = (text) => {
    if (!text) return;
    prose += text;
    atLineStart = text.endsWith('\n') || text.endsWith('\r');
    if (typeof onProseDelta === 'function') onProseDelta(text);
  };

  function findLineStartFence(str) {
    let from = 0;
    while (from < str.length) {
      const idx = str.indexOf(FENCE_TAG, from);
      if (idx === -1) return -1;
      const precededByStart = idx === 0 ? atLineStart : (str[idx - 1] === '\n' || str[idx - 1] === '\r');
      const afterPos = idx + FENCE_TAG.length;
      const followedOk = afterPos >= str.length || str[afterPos] === '\n' || str[afterPos] === '\r' || str[afterPos] === ' ' || str[afterPos] === '\t';
      if (precededByStart && followedOk) {
        return idx;
      }
      from = idx + 1;
    }
    return -1;
  }

  function push(chunk) {
    if (typeof chunk !== 'string' || !chunk) return;
    rawAll += chunk;

    if (actionsClosed) {
      // Ignore only leading whitespace immediately after the closed actions fence;
      // preserve every subsequent chunk (including single spaces) once trailing prose starts.
      if (emittedAfterClose) {
        emitProse(chunk);
      } else if (chunk.trim()) {
        emittedAfterClose = true;
        emitProse(chunk);
      }
      return;
    }

    if (inActions) {
      actionsBuf += chunk;
      const closeIdx = actionsBuf.indexOf('\n```');
      if (closeIdx !== -1) {
        const after = actionsBuf.slice(closeIdx + 4);
        actionsBuf = actionsBuf.slice(0, closeIdx);
        inActions = false;
        actionsClosed = true;
        if (after.trim()) {
          emittedAfterClose = true;
          emitProse(after);
        }
      }
      return;
    }

    pending += chunk;

    const tagIdx = findLineStartFence(pending);
    if (tagIdx !== -1) {
      const before = pending.slice(0, tagIdx);
      if (before) emitProse(before);
      const afterTag = pending.slice(tagIdx + FENCE_TAG.length);
      pending = '';
      inActions = true;
      // Strip optional trailing spaces/newline right after fence tag.
      actionsBuf = afterTag.replace(/^[ \t]*\r?\n/, '');
      const closeIdx = actionsBuf.indexOf('\n```');
      if (closeIdx !== -1) {
        const after = actionsBuf.slice(closeIdx + 4);
        actionsBuf = actionsBuf.slice(0, closeIdx);
        inActions = false;
        actionsClosed = true;
        if (after.trim()) {
          emittedAfterClose = true;
          emitProse(after);
        }
      }
      return;
    }

    // Hold back only the longest suffix of `pending` that could be a line-start prefix of FENCE_TAG.
    let holdLen = 0;
    const maxCheck = Math.min(pending.length, FENCE_TAG.length - 1);
    for (let len = maxCheck; len >= 1; len--) {
      const startPos = pending.length - len;
      const precededOk = startPos === 0 ? atLineStart : (pending[startPos - 1] === '\n' || pending[startPos - 1] === '\r');
      if (precededOk && FENCE_TAG.startsWith(pending.slice(startPos))) {
        holdLen = len;
        break;
      }
    }
    const flushLen = pending.length - holdLen;
    if (flushLen > 0) {
      emitProse(pending.slice(0, flushLen));
      pending = pending.slice(flushLen);
    }
  }

  function finish() {
    if (!inActions && pending) {
      emitProse(pending);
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
        const recovered = `${FENCE_TAG}\n${actionsBuf}${actionsClosed ? '\n```' : ''}`;
        finalProse = finalProse ? `${finalProse}\n\n${recovered}` : recovered;
      }
    } else if (!actionsClosed && finalProse.startsWith('{') && finalProse.endsWith('}')) {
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

    return {
      raw: rawAll,
      prose: finalProse,
      actions,
      do: directives,
      memory,
      crux,
      parseError,
    };
  }

  return { push, finish };
}
