// Formatting words in the Studio: *, **, <u>…</u>, ==…==, across paragraphs, verse,
// headings, partial overlaps, splitting, unclosed openers, caret word, and single-step undo.
import { EditorSelection, EditorState } from '../ui/vendor/codemirror/state.js';
import { history, undo } from '../ui/vendor/codemirror/commands.js';
import { bodyOf, join, manuscript, section } from '../ui/studio/text.js';
import { pieces } from '../ui/studio/setting.js';
import { activeFormats, activeFormatsInText, formatKeyKind, hasFormattableText, toggleFormat, toggleFormatInText } from '../ui/studio/format.js';
import { blocksOf, CALL, headOf, INLINE, ITEM, linksByName, NOTE_DEF, opensPage, TASK_MARK } from '../ui/js/mind/markdown.js';
import { entity } from '../ui/js/mind/html.js';

// Parse each line with setting.js's real inline parser: asserts zero literal markup leaks
// and returns the rendered style set for each requested word.
function verifyRendered(docText, expectedByWord, label) {
  const seen = new Map();
  for (const line of docText.split('\n')) {
    const parts = pieces(line, 0, [], { open: true });
    const hidden = new Uint8Array(line.length);
    const styles = Array.from({ length: line.length }, () => new Set());
    for (const p of parts) {
      for (let i = p.from; i < p.from + (p.a || 0); i++) hidden[i] = 1;
      for (let i = p.to - (p.b || 0); i < p.to; i++) hidden[i] = 1;
      const tags = p.kind === 'both' ? ['em', 'strong'] : [p.kind];
      for (let i = p.from + (p.a || 0); i < p.to - (p.b || 0); i++) {
        for (const t of tags) styles[i].add(t);
      }
    }
    let visible = '';
    const visStyles = [];
    for (let i = 0; i < line.length; i++) {
      if (hidden[i]) continue;
      visible += line[i];
      visStyles.push(styles[i]);
    }
    if (/[*]|<\/?u>|==/i.test(visible)) {
      throw new Error(`${label}: literal markup visible in setting.js: ${JSON.stringify(visible)} (raw: ${JSON.stringify(line)})`);
    }
    for (const word of Object.keys(expectedByWord)) {
      const idx = visible.indexOf(word);
      if (idx < 0) continue;
      const got = [...visStyles[idx]].sort();
      seen.set(word, got);
    }
  }
  for (const [word, want] of Object.entries(expectedByWord)) {
    equal(seen.get(word) || null, [...want].sort(), `${label}: rendered styles for "${word}"`);
  }
}

let passed = 0, failed = 0;
function equal(a, b, what) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
}
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + ' — ' + e.message);
  }
}

function make(body, title = 'Salt') {
  const doc = join([{ kind: 'chapter', n: 1, title }], { '01': body });
  let state = EditorState.create({ doc, extensions: [manuscript, history()] });
  const dispatch = (tr) => { state = tr.state; };
  const bodyStart = () => section(state, 0).body;
  return {
    get state() { return state; },
    text: () => bodyOf(state, section(state, 0)),
    sel: () => {
      const { from, to } = state.selection.main;
      return state.sliceDoc(from, to);
    },
    pick(needle, endNeedle) {
      const b = bodyOf(state, section(state, 0));
      const a = b.indexOf(needle);
      if (a < 0) throw new Error('missing: ' + needle);
      const z = endNeedle ? b.indexOf(endNeedle, a) + endNeedle.length : a + needle.length;
      if (z < a) throw new Error('missing end: ' + endNeedle);
      const off = bodyStart();
      state = state.update({ selection: EditorSelection.range(off + a, off + z) }).state;
    },
    pickRange(a, b) {
      const off = bodyStart();
      state = state.update({ selection: EditorSelection.range(off + a, off + b) }).state;
    },
    caret(needle, delta = 0) {
      const b = bodyOf(state, section(state, 0));
      const a = b.indexOf(needle);
      if (a < 0) throw new Error('missing: ' + needle);
      const off = bodyStart();
      state = state.update({ selection: EditorSelection.cursor(off + a + delta) }).state;
    },
    toggle(kind) { toggleFormat(kind)({ state, dispatch }); },
    active: () => activeFormats(state),
    undo() { undo({ state, dispatch }); },
  };
}

check('each of the four signs wraps, reports active, unwraps, and undoes in one step', () => {
  for (const [kind, open, close] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const ed = make('The carts stood ready.');
    ed.pick('carts');
    equal(ed.active()[kind], false, kind + ' starts off');
    ed.toggle(kind);
    equal(ed.text(), `The ${open}carts${close} stood ready.`, kind + ' wrapped');
    equal(ed.sel(), 'carts', kind + ' keeps words selected');
    equal(ed.active()[kind], true, kind + ' active');
    ed.toggle(kind);
    equal(ed.text(), 'The carts stood ready.', kind + ' unwrapped');
    equal(ed.active()[kind], false, kind + ' off again');
    ed.undo();
    equal(ed.text(), `The ${open}carts${close} stood ready.`, kind + ' undo unwrap');
    ed.undo();
    equal(ed.text(), 'The carts stood ready.', kind + ' undo wrap');
  }
});

check('combining all four dresses on one phrase toggles each independently', () => {
  const ed = make('The carts stood ready.');
  ed.pick('carts stood');
  for (const k of ['em', 'strong', 'underline', 'mark']) ed.toggle(k);
  equal(ed.active(), { em: true, strong: true, underline: true, mark: true }, 'all four active');
  ed.toggle('underline');
  equal(ed.active(), { em: true, strong: true, underline: false, mark: true }, 'underline off');
  ed.toggle('strong');
  equal(ed.active(), { em: true, strong: false, underline: false, mark: true }, 'bold off');
  ed.toggle('mark');
  equal(ed.active(), { em: true, strong: false, underline: false, mark: false }, 'mark off');
  equal(ed.text(), 'The *carts stood* ready.', 'only italic remains');
  ed.toggle('em');
  equal(ed.text(), 'The carts stood ready.', 'all off');

  const ed2 = make('Hello *world*');
  ed2.pick('Hello *world*');
  ed2.toggle('underline');
  equal(ed2.text(), '<u>Hello *world*</u>', 'wrapping italic with underline never crosses tags');
  ed2.pick('world');
  ed2.toggle('underline');
  equal(ed2.text(), '<u>Hello</u> *world*', 'splitting underline at italic boundary never crosses tags');
});

check('spaces at the edges stay outside every sign', () => {
  for (const [kind, open, close] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const ed = make('Before  carts stood  after.');
    ed.pick('  carts stood  ');
    ed.toggle(kind);
    equal(ed.text(), `Before  ${open}carts stood${close}  after.`, kind + ' spaces outside');
  }
});

check('over several paragraphs every paragraph gets its own pair and one undo reverts all', () => {
  const src = 'First paragraph here.\n\nSecond paragraph here.\n\nThird.';
  for (const [kind, open, close] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const ed = make(src);
    ed.pick('First', 'Third.');
    ed.toggle(kind);
    equal(ed.text(), `${open}First paragraph here.${close}\n\n${open}Second paragraph here.${close}\n\n${open}Third.${close}`, kind + ' per paragraph');
    equal(ed.active()[kind], true, kind + ' active across all paragraphs');
    ed.undo();
    equal(ed.text(), src, kind + ' one undo reverts all paragraphs');
  }
});

check('mixed paragraphs turn all on first, then all off, without doubling the already formatted one', () => {
  const ed = make('*First paragraph.*\n\nSecond paragraph.');
  ed.pick('First', 'Second paragraph.');
  equal(ed.active().em, false, 'mixed is not active');
  ed.toggle('em');
  equal(ed.text(), '*First paragraph.*\n\n*Second paragraph.*', 'no doubled stars');
  equal(ed.active().em, true, 'all active now');
  ed.toggle('em');
  equal(ed.text(), 'First paragraph.\n\nSecond paragraph.', 'both cleared');
  ed.undo();
  equal(ed.text(), '*First paragraph.*\n\n*Second paragraph.*', 'one undo');
});

