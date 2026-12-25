// A formula where only a piece of a note is shown: it is read, not spelled. What is no formula stays as it was typed.
// No archive, no server and no page: what the pages make of it is asked in ui-morning.mjs.
import { equal, ok } from './helpers/bare.mjs';
import { createRunner } from './ui-harness.mjs';
import { formula, formulas } from '../ui/js/formula.js';

const { check, finish } = createRunner();
await check('signs, letters above and below, fractions and roots', () => {
  const said = [
    ['B_3', 'B₃'], ['x^2 + y^2 = z^2', 'x² + y² = z²'], ['\\alpha_i \\in \\mathbb{R}^n', 'αᵢ ∈ ℝⁿ'], ['\\frac{a+b}{2}', '(a+b)/2'], ['\\sqrt{x^2+1}', '√(x²+1)'], ['\\sqrt[3]{8}', '∛8'],
    ['\\sum_{i=1}^{n} a_i', '∑ᵢ₌₁ⁿ aᵢ'], ['\\forall x \\exists y\\, (x < y)', '∀x ∃y (x < y)'], ['P(A \\mid B)', 'P(A | B)'], ['\\left( \\frac{a}{b} \\right)', '(a/b)'], ['\\sin x', 'sin x'], ['\\neg p \\lor q', '¬p ∨ q'],
    ['90^\\circ', '90°'], ["f'(x)", 'f′(x)'], ['p*q', 'p∗q'], ['\\hat{p}', 'p\u0302'], ['\\text{if } x > 0', 'if x > 0'], ['\\{1, 2\\}', '{1, 2}'], ['x_{\\text{new}}', 'x_new'], ['e^{-\\lambda t}', 'e^(−λ t)'],
    ['\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}', 'a = b; c = d'],
  ];
  equal(said.map(([tex]) => formula(tex)), said.map(([, words]) => words));
});
await check('money, code and a lone sign are no formulas, and one that was cut off is left out', () => {
  for (const s of ['It cost $5 and then $6 more.', 'Set `$ONE/a:$TWO` first.', 'costs 5$ snake_case', 'Only $ here', '\\$a_1\\$', 'No sign at all: a_1']) equal(formulas(s), s);
  equal(formulas('Take $B_3$, then $$x^2$$.'), 'Take B₃, then x².');
  equal(formulas('A set $x$, cut $\\frac{a…'), 'A set x, cut …'); equal(formulas('and $$\\alpha_1 + \\bet…'), 'and …'); equal(formulas('…\\alpha_1 + \\beta_2$$ right before'), '…right before');
  equal(formulas('…c_1 + d$ is the rest, $x$ too'), '…is the rest, x too');
});
await check('words are never taken for the rest of a formula', () => {
  for (const s of ['It cost $5 for _really_ good tea, and $6 for my_item at the shop[^1].…', 'Run `$HOME/my_dir` now', 'Run `$HOME/my_dir` now and set `$ONE_A:$TWO_B` first…', 'See [a link $5](https://example.com/my_page) and more…', '…item_a item_b costs 5$ right before', 'a price $5 for my_item and ', 'It cost $6 more at the market, while 5$ stays plain.']) equal(formulas(s), s);
  equal(formula('\\alpha + \\beta = \\gamma'), 'α + β = γ'); equal(formula('\\alpha \\text{ is real}'), 'α is real'); equal(formula('A^*'), 'A∗');
});
await check('broken or endless ones come to an end, and never to nothing', () => {
  const t0 = Date.now();
  for (const s of ['{'.repeat(599), '\\', '}', '\\frac', '\\sqrt[', '^', '_', '\\left', 'x^{']) ok(formulas(`$${s}$`).length, s.slice(0, 9));
  for (const s of ['$'.repeat(20000), '$a_'.repeat(20000), '…' + '_ '.repeat(50000), '`'.repeat(5000) + '$a$', '$a$ '.repeat(9000)]) formulas(s);
  ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});
process.exit(finish());
