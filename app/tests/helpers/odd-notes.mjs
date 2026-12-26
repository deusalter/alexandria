/* Made-up notes, the same for the same number: every kind of Markdown and of what Obsidian writes, in the orders and with
   the line ends that people and programs leave behind. No model of a real note, and nobody's words. */

/** Numbers that look like chance and are the same each time. */
export function chance(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = n => Math.floor(next() * n);
  return { next, upTo, one: list => list[upTo(list.length)], maybe: p => next() < p };
}

const WORDS = 'tide harbour lamp rope gull salt café Ærø naïve 潮水 灯台 ночь שלום سلام 👩‍🚀 e\u0301t\u00e9 quay\u00a0side don’t 1990 a_b x*y 5% R&D C# half-tide'.split(' ');
const FRONTS = link => [
  ['---', 'title: The bar  # a remark of yours', 'tags: [tide, "low, water"] # and one more', '# a line that is only a remark', 'aliases:', '  - Bar', "  - 'the bar''s end'", '', 'empty:', 'when: 2024-01-31', '---'],
  ['---', 'tags:', '- tide', '-   salt', 'about: |', '  Two lines', '    of it', `up: "${link('front')}"   # where it lies`, `  # ${link('said')}`, 'by: [', `  '${link('quoted')}',`, '  tide ]', '...'],
  ['--- ', "date:   2020-02-02", 'nested: { a: 1, b: [2,3] }', 'cssclasses: [ wide ,  tall]', '--- '],
  ['---', '---'],
  ['---', 'broken: [never, ends', '\tweird: "tab', '---'],
];

/** One stretch of a note, as lines. `w` gives words, `link` a link. */
function piece({ one, upTo, maybe }, w, link, n) {
  const some = k => Array.from({ length: 1 + upTo(k) }, w).join(' '),
    task = () => `[${one([' ', 'x', 'X', '-', '/', '>', '?'])}] task${n()} ${some(3)}`,
    sign = one(['-', '*', '+']),
    kinds = [
      () => [`${some(8)}. ${link()} ${some(4)}`],
      () => [`${some(4)}  `, `${some(4)}\\`, `${link()} and **${some(2)}** _${some(2)}_ ==${some(2)}== ~~${some(1)}~~`],
      () => ['#'.repeat(1 + upTo(6)) + ' ' + some(4) + one(['', ' ##', '  ', ' ^head-1'])],
      () => [some(3), one(['===', '---', '=====  '])],
      () => [`${sign} ${some(3)}`, `${sign}   ${link()}`, `\t${sign} ${some(2)}`, `\t\t${sign} ${task()}`, `${sign} ${task()} `],
      () => [`1. ${task()}`, `2) ${some(2)}`, `   ${some(2)}`, '', `   ${link()}`, `10. ${task()}`],
      () => [`${sign} ${task()}`, '', `  ${some(3)}`, '  ```js', `  - [ ] task${n()} in code`, '  ```', `  ${sign} ${task()}`],
      () => [`> ${some(3)}`, `>${some(2)}`, '>', `> ${sign} ${task()}`, `> > ${sign} ${task()}`, some(2)],
      () => [`> [!${one(['note', 'WARNING', 'my own', 'quote|wide'])}]${one(['', '-', '+'])} ${some(2)}`, `> ${link()}`, `>   ${sign} ${task()}`, '> ', `> | a | b |`, '> |---|---|', `> | ${link('cell')} | ${some(1)} |`],
      () => ['| a | b  |', '|:--|---:|', `| ${some(2)} | x \\| y |`, `|${link('cell')}|`, `| \`a|b\` | ${some(1)} | extra |`],
      () => ['a | b', '--- | ---', `${some(1)} | ${some(1)}`, `  ${some(1)}|  ${some(1)}  `],
      () => ['|  a   |  b   |', '| ---- | ---- |', '|      |  12  |', '| 1    |      |'],
      () => [one(['```', '~~~~', '```mermaid', '``` js title="x"']), `const x = "${w()}";\t`, '', '- [ ] not a task', '[[Quay]] in code, [Quay](Quay.md)'].flatMap((l, i, a) => (i === a.length - 1 ? [l, /^~/.test(a[0]) ? '~~~~' : '```'] : [l])),
      () => ['', `    ${some(2)} set in`, '', '\tby a tab  '],
      () => ['$$', `x^2 + ${w()}`, '$$'],
      () => [`$$a|b$$`, `and $x_1$ or \`\`a \` b\`\` ${link()}`],
      () => [`%% ${some(3)} %%`],
      () => ['%%', some(3), `- [ ] task${n()} unseen`, '%%'],
      () => [`<!-- ${some(2)}`, `${some(2)} -->`],
      () => ['<details open>', `<summary>${some(2)}</summary>`, '', `- ${task()}`, '', '</details>'],
      () => [`<div class="x">${some(2)}<br/>&nbsp;&amp; <u>${w()}</u></div>`],
      () => [`${some(2)}[^1] and ^[${some(2)}] ${some(1)} ^block-${n()}`, '', `[^1]: ${some(3)}`, `    ${sign} ${task()}`, '', `    ${some(2)}`],
      () => [`[ref]: <Some place.md> "${some(1)}"`, '[Ref 2]: https://example.org/a_(b)?c=d&e  '],
      () => [one(['---', '***', '_ _ _', '- - -'])],
      () => ['', '', '   ', '\t', ''],
      () => [`![[picture.png|300]] ![alt *x*](<pic one.png> "t") ${link()} <https://example.org> https://example.org/x_y_`],
      () => [`${w()}\u2028${w()}\u000b${w()}\u200b${w()}\u2060`, `\u3000${some(2)}\u3000`],
      () => ['{{date}} <% tp.file.title %> `= this.file.name`', 'key:: value  [k:: v] (h:: v)', `#tag/${w()} #${w()}`],
    ];
  return one(kinds)();
}

export const ENDS = ['\n', '\n', '\n', '\r\n', '\r\n', 'mixed', 'mixed', 'old'];
/** A whole note. `link`: writes a link of yours into it; it is told where when not every link can stand there. */
export function oddNote(seed, { link = () => '[[Quay|the quay]]', ends } = {}) {
  const dice = chance(seed * 7919 + 13),
    { one, upTo, maybe } = dice,
    w = () => one(WORDS);
  let k = 0;
  const n = () => ++k,
    out = maybe(0.45) ? [...one(FRONTS(link))] : [];
  if (maybe(0.6)) out.push('');
  for (let i = 1 + upTo(7); i > 0; i--) {
    out.push(...piece(dice, w, link, n));
    if (maybe(0.8)) out.push(...Array(1 + (maybe(0.2) ? upTo(3) : 0)).fill(maybe(0.1) ? '  ' : ''));
  }
  const kind = ends || one(ENDS),
    end = () => (kind === 'mixed' ? one(['\n', '\r\n']) : kind === 'old' ? one(['\r\n', '\r', '\n']) : kind);
  let text = maybe(0.12) ? '\uFEFF' : '';
  out.forEach((l, i) => (text += l + (i < out.length - 1 || maybe(0.7) ? end() : '')));
  return text;
}