check('verse with single line breaks wraps each line cleanly and unwraps/splits existing cross-line italics', () => {
  const verse = 'Salt went out of the water,\nand it lay a year\nand a day.';
  const ed = make(verse);
  ed.pick('Salt', 'a day.');
  ed.toggle('em');
  equal(ed.text(), '*Salt went out of the water,*\n*and it lay a year*\n*and a day.*', 'each verse line wrapped');
  ed.undo();
  equal(ed.text(), verse, 'one undo');

  const cross = '*Salt went out of the water,\nand it lay a year\nand a day.*';
  const ed2 = make(cross);
  ed2.pick('Salt', 'a day.');
  equal(ed2.active().em, true, 'cross-line italic detected');
  ed2.toggle('em');
  equal(ed2.text(), verse, 'cross-line italic unwrapped cleanly');
  ed2.undo();
  equal(ed2.text(), cross, 'one undo');

  const ed3 = make(cross);
  ed3.pick('and it lay a year');
  equal(ed3.active().em, true, 'middle line of cross-line italic detected');
  ed3.toggle('em');
  equal(ed3.text(), '*Salt went out of the water,*\nand it lay a year\n*and a day.*', 'middle line split out cleanly');
  ed3.undo();
  equal(ed3.text(), cross, 'one undo');

  // Extending past a cross-line closing star leaves no unmatched stars and toggles cleanly back off.
  const partial = 'START *silver\nwater* flows END';
  const ed4 = make(partial);
  ed4.pick('water', 'flows');
  equal(ed4.active().em, false, 'partial cross-line overlap is not fully italic');
  ed4.toggle('em');
  equal(ed4.text(), 'START *silver*\n*water flows* END', 'extends through flows, leaving END outside and both lines closed');
  equal(ed4.active().em, true, 'selection now italic');
  ed4.toggle('em');
  equal(ed4.text(), 'START *silver*\nwater flows END', 'second toggle removes italic cleanly without stray stars');
  ed4.undo();
  equal(ed4.text(), 'START *silver*\n*water flows* END', 'undo restores extended italics');
  ed4.undo();
  equal(ed4.text(), partial, 'second undo restores original cross-line span');

  // Toggling bold twice across a cross-line italic span preserves italics on every line.
  const ed5 = make(partial);
  ed5.pick('silver', 'water');
  equal(ed5.active().em, true, 'cross-line italic active across silver/water');
  ed5.toggle('strong');
  equal(ed5.text(), 'START ***silver***\n***water*** flows END', 'bold added while keeping italics on both lines');
  equal(ed5.active(), { em: true, strong: true, underline: false, mark: false }, 'both em and strong active');
  ed5.toggle('strong');
  equal(ed5.text(), 'START *silver*\n*water* flows END', 'bold removed without losing original italics');
  equal(ed5.active(), { em: true, strong: false, underline: false, mark: false }, 'em still active');
  ed5.undo();
  ed5.undo();
  equal(ed5.text(), partial, 'two undos restore original cross-line span');

  // Cross-line <u> and == also normalize cleanly when partially overlapped or styled with another format.
  const uCross = 'START <u>silver\nwater</u> flows END';
  const ed6 = make(uCross);
  ed6.pick('water', 'flows');
  ed6.toggle('underline');
  equal(ed6.text(), 'START <u>silver</u>\n<u>water flows</u> END', 'cross-line underline extends cleanly');
  ed6.toggle('underline');
  equal(ed6.text(), 'START <u>silver</u>\nwater flows END', 'cross-line underline toggles off cleanly');

  const mCross = 'START ==silver\nwater== flows END';
  const ed7 = make(mCross);
  ed7.pick('silver', 'water');
  equal(ed7.active().mark, true, 'cross-line mark detected');
  ed7.toggle('em');
  equal(ed7.text(), 'START *==silver==*\n*==water==* flows END', 'italic inside cross-line mark keeps mark intact');
  verifyRendered(ed7.text(), { START: [], silver: ['em', 'mark'], water: ['em', 'mark'], flows: [], END: [] }, 'cross-line mark + em');
  ed7.toggle('em');
  equal(ed7.text(), 'START ==silver==\n==water== flows END', 'italic removed cleanly from cross-line mark');
  verifyRendered(ed7.text(), { START: [], silver: ['mark'], water: ['mark'], flows: [], END: [] }, 'cross-line mark after em off');

  // Overlapping a different format across a verse boundary nests cleanly with zero visible markup.
  const edU = make(partial);
  edU.pick('water', 'flows');
  edU.toggle('underline');
  equal(edU.text(), 'START *silver*\n<u>*water* flows</u> END', 'underline overlapping cross-line italic nests cleanly');
  verifyRendered(edU.text(), { START: [], silver: ['em'], water: ['em', 'u'], flows: ['u'], END: [] }, 'cross-line em + underline');
  edU.toggle('underline');
  equal(edU.text(), 'START *silver*\n*water* flows END', 'second underline toggle recovers italics');
  verifyRendered(edU.text(), { START: [], silver: ['em'], water: ['em'], flows: [], END: [] }, 'cross-line em after underline off');
  edU.undo();
  edU.undo();
  equal(edU.text(), partial, 'two undos restore original cross-line italic');

  const edM = make(partial);
  edM.pick('water', 'flows');
  edM.toggle('mark');
  equal(edM.text(), 'START *silver*\n==*water* flows== END', 'mark overlapping cross-line italic nests cleanly');
  verifyRendered(edM.text(), { START: [], silver: ['em'], water: ['em', 'mark'], flows: ['mark'], END: [] }, 'cross-line em + mark');
  edM.toggle('mark');
  equal(edM.text(), 'START *silver*\n*water* flows END', 'second mark toggle recovers italics');

  const edRevU = make(uCross);
  edRevU.pick('water', 'flows');
  edRevU.toggle('em');
  equal(edRevU.text(), 'START <u>silver</u>\n*<u>water</u> flows* END', 'italic overlapping cross-line underline nests cleanly');
  verifyRendered(edRevU.text(), { START: [], silver: ['u'], water: ['em', 'u'], flows: ['em'], END: [] }, 'cross-line u + em');
  edRevU.toggle('em');
  equal(edRevU.text(), 'START <u>silver</u>\n<u>water</u> flows END', 'second italic toggle recovers underline');

  const edRevM = make(mCross);
  edRevM.pick('water', 'flows');
  edRevM.toggle('em');
  equal(edRevM.text(), 'START ==silver==\n*==water== flows* END', 'italic overlapping cross-line mark nests cleanly');
  verifyRendered(edRevM.text(), { START: [], silver: ['mark'], water: ['em', 'mark'], flows: ['em'], END: [] }, 'cross-line mark + partial em');
  edRevM.toggle('em');
  equal(edRevM.text(), 'START ==silver==\n==water== flows END', 'second italic toggle recovers mark');

  // Single-line crossing overlap and intraword mixed overlap never leak literal markup.
  const edCross1 = make('*one two* three');
  edCross1.pick('two', 'three');
  edCross1.toggle('underline');
  verifyRendered(edCross1.text(), { one: ['em'], two: ['em', 'u'], three: ['u'] }, 'single-line crossing em + underline');
  edCross1.toggle('underline');
  verifyRendered(edCross1.text(), { one: ['em'], two: ['em'], three: [] }, 'single-line crossing em after underline off');

  const edIntra = make('foo<u>water</u> flows END');
  edIntra.pick('water', 'flows');
  edIntra.toggle('em');
  verifyRendered(edIntra.text(), { foo: [], water: ['em', 'u'], flows: ['em'], END: [] }, 'intraword u + em');
  edIntra.toggle('em');
  verifyRendered(edIntra.text(), { foo: [], water: ['u'], flows: [], END: [] }, 'intraword u after em off');

  // Partial-word mixed-format overlaps widen cleanly to whole words so Obsidian, Pandoc, and setting.js agree.
  const cases = [
    ['START *silver\nwater* flows END', 'ter', 'fl', 'strong', 'START *silver*\n***water*** **flows** END', 'START *silver*\n*water* flows END', { START: [], silver: ['em'], water: ['em', 'strong'], flows: ['strong'], END: [] }],
    ['START *silver\nwater* flows END', 'ter', 'fl', 'mark', 'START *silver*\n==*water* flows== END', 'START *silver*\n*water* flows END', { START: [], silver: ['em'], water: ['em', 'mark'], flows: ['mark'], END: [] }],
    ['START *silver\nwater* flows END', 'ter', 'fl', 'underline', 'START *silver*\n<u>*water* flows</u> END', 'START *silver*\n*water* flows END', { START: [], silver: ['em'], water: ['em', 'u'], flows: ['u'], END: [] }],
    ['START **silver\nwater** flows END', 'ter', 'fl', 'em', 'START **silver**\n***water*** *flows* END', 'START **silver**\n**water** flows END', { START: [], silver: ['strong'], water: ['em', 'strong'], flows: ['em'], END: [] }],
    ['START <u>silver\nwater</u> flows END', 'ter', 'fl', 'em', 'START <u>silver</u>\n*<u>water</u> flows* END', 'START <u>silver</u>\n<u>water</u> flows END', { START: [], silver: ['u'], water: ['em', 'u'], flows: ['em'], END: [] }],
    ['START ==silver\nwater== flows END', 'ter', 'fl', 'em', 'START ==silver==\n*==water== flows* END', 'START ==silver==\n==water== flows END', { START: [], silver: ['mark'], water: ['em', 'mark'], flows: ['em'], END: [] }],
    ['START *silver\nwater* flows END', 'er', 'wa', 'strong', 'START ***silver***\n***water*** flows END', 'START *silver*\n*water* flows END', { START: [], silver: ['em', 'strong'], water: ['em', 'strong'], flows: [], END: [] }],
    ['*water* flows', 'ter', 'fl', 'strong', '***water*** **flows**', '*water* flows', { water: ['em', 'strong'], flows: ['strong'] }],
    ['*water* flows', 'ter', 'fl', 'mark', '==*water* flows==', '*water* flows', { water: ['em', 'mark'], flows: ['mark'] }],
    ['*water* flows', 'ter', 'fl', 'underline', '<u>*water* flows</u>', '*water* flows', { water: ['em', 'u'], flows: ['u'] }],
    ['**water** flows', 'ter', 'fl', 'em', '***water*** *flows*', '**water** flows', { water: ['em', 'strong'], flows: ['em'] }],
    ['*water*', 'wa', 'wa', 'strong', '***water***', '*water*', { water: ['em', 'strong'] }],
    ['*water*', 'ter', 'ter', 'strong', '***water***', '*water*', { water: ['em', 'strong'] }],
    ['*water*', 'ate', 'ate', 'strong', '***water***', '*water*', { water: ['em', 'strong'] }],
    ['***water***', 'ter', 'ter', 'strong', '*water*', '***water***', { water: ['em'] }],
    ['foo*bar*baz', 'bar', 'bar', 'mark', '==foo*bar*baz==', 'foo*bar*baz', { foo: ['mark'], bar: ['em', 'mark'], baz: ['mark'] }],
    ['*water*flows', 'ter', 'fl', 'strong', '***waterflows***', '*waterflows*', { waterflows: ['em', 'strong'] }],
    ['*water* fl*ows*', 'ter', 'fl', 'strong', '***water*** ***flows***', '*water* *flows*', { water: ['em', 'strong'], flows: ['em', 'strong'] }],
    ['*water* fl*ows*', 'ter', 'fl', 'mark', '==*water* fl*ows*==', '*water* fl*ows*', { water: ['em', 'mark'], fl: ['mark'], ows: ['em', 'mark'] }],
    ['*water* fl*ows*', 'ter', 'fl', 'underline', '<u>*water* fl*ows*</u>', '*water* fl*ows*', { water: ['em', 'u'], fl: ['u'], ows: ['em', 'u'] }],
    ['**water** fl**ows**', 'ter', 'fl', 'em', '***water*** ***flows***', '**water** **flows**', { water: ['em', 'strong'], flows: ['em', 'strong'] }],
    ['wa*ter* fl*ows*', 'ter', 'fl', 'strong', '***water*** ***flows***', '*water* *flows*', { water: ['em', 'strong'], flows: ['em', 'strong'] }],
    ['START *silver\nwater* fl*ows* END', 'ter', 'fl', 'strong', 'START *silver*\n***water*** ***flows*** END', 'START *silver*\n*water* *flows* END', { START: [], silver: ['em'], water: ['em', 'strong'], flows: ['em', 'strong'], END: [] }],
    ['a*b*c', 'a', 'c', 'strong', '***abc***', '*abc*', { abc: ['em', 'strong'] }],
  ];
  for (const [src, a, b, kind, want1, want2, rendered] of cases) {
    const ed = make(src);
    ed.pick(a, b);
    ed.toggle(kind);
    equal(ed.text(), want1, `${kind} on ${a}..${b} in ${JSON.stringify(src)}`);
    if (/\*{4,}|={3,}/.test(ed.text())) throw new Error('colliding delimiter run in ' + JSON.stringify(ed.text()));
    verifyRendered(ed.text(), rendered, `${kind} on ${a}..${b}`);
    ed.toggle(kind);
    equal(ed.text(), want2, `second ${kind} on ${a}..${b} restores cleanly`);
    ed.undo();
    ed.undo();
    equal(ed.text(), src, `two undos restore ${JSON.stringify(src)}`);
  }

  // Caret inside a word of a cross-line italic span preserves the companion line.
  const ed8 = make(partial);
  ed8.caret('water', 2);
  ed8.toggle('strong');
  equal(ed8.text(), 'START *silver*\n***water*** flows END', 'caret bold on cross-line italic word keeps companion closed');
  ed8.toggle('strong');
  equal(ed8.text(), 'START *silver*\n*water* flows END', 'second caret bold restores italics on both lines');
  ed8.undo();
  ed8.undo();
  equal(ed8.text(), partial, 'undo restores original cross-line span');

  // Unclosed paragraph-start star across verse lines closes companion line when splitting.
  const openVerse = '*silver\nwater flows';
  const ed9 = make(openVerse);
  ed9.pick('water');
  equal(ed9.active().em, true, 'unclosed cross-line italic detected on second line');
  ed9.toggle('em');
  equal(ed9.text(), '*silver*\nwater *flows*', 'splitting unclosed cross-line italic preserves surrounding italics');
  ed9.undo();
  equal(ed9.text(), openVerse, 'one undo restores unclosed cross-line italic');
});

