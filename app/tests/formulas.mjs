// A formula where only a piece of a note is shown: it is read, not spelled. What is no formula stays as it was typed.
// No archive and no server; the last check asks the page's own functions for the first line of a note.
import { openBare, equal, ok } from './helpers/bare.mjs';
import { formula, formulas } from '../ui/js/formula.js';

const t = await openBare([]), { check } = t.runner;
await check('signs, letters above and below, fractions and roots', () => {
  const said = [
    ['B_3', 'B₃'], ['x^2 + y^2 = z^2', 'x² + y² = z²'], ['\\alpha_i \\in \\mathbb{R}^n', 'αᵢ ∈ ℝⁿ'], ['\\frac{a+b}{2}', '(a+b)/2'], ['\\sqrt{x^2+1}', '√(x²+1)'], ['\\sqrt[3]{8}', '∛8'],
    ['\\sum_{i=1}^{n} a_i', '∑ᵢ₌₁ⁿ aᵢ'], ['\\forall x \\exists y\\, (x < y)', '∀x ∃y (x < y)'], ['P(A \\mid B)', 'P(A | B)'], ['\\left( \\frac{a}{b} \\right)', '(a/b)'], ['\\sin x', 'sin x'], ['\\neg p \\lor q', '¬p ∨ q'],
    ['90^\\circ', '90°'], ["f'(x)", 'f′(x)'], ['p*q', 'p∗q'], ['\\hat{p}', 'p\u0302'], ['\\text{if } x > 0', 'if x > 0'], ['\\{1, 2\\}', '{1, 2}'], ['x_{\\text{new}}', 'x_new'], ['e^{-\\lambda t}', 'e^(−λt)'],
    ['\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}', 'a = b; c = d'],
  ];
  equal(said.map(([tex]) => formula(tex)), said.map(([, words]) => words));
});
await check('money, code and a lone sign are no formulas, and one that was cut off is left out', () => {
  for (const s of ['It cost $5 and then $6 more.', 'Set `$ONE/a:$TWO` first.', 'costs 5$ snake_case', 'Only $ here', '\\$a_1\\$', 'No sign at all: a_1']) equal(formulas(s), s);
  equal(formulas('Take $B_3$, then $$x^2$$.'), 'Take B₃, then x².');
  equal(formulas('A set $x$, cut $\\frac{a'), 'A set x, cut ');
  equal(formulas('…c_1 + d$ is the rest, $x$ too'), '…is the rest, x too');
});
await check('broken or endless ones come to an end, and never to nothing', () => {
  const t0 = Date.now();
  for (const s of ['{'.repeat(599), '\\', '}', '\\frac', '\\sqrt[', '^', '_', '\\left', 'x^{']) ok(formulas(`$${s}$`).length, s.slice(0, 9));
  for (const s of ['$'.repeat(20000), '$a_'.repeat(20000), '…' + '_ '.repeat(50000), '`'.repeat(5000) + '$a$', '$a$ '.repeat(9000)]) formulas(s);
  ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});
await check('the first line of a note and the place a search found have them as they are read', async () => {
  const p = await t.page({ body: '' }), said = await p.evaluate(async () => {
    const { asRead, opening } = await import('/ui/js/mind/folders.js');
    return [asRead('The **group** $B_3$ acts on $[0,1)$ and [[Braids|on braids]].'), asRead('Let $a_1 * b_2$ and $c_1 * d_2$ be *two* of them'),
      opening('Every braid on three strands is a word in the two generators, and the group $B_3$ they make is told in one line of two letters, $\\sigma_1 \\sig')];
  });
  equal(said, ['The group B₃ acts on [0,1) and on braids.', 'Let a₁ ∗ b₂ and c₁ ∗ d₂ be two of them', 'Every braid on three strands is a word in the two generators, and the group B₃ they make is told in one line of two letters…']);
});
await t.finish();
