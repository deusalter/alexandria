// Two versions of one page, line by line: for the earlier days of a page, and for what two computers wrote.

/**
 * Compute a concise, bounded line-by-line diff between two text versions for side-by-side display.
 * Returns `[{ type: 'same'|'removed'|'added', text }]`. A line with words that both have is worth more than all the empty
 * ones: else a sentence that stands in both is said to differ, for the sake of the empty lines around it.
 */
export function computeLineDiff(currentText, otherText, { maxLcsLines = 1500 } = {}) {
  const a = String(currentText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(otherText ?? '').replace(/\r\n/g, '\n').split('\n');

  if (a.length === b.length && a.every((l, i) => l === b[i])) {
    return a.map((text) => ({ type: 'same', text }));
  }

  // Strip matching prefix and suffix so even large chapters with small edits stay tiny for LCS.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const out = [];
  for (let i = 0; i < start; i++) out.push({ type: 'same', text: a[i] });

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);

  if (midA.length === 0) {
    for (const text of midB) out.push({ type: 'added', text });
  } else if (midB.length === 0) {
    for (const text of midA) out.push({ type: 'removed', text });
  } else if (midA.length <= maxLcsLines && midB.length <= maxLcsLines) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Uint32Array((m + 1) * (n + 1));
    const stride = n + 1;
    const worth = midA.map((line) => (/[\p{L}\p{N}]/u.test(line) ? maxLcsLines + 1 : 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + worth[i];
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'same', text: midA[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        out.push({ type: 'removed', text: midA[i] });
        i++;
      } else {
        out.push({ type: 'added', text: midB[j] });
        j++;
      }
    }
    while (i < m) out.push({ type: 'removed', text: midA[i++] });
    while (j < n) out.push({ type: 'added', text: midB[j++] });
  } else {
    // Bounded fallback for very large files with massive changes: show removed then added.
    for (const text of midA) out.push({ type: 'removed', text });
    for (const text of midB) out.push({ type: 'added', text });
  }

  for (let i = endA + 1; i < a.length; i++) out.push({ type: 'same', text: a[i] });
  return out;
}