check('half-overlapping and adjacent dress is merged, never ****', () => {
  const ed1 = make('one **two three** four');
  ed1.pick('three** four');
  ed1.toggle('strong');
  equal(ed1.text(), 'one **two three four**', 'half-overlap bold merged');
  ed1.undo();
  equal(ed1.text(), 'one **two three** four', 'one undo');

  const ed2 = make('**one**two');
  ed2.pick('two');
  ed2.toggle('strong');
  equal(ed2.text(), '**onetwo**', 'adjacent bold merged, never ****');

  const ed3 = make('one *two three* four');
  ed3.pick('one *two');
  ed3.toggle('em');
  equal(ed3.text(), '*one two three* four', 'half-overlap italic merged');

  const ed4 = make('one <u>two three</u> four');
  ed4.pick('three</u> four');
  ed4.toggle('underline');
  equal(ed4.text(), 'one <u>two three four</u>', 'half-overlap underline merged');

  const ed5 = make('one ==two three== four');
  ed5.pick('three== four');
  ed5.toggle('mark');
  equal(ed5.text(), 'one ==two three four==', 'half-overlap mark merged');
});

check('taking dress off part of a longer passage splits it properly with spaces outside', () => {
  const ed1 = make('*one two three*');
  ed1.pick('two');
  equal(ed1.active().em, true, 'middle active');
  ed1.toggle('em');
  equal(ed1.text(), '*one* two *three*', 'italic split middle');
  ed1.undo();
  equal(ed1.text(), '*one two three*', 'one undo');

  const ed2 = make('*one two three*');
  ed2.pick('one');
  ed2.toggle('em');
  equal(ed2.text(), 'one *two three*', 'italic split start');

  const ed3 = make('*one two three*');
  ed3.pick('three');
  ed3.toggle('em');
  equal(ed3.text(), '*one two* three', 'italic split end');

  const ed4 = make('<u>one two three</u>');
  ed4.pick('two');
  ed4.toggle('underline');
  equal(ed4.text(), '<u>one</u> two <u>three</u>', 'underline split');

  const ed5 = make('==one two three==');
  ed5.pick('two');
  ed5.toggle('mark');
  equal(ed5.text(), '==one== two ==three==', 'mark split');

  const ed6 = make('***one two***');
  ed6.pick('two');
  ed6.toggle('em');
  equal(ed6.text(), '***one*** **two**', 'bold+italic split avoids broken ***one* two**');
});

check('half of a word that is slanted already splits or extends cleanly', () => {
  const ed1 = make('*unbelievable*');
  ed1.pick('believ');
  equal(ed1.active().em, true, 'inside slanted word is active');
  ed1.toggle('em');
  equal(ed1.text(), '*un*believ*able*', 'half of slanted word split cleanly');
  ed1.undo();
  equal(ed1.text(), '*unbelievable*', 'one undo');

  const ed2 = make('*hello* world');
  ed2.pick('llo* wor');
  equal(ed2.active().em, false, 'half slanted + half plain is not active');
  ed2.toggle('em');
  equal(ed2.text(), '*hello wor*ld', 'half of slanted word extended cleanly');

  const ed3 = make('_unbelievable_');
  ed3.pick('believ');
  ed3.toggle('em');
  equal(ed3.text(), '*un*believ*able*', 'underscore split intraword switches to valid *');
});

check('unclosed star or sign at the beginning of a chosen paragraph is used or removed, never doubled', () => {
  const ed1 = make('*The rain fell all night.');
  ed1.pick('The rain fell all night.');
  equal(ed1.active().em, true, 'unclosed star detected as italic');
  ed1.toggle('em');
  equal(ed1.text(), 'The rain fell all night.', 'lone star removed, not doubled');
  ed1.undo();
  equal(ed1.text(), '*The rain fell all night.', 'one undo');

  const ed2 = make('*The rain fell all night.');
  ed2.pick('all night.');
  ed2.toggle('em');
  equal(ed2.text(), '*The rain fell* all night.', 'lone star used to close earlier words');

  const ed3 = make('*The rain fell.\n\nThe wind rose.');
  ed3.pick('The rain', 'The wind rose.');
  ed3.toggle('em');
  equal(ed3.text(), '*The rain fell.*\n\n*The wind rose.*', 'lone star used and closed across paragraphs');

  const ed4 = make('**Bold never closed.');
  ed4.pick('Bold never closed.');
  ed4.toggle('strong');
  equal(ed4.text(), 'Bold never closed.', 'unclosed ** removed');

  const ed5 = make('<u>Under never closed.');
  ed5.pick('Under never closed.');
  ed5.toggle('underline');
  equal(ed5.text(), 'Under never closed.', 'unclosed <u> removed');

  const ed6 = make('==Mark never closed.');
  ed6.pick('Mark never closed.');
  ed6.toggle('mark');
  equal(ed6.text(), 'Mark never closed.', 'unclosed == removed');
});

