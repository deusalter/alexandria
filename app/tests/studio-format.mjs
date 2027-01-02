// Formatting words in the Studio: *, **, <u>…</u>, ==…==, across paragraphs, verse,
// headings, partial overlaps, splitting, unclosed openers, caret word, and single-step undo.
import { EditorSelection, EditorState } from '../ui/vendor/codemirror/state.js';
import { history, undo } from '../ui/vendor/codemirror/commands.js';
import { bodyOf, join, manuscript, section } from '../ui/studio/text.js';
import { pieces } from '../ui/studio/setting.js';
import { activeFormats, activeFormatsInText, formatKeyKind, toggleFormat, toggleFormatInText } from '../ui/studio/format.js';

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
});

check('format only prose, preserving destinations, code and table syntax', () => {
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
      equal(ed.text(), 'One ' + (word !== 'three' ? body : f('two `a ** b`') + ' three') + ' four', kind + ' remove across protected content');
      ed.undo();
      equal(ed.text(), src, kind + ' restore protected content');
    }
    const protectedLine = 'One ' + f('two `foo` three') + ' four.';
    for (const [pick, expected] of [['two `fo', 'two ' + f('`foo` three')], ['oo` three', f('two `foo`') + ' three']]) {
      const start = protectedLine.indexOf(pick);
      equal(toggleFormatInText(protectedLine, start, start + pick.length, kind)?.text,
        'One ' + expected + ' four.', kind + ' clips at inline code');
    }
    const phrase = 'two `a ** b` three';
    const marked = 'One ' + f(phrase) + ' four';
    const caret = marked.indexOf('three') + 2;
    const removed = toggleFormatInText(marked, caret, caret, kind);
    equal(removed?.text, 'One ' + phrase + ' four', kind + ' preserves inline code');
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

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