check('headings, quotes, lists, breaks, and unrelated spans on the same line stay intact', () => {
  const ed1 = make('## The Harbour\n\n> Quoted line\n\n- List item\n\n***\n\nPlain.');
  ed1.pick('Harbour');
  ed1.toggle('em');
  equal(ed1.text().split('\n')[0], '## The *Harbour*', 'heading words formatted without breaking ##');
  ed1.undo();
  ed1.pick('The Harbour', 'Plain.');
  ed1.toggle('underline');
  equal(ed1.text(), '## <u>The Harbour</u>\n\n> <u>Quoted line</u>\n\n- <u>List item</u>\n\n***\n\n<u>Plain.</u>', 'block signs and break preserved');

  const ed2 = make('She read _Ulysses_ and 5 * 3 and \\*star\\* and the shore.');
  ed2.pick('the shore');
  ed2.toggle('em');
  equal(ed2.text(), 'She read _Ulysses_ and 5 * 3 and \\*star\\* and *the shore*.', 'unrelated spans and math untouched');
});

check('with nothing chosen, keys act on the word at the caret or insert a pair at empty space', () => {
  for (const [kind, open, close] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const ed = make('First paragraph.');
    ed.caret('First', 2);
    ed.toggle(kind);
    equal(ed.text(), `${open}First${close} paragraph.`, kind + ' word at caret on');
    equal(ed.state.selection.main.empty, true, kind + ' caret stays collapsed');
    ed.toggle(kind);
    equal(ed.text(), 'First paragraph.', kind + ' word at caret off');
    ed.undo();
    equal(ed.text(), `${open}First${close} paragraph.`, kind + ' undo');
  }
  // Inserting empty pair at space and closing on second press for underline and mark.
  const edU = make('One ');
  edU.caret('One ', 4);
  edU.toggle('underline');
  equal(edU.text(), 'One <u></u>', 'empty underline pair');
  edU.toggle('underline');
  equal(edU.text(), 'One ', 'empty underline pair removed on second press');

  const edM = make('One ');
  edM.caret('One ', 4);
  edM.toggle('mark');
  equal(edM.text(), 'One ====', 'empty mark pair');
  edM.toggle('mark');
  equal(edM.text(), 'One ', 'empty mark pair removed on second press');
});

check('format only prose, preserving destinations, code and table syntax', () => {
  for (const [kind, left, right] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const f = t => left + t + right;
    const table = '| Left | Right |\n| --- | --- |\n| Red | Blue |';
    for (const [src, pick, expected = src] of [
      ['See [[Other]] now.', 'Other', 'See ' + f('[[Other]]') + ' now.'],
      ['[[Other|the other]]', 'Other'],
      ['[[Other|the other]]', 'the other', '[[Other|' + f('the other') + ']]'],
      ['[here](https://a.b/c_d)', 'c_d'],
      ['See [here](url)', 'See [he', f('See') + ' [' + f('he') + 're](url)'],
      ['https://a.b/c_d', 'c_d'], ['![alt](pic.png)', 'alt'],
      ['<span>word</span>', 'span'], ['[^note]', 'note'],
      [table, table, table.replace(/Left|Right|Red|Blue/g, f)],
      [table, 'Red | Blue', table.replace(/Red|Blue/g, f)],
      ['```js\nword\n```', 'word'],
      ['Use `**foo**` here', 'Use `**foo**` here', f('Use') + ' `**foo**` ' + f('here')],
      ['%%secret%%', 'secret'], ['A %%secret%% B', 'A %%secret%% B', f('A %%secret%% B')],
    ]) {
      const ed = make(src);
      ed.pick(pick);
      ed.toggle(kind);
      equal(ed.text(), expected, kind + ' on ' + src);
      if (expected !== src) {
        equal(ed.active()[kind], true, kind + ' active ' + src);
        ed.toggle(kind);
        equal(ed.text(), src, kind + ' off ' + src);
        ed.undo();
        equal(ed.text(), expected, kind + ' undo ' + src);
      }
    }
  }
});

check('review regressions: outer dress over protected tokens, money vs math, URL caret, 1-col tables, inline triple backticks', () => {
  // 1. Existing outer formatting wrapping footnote, link, inline code, margin note
  {
    const ed = make('*The sea was calm[^1] all night long.*');
    ed.pick('*The sea was calm[^1] all night long.*');
    equal(ed.active().em, true, 'outer em over footnote active');
    ed.toggle('em');
    equal(ed.text(), 'The sea was calm[^1] all night long.', 'outer em over footnote removed cleanly');
    ed.toggle('em');
    equal(ed.text(), '*The sea was calm[^1] all night long.*', 're-toggling em over footnote restores cleanly');
  }
  {
    const ed = make('**Read [this chronicle](https://example.org/chronicle_2) carefully.**');
    ed.pick('**Read [this chronicle](https://example.org/chronicle_2) carefully.**');
    equal(ed.active().strong, true, 'outer strong over link active');
    ed.toggle('strong');
    equal(ed.text(), 'Read [this chronicle](https://example.org/chronicle_2) carefully.', 'outer strong over link removed cleanly');
  }
  {
    const ed = make('*Use `foo` here.*');
    ed.pick('*Use `foo` here.*');
    equal(ed.active().em, true, 'outer em over inline code active');
    ed.toggle('em');
    equal(ed.text(), 'Use `foo` here.', 'outer em over inline code removed cleanly');
  }
  {
    const ed = make('<u>The sea[^1] was calm</u>');
    ed.pick('was calm');
    equal(ed.active().underline, true, 'partial underline after footnote active');
    ed.toggle('underline');
    equal(ed.text(), '<u>The sea</u>[^1] was calm', 'partial underline after footnote splits without doubling <u>');
  }
  {
    const ed = make('==The sea<!-- note --> was calm==');
    ed.pick('was calm');
    equal(ed.active().mark, true, 'partial mark after margin note active');
    ed.toggle('mark');
    equal(ed.text(), '==The sea==<!-- note --> was calm', 'partial mark after margin note splits cleanly');
  }
  {
    const ed = make('<u>Read [this chronicle](https://example.org/chronicle_2) carefully.</u>');
    ed.pick('carefully.');
    ed.toggle('underline');
    equal(ed.text(), '<u>Read</u> [<u>this chronicle</u>](https://example.org/chronicle_2) carefully.', 'partial underline off after link never crosses link brackets');
  }

  // 2. Two dollar amounts on one line are money, not math
  {
    const line = 'She paid $5 for the salt and $10 for the bread before winter.';
    for (const [kind, l, r] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
      const ed = make(line);
      ed.pick('salt');
      ed.toggle(kind);
      equal(ed.text(), line.replace('salt', l + 'salt' + r), kind + ' on word between dollar amounts');
      ed.toggle(kind);
      equal(ed.text(), line, kind + ' off word between dollar amounts');
    }
    const edAll = make(line);
    edAll.pick(line);
    edAll.toggle('em');
    equal(edAll.text(), '*' + line + '*', 'whole line with two dollar amounts wraps cleanly');
    edAll.toggle('em');
    equal(edAll.text(), line, 'whole line with two dollar amounts unwraps cleanly');
  }

  // 3. Caret at end of URL ending in / never corrupts URL
  {
    const line = 'Visit https://example.org/harbour/ when the fog lifts.';
    for (const kind of ['em', 'strong', 'underline', 'mark']) {
      const ed = make(line);
      ed.caret('harbour/', 'harbour/'.length);
      ed.toggle(kind);
      equal(ed.text(), line, kind + ' at end of URL ending in / leaves line unchanged');
    }
  }

  // 4. One-column Markdown table divider is never formatted
  {
    const tbl = '| SingleCol |\n| --- |\n| Alone |';
    const ed = make(tbl);
    ed.pick(tbl);
    ed.toggle('em');
    equal(ed.text(), '| *SingleCol* |\n| --- |\n| *Alone* |', 'one-column table divider untouched');
    ed.toggle('em');
    equal(ed.text(), tbl, 'one-column table round-trips');
  }

  // 5. Inline triple-backtick code span at start of line does not open a fence
  {
    const doc = '```code```\nNormal prose on the next line';
    const ed = make(doc);
    ed.pick('Normal');
    ed.toggle('em');
    equal(ed.text(), '```code```\n*Normal* prose on the next line', 'prose after inline triple backticks formats');
    ed.toggle('em');
    equal(ed.text(), doc, 'prose after inline triple backticks unformats');
  }

  // 6. Caret immediately before aliased wiki link and at end of word before pipe in unspaced table cell
  {
    const ed1 = make('[[Other|the other]]');
    ed1.caret('[[Other', 0);
    ed1.toggle('em');
    equal(ed1.text(), '**[[Other|the other]]', 'caret before aliased wiki link inserts empty pair');
    ed1.toggle('em');
    equal(ed1.text(), '[[Other|the other]]', 'second press removes empty pair before aliased wiki link');

    const ed2 = make('|Red|Blue|');
    ed2.caret('Red', 3);
    ed2.toggle('em');
    equal(ed2.text(), '|*Red*|Blue|', 'caret before pipe in unspaced table formats word');
    ed2.undo();
    equal(ed2.text(), '|Red|Blue|', 'undo restores unspaced table');
    ed2.caret('Red', 2);
    ed2.toggle('em');
    equal(ed2.text(), '|*Red*|Blue|', 'caret inside word before pipe formats');
    ed2.toggle('em');
    equal(ed2.text(), '|Red|Blue|', 'second press unformats word before pipe');
  }
});

check('the second press takes off what the first put on, in a link, a named wiki link and quotes inside a longer span', () => {
  for (const [line, from] of [
    ['**Read [this chronicle](https://example.org/chronicle_2) carefully.**', 'this chronicle'],
    ['**See [[Harbour|the northern quay]] tonight.**', 'the northern quay'],
    ['Read **[this chronicle](https://example.org/chronicle_2)** carefully.', 'Read **[this'],
    ['**dark [[Harbour|<u>dark water</u>]] quay**.', 'dark water'],
  ]) {
    const ed = make(line); ed.pick(from); ed.toggle('em');
    const on = ed.text(); if (on === line) throw new Error('nothing happened: ' + line);
    ed.toggle('em'); equal(ed.text(), line, 'after ' + on);
  }
  for (const line of ['**Read (*this chronicle*) carefully.**', '**He said “*dark water*” softly.**', '*Read (**this chronicle**) carefully.*']) {
    const inner = /\((.*)\)|“(.*)”/.exec(line), words = (inner[1] || inner[2]).replaceAll('*', ''), ed = make(line);
    ed.pick(words); ed.toggle(line.startsWith('**') ? 'em' : 'strong');
    equal(ed.text(), line.replace(inner[1] || inner[2], words), 'the inner signs go, the outer stay');
  }
});

check('two thousand made-up lines: no press ever shows a sign, changes a letter, or touches the other formats', () => {
  let seed = 11; const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  const one = (a) => a[rnd(a.length)], W = ['Read', 'this', 'chronicle', 'dark', 'water', 'quay', 'tonight', 'softly'], words = (n) => Array.from({ length: n }, () => one(W)).join(' ');
  const wraps = ['', '*', '**', '***', '<u>', '=='].map((x) => (s) => x + s + x.replace('<', '</')), own = () => one(wraps)(words(2));
  const middle = [() => words(2), () => `[${own()}](https://e.org/a_2)`, () => `[[Harbour|${own()}]]`, () => `(${own()})`, () => `“${own()}”`];
  const shown = (t) => {
    const hid = new Uint8Array(t.length), on = Array.from(t, () => new Set());
    for (const p of pieces(t, 0, [], { open: true })) {
      hid.fill(1, p.from, p.from + (p.a || 0)); hid.fill(1, p.to - (p.b || 0), p.to);
      for (const k of p.kind === 'both' ? ['em', 'strong'] : [p.kind]) for (let i = p.from + (p.a || 0); i < p.to - (p.b || 0); i++) on[i].add(k);
    }
    const at = [...t].flatMap((c, i) => hid[i] ? [] : [i]);
    return { words: at.map((i) => t[i]).join(''), on: at.map((i) => ['em', 'strong', 'u', 'mark'].filter((k) => on[i].has(k))) };
  };
  for (let n = 0; n < 2000; n++) {
    const p = [words(1), one(middle)(), words(1)], line = one([() => one(wraps)(p.join(' ')), () => p[0] + ' ' + one(wraps)(p[1]) + ' ' + p[2], () => one(wraps)(p[0] + ' ' + p[1]) + ' ' + p[2]])() + '.', was = shown(line);
    if (/\*|==|<\/?u>/.test(was.words)) continue;
    const at = [...line.matchAll(/[A-Za-z]+/g)].filter((m) => W.includes(m[0])), i = rnd(at.length), j = Math.min(at.length - 1, i + rnd(3)), kind = one(['em', 'strong', 'underline', 'mark']), key = kind === 'underline' ? 'u' : kind;
    const ed = make(line), steps = [line]; ed.pickRange(at[i].index, at[j].index + at[j][0].length);
    for (let k = 0; k < 3; k++) {
      ed.toggle(kind); steps.push(ed.text()); const now = shown(ed.text()), said = steps.join('  →  ');
      equal(now.words, was.words, kind + ': ' + said);
      const rest = (x) => x.on.flatMap((all, q) => /[a-z]/i.test(x.words[q]) ? [all.filter((f) => f !== key).join()] : []);
      equal(rest(now), rest(was), kind + ', the other formats: ' + said);
    }
  }
});

check('property: 64 lines across all four formats round-trip letter for letter and never alter protected syntax', () => {
  // Each row: [label, src, selOrCaret, protectedSubstrings]
  // selOrCaret: string to select, or [needle, offset] for caret-only mode
  const ROWS = [
    // Footnotes
    ['plain with mid footnote', 'The sea was calm[^1] all night.', 'The sea was calm[^1] all night.', ['[^1]']],
    ['plain with double footnote', 'The sea[^1][^2] was calm.', 'The sea[^1][^2] was calm.', ['[^1]', '[^2]']],
    ['plain with trailing footnote', 'The sea was calm[^1]', 'The sea was calm[^1]', ['[^1]']],
    ['footnote alone', 'Note[^ref] here.', '[^ref]', ['[^ref]']],
    ['footnote caret inside', 'Note[^ref] here.', ['ref', 1], ['[^ref]']],
    ['word before footnote caret', 'Calm[^1] night.', ['Calm', 2], ['[^1]']],
    ['partial before footnote', 'The calm[^1] sea.', 'calm', ['[^1]']],
    ['partial after footnote', 'The calm[^1] sea.', 'sea', ['[^1]']],
    // Links
    ['markdown link whole line', 'Read [this chronicle](https://example.org/chronicle_2) carefully.', 'Read [this chronicle](https://example.org/chronicle_2) carefully.', ['[', '](https://example.org/chronicle_2)']],
    ['markdown link label only', 'Read [this chronicle](https://example.org/chronicle_2) carefully.', 'this chronicle', ['[', '](https://example.org/chronicle_2)']],
    ['markdown link partial crossing bracket', 'See [here](https://a.b/c_d) now.', 'See [he', ['[', '](https://a.b/c_d)']],
    ['markdown link destination selected', 'See [here](https://a.b/c_d) now.', 'c_d', ['[here](https://a.b/c_d)']],
    ['markdown link with parens in url', 'See [map](https://example.org/a_(b)) here.', 'See [map](https://example.org/a_(b)) here.', ['[', '](https://example.org/a_(b))']],
    ['markdown link with code in label', 'See [`foo` bar](https://example.org/x) now.', 'See [`foo` bar](https://example.org/x) now.', ['`foo`', '](https://example.org/x)']],
    ['wiki link unaliased whole', 'See [[Harbour]] tonight.', 'See [[Harbour]] tonight.', ['[[Harbour]]']],
    ['wiki link unaliased inner pick', 'See [[Harbour]] tonight.', 'Harbour', ['[[Harbour]]']],
    ['wiki link aliased whole line', 'See [[Harbour|the northern quay]] tonight.', 'See [[Harbour|the northern quay]] tonight.', ['[[Harbour|', ']]']],
    ['wiki link aliased label only', 'See [[Harbour|the northern quay]] tonight.', 'northern quay', ['[[Harbour|', ']]']],
    ['wiki link aliased dest only', 'See [[Harbour|the northern quay]] tonight.', 'Harbour', ['[[Harbour|the northern quay]]']],
    ['wiki link aliased caret before', '[[Harbour|the quay]]', ['[[Harbour', 0], ['[[Harbour|the quay]]']],
    ['wiki link aliased caret in label', '[[Harbour|the quay]]', ['quay', 2], ['[[Harbour|', ']]']],
    ['wiki link aliased caret in dest', '[[Harbour|the quay]]', ['Harbour', 3], ['[[Harbour|the quay]]']],
    // Code
    ['inline code single backtick', 'Use `foo` here.', 'Use `foo` here.', ['`foo`']],
    ['inline code with stars inside', 'Use `**foo**` and `****` here.', 'Use `**foo**` and `****` here.', ['`**foo**`', '`****`']],
    ['inline code double backtick', 'Run ``a ` b`` today.', 'Run ``a ` b`` today.', ['``a ` b``']],
    ['inline triple backtick then prose', '```code```\nNormal prose below.', 'Normal prose', ['```code```']],
    ['fenced backtick block', '```js\nconst a = 1;\n```\nAfter.', 'const a', ['```js\nconst a = 1;\n```']],
    ['fenced tilde block', '~~~\nraw line\n~~~\nAfter.', 'raw line', ['~~~\nraw line\n~~~']],
    ['caret inside inline code', 'Use `foo` here.', ['foo', 1], ['`foo`']],
    // Margin notes and Obsidian comments
    ['margin note mid line', 'The sea<!-- check tide --> was calm.', 'The sea<!-- check tide --> was calm.', ['<!-- check tide -->']],
    ['margin note alone', 'The sea<!-- check tide --> was calm.', 'check tide', ['<!-- check tide -->']],
    ['margin note caret inside', 'The sea<!-- check tide --> was calm.', ['check', 2], ['<!-- check tide -->']],
    ['obsidian comment mid line', 'A %%hidden note%% B', 'A %%hidden note%% B', ['%%hidden note%%']],
    ['obsidian comment alone', 'A %%hidden note%% B', 'hidden', ['%%hidden note%%']],
    // Money vs mathematics
    ['two dollar amounts mid word', 'She paid $5 for the salt and $10 for the bread.', 'salt', ['$5', '$10']],
    ['two dollar amounts whole line', 'She paid $5 for the salt and $10 for the bread.', 'She paid $5 for the salt and $10 for the bread.', ['$5', '$10']],
    ['dollar range with hyphen', 'Tickets cost $5-$10 at the pier.', 'Tickets cost $5-$10 at the pier.', ['$5-$10']],
    ['three dollar amounts', 'Save $5.00, spend $10.00, keep $15.00.', 'spend $10.00', ['$5.00', '$10.00', '$15.00']],
    ['inline math simple', 'Formula $x + y = z$ holds.', 'Formula $x + y = z$ holds.', ['$x + y = z$']],
    ['inline math with stars and underscores', 'Check $a_1 * b_2$ carefully.', 'Check $a_1 * b_2$ carefully.', ['$a_1 * b_2$']],
    ['inline math selected inside', 'Formula $x + y = z$ holds.', 'x + y', ['$x + y = z$']],
    ['inline math caret inside', 'Formula $x + y = z$ holds.', ['x + y', 2], ['$x + y = z$']],
    ['display math inline', 'Value $$E = mc^2$$ stands.', 'Value $$E = mc^2$$ stands.', ['$$E = mc^2$$']],
    ['money and math on same line', 'Paid $5 for $x + y$ and $10 for $z$.', 'Paid $5 for $x + y$ and $10 for $z$.', ['$x + y$', '$z$']],
    ['escaped dollars', 'Cost \\$5 and \\$10 today.', 'Cost \\$5 and \\$10 today.', ['\\$5', '\\$10']],
    // Addresses (URLs)
    ['url mid line whole selection', 'Visit https://example.org/harbour/ when ready.', 'Visit https://example.org/harbour/ when ready.', ['https://example.org/harbour/']],
    ['url with underscore selected', 'See https://a.b/c_d_e now.', 'c_d_e', ['https://a.b/c_d_e']],
    ['url caret after trailing slash', 'Visit https://example.org/harbour/ when ready.', ['harbour/', 8], ['https://example.org/harbour/']],
    ['url caret at end no slash', 'Visit https://example.org/harbour when ready.', ['harbour', 7], ['https://example.org/harbour']],
    ['url caret right before https', 'Visit https://example.org/harbour/ when ready.', ['https://', 0], ['https://example.org/harbour/']],
    // Italics inside bold & nested existing dress
    ['italic inside bold word', '**one *two* three**', 'two', []],
    ['bold inside italic word', '*one **two** three*', 'two', []],
    ['italic inside bold outer word', '**one *two* three**', 'one', []],
    ['nested underline and italic', '<u>one *two* three</u>', 'two', []],
    ['nested mark and bold', '==one **two** three==', 'two', []],
    // Accents, Unicode, punctuation
    ['accented words selection', 'The café served crème brûlée and naïve prose.', 'café served crème brûlée', []],
    ['accented word caret', 'The résumé arrived at noon.', ['résumé', 3], []],
    ['curly quotes and em dash', '“Wait”—she said—before dawn.', '“Wait”—she said', []],
    // Two paragraphs, verse, tables, HTML, images
    ['two paragraphs with footnote and link', 'First para[^1] here.\n\nSecond [link](https://example.org/p) there.', 'First para[^1] here.\n\nSecond [link](https://example.org/p) there.', ['[^1]', '](https://example.org/p)']],
    ['two-line verse with footnote', 'Rain fell on the wall[^1],\nthe wick drew thin.', 'Rain fell on the wall[^1],\nthe wick drew thin.', ['[^1]']],
    ['one-column table whole', '| Header |\n| --- |\n| Body |', '| Header |\n| --- |\n| Body |', ['| --- |']],
    ['two-column table with link and code', '| See [[A|one]] | Use `x` |\n| --- | --- |\n| Red | Blue |', '| See [[A|one]] | Use `x` |\n| --- | --- |\n| Red | Blue |', ['[[A|', ']]', '`x`', '| --- | --- |']],
    ['unspaced table caret inside before pipe', '|Red|Blue|', ['Red', 2], ['|']],
    ['html span and image', 'Look <span>quiet</span> and ![pic](a.png) now.', 'Look <span>quiet</span> and ![pic](a.png) now.', ['<span>', '</span>', '![pic](a.png)']],
  ];

  equal(ROWS.length >= 60, true, 'at least 60 property cases (' + ROWS.length + ')');

  for (const [label, src, target, prot] of ROWS) {
    for (const kind of ['em', 'strong', 'underline', 'mark']) {
      const ed = make(src);
      const isCaret = Array.isArray(target);
      if (isCaret) ed.caret(target[0], target[1]);
      else ed.pick(target);
      const wasActive = !isCaret && ed.active()[kind];
      ed.toggle(kind);
      const after1 = ed.text();
      for (const p of prot) {
        if (!after1.includes(p)) throw new Error(`${label} [${kind}]: protected ${JSON.stringify(p)} altered in ${JSON.stringify(after1)}`);
      }
      if (after1 !== src) {
        if (!isCaret) {
          equal(ed.active()[kind], !wasActive, `${label} [${kind}]: active flipped after first toggle (got ${JSON.stringify(after1)})`);
        }
        ed.toggle(kind);
        const after2 = ed.text();
        equal(after2, src, `${label} [${kind}]: on-and-off round-trip failed (after1=${JSON.stringify(after1)}, after2=${JSON.stringify(after2)})`);
        for (const p of prot) {
          if (!after2.includes(p)) throw new Error(`${label} [${kind}]: protected ${JSON.stringify(p)} lost after second toggle`);
        }
        ed.undo();
        equal(ed.text(), after1, `${label} [${kind}]: undo restores first toggle`);
        ed.undo();
        equal(ed.text(), src, `${label} [${kind}]: second undo restores original`);
      }
    }
  }
});

check('plain-text Notes adapter handles frontmatter, code fences, tasks, callouts, overlaps, and key matching', () => {
  equal(formatKeyKind({ ctrlKey: true, key: 'i' }), 'em', 'Ctrl+I');
  equal(formatKeyKind({ metaKey: true, key: 'b' }), 'strong', 'Cmd+B');
  equal(formatKeyKind({ ctrlKey: true, key: 'u' }), 'underline', 'Ctrl+U');
  equal(formatKeyKind({ ctrlKey: true, shiftKey: true, key: 'H' }), 'mark', 'Ctrl+Shift+H');
  equal(formatKeyKind({ ctrlKey: true, altKey: true, key: 'i' }), null, 'Alt ignored');
  equal(formatKeyKind({ ctrlKey: true, shiftKey: true, key: 'i' }), null, 'Shift+I ignored');

  const note = [
    '---',
    'title: Salt notes',
    '---',
    '',
    '### Harbour',
    '',
    '- [ ] check the lanterns',
    '> [!note] Keep dry',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    'Plain *water* flows.',
  ].join('\n');

  // Frontmatter and code fence are untouched.
  const fmIdx = note.indexOf('Salt notes');
  equal(toggleFormatInText(note, fmIdx, fmIdx + 4, 'em'), null, 'frontmatter skipped');
  const codeIdx = note.indexOf('const x');
  equal(toggleFormatInText(note, codeIdx, codeIdx + 5, 'strong'), null, 'code fence skipped');

  // Task checkbox and callout leads stay outside delimiters.
  const taskFrom = note.indexOf('check the lanterns'), taskTo = taskFrom + 'check the lanterns'.length;
  const r1 = toggleFormatInText(note, taskFrom, taskTo, 'underline');
  equal(r1.text.includes('- [ ] <u>check the lanterns</u>'), true, 'task checkbox lead preserved');
  equal(activeFormatsInText(r1.text, r1.from, r1.to).underline, true, 'underline active');

  // Partial-word mixed overlap widens cleanly through the same shared engine.
  const wFrom = note.indexOf('ter* fl'), wTo = wFrom + 'ter* fl'.length;
  const r2 = toggleFormatInText(note, wFrom, wTo, 'strong');
  equal(r2.text.includes('Plain ***water*** **flows**.'), true, 'shared overlap widening works in Notes');

  // Caret inside word wraps and toggles back off.
  const cAt = note.indexOf('Harbour') + 3;
  const r3 = toggleFormatInText(note, cAt, cAt, 'mark');
  equal(r3.text.includes('### ==Harbour=='), true, 'caret word mark on heading');
  const r4 = toggleFormatInText(r3.text, r3.from, r3.to, 'mark');
  equal(r4.text.includes('### Harbour'), true, 'second caret mark removes ==');

  // Double-underscore bold (__...__) unwraps cleanly at caret while keeping single _em_.
  const under = 'One __two three four__ and _five_';
  const uAt = under.indexOf('three') + 2;
  const r5 = toggleFormatInText(under, uAt, uAt, 'strong');
  equal(r5.text, 'One two three four and _five_', 'double-underscore bold unwrapped at caret');
  equal([r5.from, r5.to], [uAt - 2, uAt - 2], 'caret stays in place after __ unwrap');
});

check('plain-text Notes adapter matches Studio across protected syntax, code clips, caret unwrap, and Setext underlines', () => {
  for (const [kind, left, right] of [['em', '*', '*'], ['strong', '**', '**'], ['underline', '<u>', '</u>'], ['mark', '==', '==']]) {
    const f = t => left + t + right;
    for (const [body, word] of [['[[Other|the other]]', 'the other'], ['[here](url)', 'here'], ['two `a ** b` three', 'three']]) {
      const src = 'One ' + f(body) + ' four';
      const ed = make(src);
      ed.pick(word);
      ed.toggle(kind);
      const start = src.indexOf(word);
      const result = toggleFormatInText(src, start, start + word.length, kind);
      equal(result?.text, ed.text(), kind + ' same result in both editors');
      ed.undo();
      equal(ed.text(), src, kind + ' restore protected content');
    }
    const protectedLine = 'One ' + f('two `foo` three') + ' four.';
    for (const [pick, expected] of [['two `fo', 'two `foo` ' + f('three')], ['oo` three', f('two') + ' `foo` three']]) {
      const start = protectedLine.indexOf(pick);
      const r = toggleFormatInText(protectedLine, start, start + pick.length, kind);
      const ed = make(protectedLine);
      ed.pick(pick);
      ed.toggle(kind);
      equal(r?.text, ed.text(), kind + ' Notes matches Studio on clip at inline code: ' + pick);
      equal(r?.text, 'One ' + expected + ' four.', kind + ' clips at inline code: ' + pick);
    }
    const phrase = 'two `a ** b` three';
    const marked = 'One ' + f(phrase) + ' four';
    const caret = marked.indexOf('three') + 2;
    const removed = toggleFormatInText(marked, caret, caret, kind);
    equal(removed?.text, 'One ' + phrase + ' four', kind + ' preserves inline code on caret unwrap');
    equal([removed.from, removed.to], [caret - left.length, caret - left.length], kind + ' keeps caret');
    const table = '| Left | Right |\n| --- | --- |\n| Red | Blue |';
    for (const [src, pick, expected = src] of [
      ['See [[Other]] now.', 'Other', 'See ' + f('[[Other]]') + ' now.'],
      ['[[Other|the other]]', 'Other'],
      ['[[Other|the other]]', 'the other', '[[Other|' + f('the other') + ']]'],
      ['[here](https://a.b/c_d)', 'c_d'],
      ['See [here](url)', 'See [he', f('See') + ' [' + f('he') + 're](url)'],
      ['https://a.b/c_d', 'c_d'], ['![alt](pic.png)', 'alt'],
      ['<span>word</span>', 'span'], ['[^note]', 'note'],
      ['| Head |\n| --- |\n| Body |', '| --- |'],
      ['My Heading\n==========\n\nBody text', '=========='],
      [table, table, table.replace(/Left|Right|Red|Blue/g, f)],
      [table, 'Red | Blue', table.replace(/Red|Blue/g, f)],
      ['```js\nword\n```', 'word'],
      ['Use `**foo**` here', 'Use `**foo**` here', f('Use') + ' `**foo**` ' + f('here')],
      ['%%secret%%', 'secret'], ['A %%secret%% B', 'A %%secret%% B', f('A %%secret%% B')],
    ]) {
      const start = src.indexOf(pick);
      const on = toggleFormatInText(src, start, start + pick.length, kind);
      equal(on?.text ?? src, expected, kind + ' Notes on ' + src);
      if (expected !== src) {
        equal(toggleFormatInText(on.text, on.from, on.to, kind)?.text, src, kind + ' Notes off ' + src);
      }
      const ed = make(src);
      ed.pick(pick);
      ed.toggle(kind);
      equal(ed.text(), expected, kind + ' on ' + src);
      if (expected !== src) {
        equal(ed.active()[kind], true, kind + ' active ' + src);
        ed.toggle(kind);
        equal(ed.text(), src, kind + ' off ' + src);
        ed.undo();
        equal(ed.text(), expected, kind + ' undo ' + src);
      }
    }
  }
});

check('notes formatting: every block kind and pair of start/end preserves non-prose bytes, rendered words, and exact round-trip', () => {
  // Pure-Node extractor matching markdown.js's blocksOf + INLINE so we verify the exact words shown on the page.
  const LINK_DEF_RE = /^ {0,3}\[([^\]^\n][^\]\n]*)\]:[ \t]+(<[^>\n]*>|\S+).*$/;
  function inlineWords(s, links) {
    let out = '', at = 0;
    for (const m of s.matchAll(INLINE)) {
      if (m.index > at) out += s.slice(at, m.index);
      at = m.index + m[0].length;
      const g = m.groups;
      if (g.esc) out += g.esc[1];
      else if (g.code) out += g.code.trim() || g.code;
      else if (g.embed) out += '\uFFFC';
      else if (g.wiki) {
        const [target, ...shown] = g.wiki.split('|'), alias = shown.join('|');
        out += (shown.length && /[*_=]|<u>/i.test(alias) ? inlineWords(alias, links) : alias) || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, '');
      } else if (g.img != null) out += '\uFFFC';
      else if (g.href) out += inlineWords(g.text, links);
      else if (g.named) {
        const to = links.get((g.name || g.named).toLowerCase());
        out += to && opensPage(to) ? inlineWords(g.named, links) : '[' + inlineWords(m[0].slice(1), links);
      } else if (g.html) out += inlineWords(g.within, links);
      else if (g.angle) out += g.angle.replace(/^(https?:\/\/(www\.)?|mailto:)/, '');
      else if (g.entity) out += entity(g.entity) ?? m[0];
      else if (g.foot || g.ifoot || g.dmath || g.math) out += '\uFFFC';
      else if (g.b1 || g.b2) out += inlineWords(g.b1 || g.b2, links);
      else if (g.i1 || g.i2) out += inlineWords(g.i1 || g.i2, links);
      else if (g.gone) out += inlineWords(g.gone, links);
      else if (g.mark) out += inlineWords(g.mark, links);
      else if (g.url) out += g.url.replace(/^https?:\/\/(www\.)?/, '');
      else if (g.tag) out += '#' + g.tag;
      else if (g.br || g.brk) out += ' ';
      // g.hidden, g.unseen, g.id draw nothing
    }
    if (at < s.length) out += s.slice(at);
    return out;
  }
  function drawnWords(src, part = false, links = linksByName(src)) {
    const piecesOut = [];
    for (const b of blocksOf(src, part)) {
      const t = src.slice(b.start, b.end);
      if (b.kind === 'front' || b.kind === 'comment' || b.kind === 'rule') continue;
      if (b.kind === 'code' || b.kind === 'indented' || b.kind === 'math') { piecesOut.push(b.kind + ':' + t); continue; }
      if (b.kind === 'head') { piecesOut.push(inlineWords(headOf(b, src).words, links)); continue; }
      if (b.kind === 'table') {
        const rows = t.split('\n');
        for (let i = 0; i < rows.length; i++) if (i !== 1) piecesOut.push(rows[i].split('|').map(c => inlineWords(c.trim(), links)).join('|'));
        continue;
      }
      if (b.kind === 'details') {
        const dm = /^(\s*<details([^<>]*)>)([\s\S]*)<\/details\s*>\s*$/i.exec(t);
        if (!dm) continue;
        const sm = /^\s*<summary[^<>]*>([\s\S]*?)<\/summary\s*>/i.exec(dm[3]);
        if (sm) piecesOut.push(inlineWords(sm[1].trim(), links));
        piecesOut.push(drawnWords(dm[3].slice(sm ? sm[0].length : 0), true, links));
        continue;
      }
      if (b.kind === 'quote') {
        const inner = t.split('\n').map(l => l.replace(/^ {0,3}> ?/, '')).join('\n');
        const call = CALL.exec(inner);
        if (call) {
          piecesOut.push(call[3] ? inlineWords(call[3], links) : call[1]);
          piecesOut.push(drawnWords(inner.slice(call[0].length), true, links));
        } else {
          piecesOut.push(drawnWords(inner, true, links));
        }
        continue;
      }
      if (b.kind === 'footnote') {
        const ls = t.split('\n'), m = NOTE_DEF.exec(ls[0]);
        const body = ls.map((l, i) => (i === 0 ? l.slice(m[0].length) : l.replace(/^(?: {1,4}|\t)/, ''))).join('\n');
        piecesOut.push(drawnWords(body, true, links));
        continue;
      }
      if (b.kind === 'list') {
        const ls = t.split('\n');
        let inCode = null, cur = [];
        const flush = () => { if (cur.length) { piecesOut.push(drawnWords(cur.join('\n'), true, links)); cur = []; } };
        for (let i = 0; i < ls.length; i++) {
          const l = ls[i], m = !inCode && ITEM.exec(l);
          if (m) {
            flush();
            let rest = l.slice(m[0].length);
            const tm = TASK_MARK.exec(rest);
            if (tm) rest = rest.slice(tm[0].length);
            cur.push(rest);
            const fm = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(rest);
            if (fm && ls.slice(i + 1).some(x => x.trim().startsWith(fm[1]))) inCode = fm[1];
          } else if (inCode) {
            const stripped = l.trimStart();
            cur.push(stripped);
            if (stripped.startsWith(inCode) && !stripped.slice(inCode.length).replaceAll(inCode[0], '').trim()) inCode = null;
          } else {
            const stripped = l.trimStart();
            cur.push(stripped);
            const fm = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(stripped);
            if (fm && ls.slice(i + 1).some(x => x.trim().startsWith(fm[1]))) inCode = fm[1];
          }
        }
        flush();
        continue;
      }
      if (/^\s*\^[A-Za-z0-9_-]+\s*$/.test(t)) continue;
      if (t.split('\n').every(l => LINK_DEF_RE.test(l))) continue;
      piecesOut.push(inlineWords(t, links));
    }
    return piecesOut.filter(Boolean).join('\n').replace(/[ \t]+/g, ' ').trim();
  }

  // Note holding every block kind from markdown.js and every finding from review.
  const fullNote = [
    '---',
    'title: Harbour',
    '---',
    '',
    'Alpha __init__ words with `code` and $x+y$ and <span>tag</span> and [guide][s] and &mdash; here.',
    '',
    '%%',
    'hidden thought, not for reading',
    '%%',
    '',
    '<!--',
    'html hidden across lines',
    '-->',
    '',
    'Before <!-- mid',
    'split comment --> after.',
    '',
    'Some code:',
    '',
    '    total = a * b',
    '',
    '```js',
    'const n = 1;',
    '```',
    '',
    '$$x = 1',
    'y = 2$$',
    '',
    '## Section ##',
    '',
    'Setext Title',
    '============',
    '',
    '---',
    '',
    '> [!tip]',
    '> ```py',
    '> n = 1',
    '> ```',
    '',
    '> [!note]+ Watch',
    '> Quoted prose.',
    '',
    '- [ ] Task item',
    '    ```py',
    '    k = 2',
    '    ```',
    '- Plain item',
    '',
    '| Left | Right |',
    '| --- | --- |',
    '| Red | Blue |',
    '',
    '<details><summary>Folded</summary>',
    '',
    'Inside details.',
    '</details>',
    '',
    'See this line. ^keep-me',
    '',
    '^alone-id',
    '',
    '[^fn1]: Footnote words.',
    '',
    '[s]: https://example.org "Title"',
    '',
    'Omega last words.',
  ].join('\n');

  const preservedLiterals = [
    '---\ntitle: Harbour\n---',
    '__init__',
    '`code`',
    '$x+y$',
    '<span>',
    '</span>',
    '][s]',
    '&mdash;',
    '%%\nhidden thought, not for reading\n%%',
    '<!--\nhtml hidden across lines\n-->',
    '<!-- mid\nsplit comment -->',
    '    total = a * b',
    '```js\nconst n = 1;\n```',
    '$$x = 1\ny = 2$$',
    '## ',
    ' ##',
    '\n============\n',
    '\n---\n',
    '> [!tip]\n> ```py\n> n = 1\n> ```',
    '> [!note]+ ',
    '- [ ] ',
    '    ```py\n    k = 2\n    ```',
    '| --- | --- |',
    '<details><summary>',
    '</summary>',
    '</details>',
    ' ^keep-me\n',
    '\n^alone-id\n',
    '[^fn1]: ',
    '[s]: https://example.org "Title"',
  ];

  const baseWords = drawnWords(fullNote);
  const baseBlocks = blocksOf(fullNote);
  const nonProseKinds = new Set(['front', 'code', 'indented', 'math', 'comment', 'rule']);
  const baseNonProse = baseBlocks.filter(b => nonProseKinds.has(b.kind)).map(b => [b.kind, fullNote.slice(b.start, b.end)]);

  // Collect boundary points covering every block start/mid/end, every line start, and key inline tokens.
  const pts = new Set([0, fullNote.length]);
  for (const b of baseBlocks) {
    pts.add(b.start);
    pts.add(b.end);
    pts.add(Math.floor((b.start + b.end) / 2));
  }
  for (const tok of ['Alpha', '__init__', 'code', 'tag', 'guide', 'Before', 'after', 'total', 'const', 'y = 2', 'Section', 'Setext', 'n = 1', 'Watch', 'Quoted', 'Task', 'k = 2', 'Plain', 'Left', 'Red', 'Folded', 'Inside', 'See', '^keep-me', 'Footnote', 'example.org', 'Omega']) {
    const idx = fullNote.indexOf(tok);
    if (idx >= 0) { pts.add(idx); pts.add(idx + Math.floor(tok.length / 2)); }
  }
  const sorted = [...pts].filter(p => p >= 0 && p <= fullNote.length).sort((a, b) => a - b);

  // Every pair (start, end) across all four formats.
  let checkedPairs = 0;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i], b = sorted[j];
      for (const kind of ['em', 'strong', 'underline', 'mark']) {
        const res = toggleFormatInText(fullNote, a, b, kind);
        checkedPairs++;
        if (!res) continue;
        // 1. Every non-prose literal and non-prose block stays byte-for-byte identical.
        for (const lit of preservedLiterals) {
          if (!res.text.includes(lit)) {
            throw new Error(`non-prose altered (${kind} [${a},${b}]): missing ${JSON.stringify(lit)}`);
          }
        }
        const afterNonProse = blocksOf(res.text).filter(x => nonProseKinds.has(x.kind)).map(x => [x.kind, res.text.slice(x.start, x.end)]);
        equal(afterNonProse, baseNonProse, `non-prose blocks intact (${kind} [${a},${b}])`);
        // 2. The page shows the exact same words as before.
        equal(drawnWords(res.text), baseWords, `page words unchanged (${kind} [${a},${b}])`);
        // 3. Pressing again gives the exact original file back.
        const back = toggleFormatInText(res.text, res.from, res.to, kind);
        equal(back?.text, fullNote, `second press restores file (${kind} [${a},${b}])`);
      }
    }
  }
  equal(checkedPairs > 10000, true, 'checked >10,000 (start, end, kind) combinations: ' + checkedPairs);

  // Collapsed caret at every single character offset in fullNote across all four formats:
  // never touches any non-prose literal or block, and pressing again restores the exact original file.
  for (let pos = 0; pos <= fullNote.length; pos++) {
    const isBlankLine = (pos === 0 || fullNote[pos - 1] === '\n') && (pos === fullNote.length || fullNote[pos] === '\n');
    for (const kind of ['em', 'strong', 'underline', 'mark']) {
      const res = toggleFormatInText(fullNote, pos, pos, kind);
      if (!res) continue;
      for (const lit of preservedLiterals) {
        if (!res.text.includes(lit)) {
          throw new Error(`caret altered non-prose (${kind} @${pos}): missing ${JSON.stringify(lit)} in ${JSON.stringify(res.text.slice(Math.max(0, pos - 20), pos + 30))}`);
        }
      }
      if (!isBlankLine) {
        const afterNonProse = blocksOf(res.text).filter(x => nonProseKinds.has(x.kind)).map(x => [x.kind, res.text.slice(x.start, x.end)]);
        equal(afterNonProse, baseNonProse, `caret kept non-prose blocks (${kind} @${pos})`);
      }
      const back = toggleFormatInText(res.text, res.from, res.to, kind);
      equal(back?.text, fullNote, `caret second press restores file (${kind} @${pos})`);
    }
  }

  // Pure non-prose selections must do nothing and report hasFormattableText === false.
  for (const pure of [
    'title: Harbour',
    'hidden thought, not for reading',
    'html hidden across lines',
    'total = a * b',
    'const n = 1;',
    '$$x = 1\ny = 2$$',
    '============',
    '> [!tip]\n> ```py\n> n = 1\n> ```',
    '    ```py\n    k = 2\n    ```',
    '| --- | --- |',
    '^keep-me',
    '^alone-id',
    '[s]: https://example.org "Title"',
  ]) {
    const start = fullNote.indexOf(pure);
    equal(hasFormattableText(fullNote, start, start + pure.length), false, 'pure non-prose not formattable: ' + pure);
    for (const kind of ['em', 'strong', 'underline', 'mark']) {
      equal(toggleFormatInText(fullNote, start, start + pure.length, kind), null, `no-op on ${kind} over ${pure}`);
    }
  }

  // Review Later items:
  // 1. Caret inside <u> or </u> writes nothing.
  const tagged = 'One <u>word</u> two';
  for (const tag of ['<u>', '</u>']) {
    const at = tagged.indexOf(tag);
    for (let pos = at + 1; pos < at + tag.length; pos++) {
      for (const kind of ['em', 'strong', 'underline', 'mark']) {
        equal(toggleFormatInText(tagged, pos, pos, kind), null, `caret inside ${tag} at ${pos} does nothing (${kind})`);
      }
    }
  }
  // 2. Bold over a sentence with __init__ keeps its underscores and round-trips.
  const py = 'Call __init__ right now.';
  for (const kind of ['em', 'strong', 'underline', 'mark']) {
    const r1 = toggleFormatInText(py, 0, py.length, kind);
    equal(r1.text.includes('__init__'), true, `${kind} preserves __init__`);
    equal(toggleFormatInText(r1.text, r1.from, r1.to, kind)?.text, py, `${kind} round-trips __init__`);
  }
  // 3. Bold twice over multi-line <!-- --> comment (alone or mixed) gives back the exact text.
  const htmlCom = 'Alpha\n<!--\nsecret\n-->\nOmega';
  for (const kind of ['em', 'strong', 'underline', 'mark']) {
    const r1 = toggleFormatInText(htmlCom, 0, htmlCom.length, kind);
    equal(r1.text.includes('<!--\nsecret\n-->'), true, `${kind} preserves multi-line HTML comment`);
    equal(toggleFormatInText(r1.text, r1.from, r1.to, kind)?.text, htmlCom, `${kind} twice restores multi-line HTML comment`);
  }
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
