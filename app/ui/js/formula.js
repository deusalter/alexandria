/* A formula in a line of plain words, where only its beginning or a piece of a note is shown: $B_3$ is read B₃. On its
   own page a note has its formulas set (mind/enhance.js); here nothing is loaded, and what is said stays text. */

/** The same places that a note's own page sets as formulas (mind/markdown.js): "$5 and $6" is none, nor what stands in code. */
export const FORMULA = /(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|(?<!\\)\$\$([^$]+?)\$\$|(?<!\\|\$)\$(?!\s)((?:\\\$|[^$\n`])+?)(?<!\s|\\)\$(?!\$|\d)/g;

const table = (words) => new Map(words.trim().split(/\s+/).map((x) => x.split('=')));
const SIGN = table(`alpha=α beta=β gamma=γ delta=δ epsilon=ϵ varepsilon=ε zeta=ζ eta=η theta=θ vartheta=ϑ iota=ι kappa=κ lambda=λ mu=μ nu=ν xi=ξ omicron=ο pi=π varpi=ϖ rho=ρ varrho=ϱ sigma=σ varsigma=ς tau=τ upsilon=υ phi=ϕ varphi=φ chi=χ psi=ψ omega=ω
  Gamma=Γ Delta=Δ Theta=Θ Lambda=Λ Xi=Ξ Pi=Π Sigma=Σ Upsilon=Υ Phi=Φ Psi=Ψ Omega=Ω infty=∞ partial=∂ nabla=∇ emptyset=∅ varnothing=∅ forall=∀ exists=∃ nexists=∄ neg=¬ lnot=¬ top=⊤ bot=⊥ angle=∠ hbar=ℏ ell=ℓ Re=ℜ Im=ℑ aleph=ℵ wp=℘ prime=′ dagger=† degree=° sum=∑ prod=∏ coprod=∐ int=∫ iint=∬ oint=∮ bigcup=⋃ bigcap=⋂ bigoplus=⨁ bigotimes=⨂
  ldots=… dots=… cdots=⋯ vdots=⋮ ddots=⋱ langle=⟨ rangle=⟩ lceil=⌈ rceil=⌉ lfloor=⌊ rfloor=⌋ lvert=| rvert=| vert=| lVert=‖ rVert=‖ Vert=‖ colon=: square=□ Box=□ Diamond=◇ star=⋆ checkmark=✓ imath=ı jmath=ȷ lbrace={ rbrace=} backslash=\\`);
/** These stand between two things, with room at both sides. */
const BETWEEN = table(`le=≤ leq=≤ leqslant=⩽ ge=≥ geq=≥ geqslant=⩾ ne=≠ neq=≠ ll=≪ gg=≫ approx=≈ equiv=≡ cong=≅ sim=∼ simeq=≃ propto=∝ in=∈ notin=∉ ni=∋ subset=⊂ subseteq=⊆ subsetneq=⊊ supset=⊃ supseteq=⊇ cup=∪ cap=∩ setminus=∖ to=→ rightarrow=→ longrightarrow=⟶ leftarrow=← gets=← leftrightarrow=↔ Rightarrow=⇒ Longrightarrow=⟹ implies=⟹ Leftarrow=⇐ Leftrightarrow=⇔ iff=⟺ mapsto=↦ hookrightarrow=↪ twoheadrightarrow=↠ uparrow=↑ downarrow=↓
  times=× div=÷ cdot=· bullet=• pm=± mp=∓ ast=∗ oplus=⊕ ominus=⊖ otimes=⊗ odot=⊙ circ=∘ wedge=∧ land=∧ vee=∨ lor=∨ vdash=⊢ dashv=⊣ models=⊨ vDash=⊨ perp=⊥ parallel=∥ prec=≺ preceq=⪯ succ=≻ succeq=⪰ triangleleft=◁ trianglelefteq=⊴ triangleright=▷ bmod=mod mid=|`);
const OVER = { hat: '\u0302', widehat: '\u0302', bar: '\u0304', overline: '\u0304', tilde: '\u0303', widetilde: '\u0303', vec: '\u20d7', dot: '\u0307', ddot: '\u0308', check: '\u030c', breve: '\u0306', acute: '\u0301', grave: '\u0300', underline: '\u0332' };
const HELD = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };   // the open letters that are older than the others
const both = (from, to) => { const a = [...from], b = [...to]; return new Map(a.map((c, i) => [c, b[i]])); };
const HIGH = both('0123456789+−=()abcdefghijklmnoprstuvwxyzABDEGHIJKLMNOPRTUVWβγδθφχ′∗⊤ ', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂᵝᵞᵟᶿᵠᵡ′∗ᵀ ');
const LOW = both('0123456789+−=()aehijklmnoprstuvxβγρφχ ', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ ');
const WORDS = /^(?:text|textrm|textit|textbf|textsf|texttt|mbox|hbox|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathscr|mathfrak|boldsymbol|bm|operatorname|pmb|overbrace|underbrace|boxed|cancel|phantom|label|tag)$/;
const QUIET = /^(?:left|right|middle|[bB]igg?[lrm]?|displaystyle|textstyle|scriptstyle|limits|nolimits|nonumber|notag|hfill|rm|bf|it|cal)$/;
const BEFORE = /^(?:forall|exists|nexists|neg|lnot|partial|nabla|square|Box|Diamond)$/;   // what these stand before stands close
const CLOSE = /[\s+−=<>·×/,∈≤≥→]/;

/** What stands in the place of one that was found. */
export const read = ([whole, code, wide, own]) => (code || PRICE.test(own) ? whole : formula(wide ?? own) || whole), PRICE = /^\d[\d.,]*\s+\p{L}{2,}/u;   // $6 more, while 5$

/** What a formula says, on one line. */
export function formula(tex) {
  const at = String(tex).trim(); let i = 0, deep = 0;
  if (at.length > 600) return at;
  const space = () => { while (/\s/.test(at[i] || '')) i++; };
  const held = (x) => ([...x].length > 1 && CLOSE.test(x) ? `(${x})` : x);
  /** The next thing whole: a group, a command with what belongs to it, or one letter. */
  function one() {
    space(); const c = at[i]; if (c === undefined) return '';
    if (c === '{') { i++; const x = run('}'); i++; return x; }
    if (c === '\\') return command();
    i++; const lone = c.codePointAt(0) > 0xffff ? c + (at[i++] || '') : c; return lone === '-' ? '−' : lone === '*' ? '∗' : lone === "'" ? '′' : lone === '~' ? ' ' : lone;
  }
  const raised = (x, map, sign) => { x = x.trim(); return !x ? '' : x === '∘' && map === HIGH ? '°' : [...x].every((c) => map.has(c)) ? [...x].map((c) => map.get(c)).join('') : sign + held(x); };
  function command() {
    i++; const name = /^(?:[a-zA-Z]+\*?|[^])/.exec(at.slice(i))?.[0] || ''; i += name.length; const word = name.replace(/\*$/, ''); if (!/^[a-zA-Z]/.test(name)) return name === '\\' ? '; ' : /[,;:! ]/.test(name) ? (name === '!' ? '' : ' ') : name === '|' ? '‖' : name;
    if (/^[dtc]?frac$/.test(word)) { const a = one(), b = one(); return `${held(a)}/${held(b)}`; }
    if (/^[dt]?binom$/.test(word)) { const a = one(), b = one(); return `C(${a}, ${b})`; }
    if (word === 'sqrt') { space(); let n = ''; if (at[i] === '[') { i++; n = run(']'); i++; } const x = one(); return (n === '3' ? '∛' : n === '4' ? '∜' : raised(n, HIGH, '') + '√') + held(x); }
    if (word === 'mathbb') return [...one()].map((c) => HELD[c] || (/[A-Z]/.test(c) ? String.fromCodePoint(0x1d538 + c.charCodeAt(0) - 65) : c)).join('');
    if (word === 'begin' || word === 'end') { one(); return ' '; }
    if (word === 'not') return one().trim() + '\u0338';
    if (word === 'pmod') return ` (mod ${one()})`;
    if (OVER[word]) { const x = one(); return [...x].length === 1 ? x + OVER[word] : x; }
    if (QUIET.test(word)) { space(); if (/^(?:left|right|middle)$/.test(word) && at[i] === '.') i++; return ''; }
    if (/^q?quad$/.test(word)) return ' '; if (WORDS.test(word)) { space(); if (at[i] !== '{') return one(); const from = ++i, x = run('}'), own = at.slice(from, i++); return /^(?:text|mbox|hbox)/.test(word) && !/[\\${}]/.test(own) ? own : x; }
    if (BETWEEN.has(word)) return ` ${BETWEEN.get(word)} `; if (SIGN.has(word)) { if (BEFORE.test(word)) space(); return SIGN.get(word); }
    space(); return /^[a-zA-Z0-9\\{]/.test(at[i] || '') ? name + ' ' : name;   // sin x
  }
  function run(end) {
    if (++deep > 40) { i = at.length; return ''; } let out = '';
    while (i < at.length && at[i] !== end) {
      const c = at[i]; if (/\s/.test(c)) { space(); out += ' '; } else if (c === '^' || c === '_') { i++; out = out.trimEnd() + raised(one(), c === '^' ? HIGH : LOW, c); } else if (c === '&') { i++; out += ' '; } else if (c === '}') i++; else out += one();
    }
    deep--; return out.replace(/\s+/g, ' ').replace(/([([{⟨]) | (?=[)\]}⟩,;])/g, '$1').trim();
  }
  return run().replace(/\*/g, '∗');   // no star is a mark of the text
}

/** The rest of a formula that was cut through: signs, commands and single letters, and nothing that is a word. */
const TEX = /^(?:\\(?:[a-zA-Z]+(?![a-zA-Z])|[^a-zA-Z])|[a-zA-Z](?![a-zA-Z])|[\s\d()[\]{}+\-=<>|,.'*/^_&:;!])+$/, torn = (x) => x.length < 600 && /[\\^_{}]/.test(x) && TEX.test(x);
/** Words that were cut, at their end or after the sign that something stood before, without the piece of a formula there. */
function trimmed(words, cut) {
  let s = words; const more = /…$/.test(s), i = s.lastIndexOf('$'), from = s[i - 1] === '$' ? i - 1 : i;
  if ((cut || more) && i >= 0 && s[from - 1] !== '\\' && torn(s.slice(i + 1).replace(/…$|\\$/, ''))) s = s.slice(0, from) + (more ? '…' : '');
  const first = s.indexOf('$'), to = s[first + 1] === '$' ? first + 2 : first + 1; if (first > 0 && s[0] === '…' && torn(s.slice(1, first))) s = '…' + s.slice(to).trimStart();
  return s;
}
/** Words with the formulas in them put away, so that nothing takes their signs for marks of the text; and back, as read.
    cut: they may end in the middle of one. */
export function putAway(words, cut = false) {
  if (!words.includes('$')) return [words, (x) => x];
  const kept = [], away = words.replace(FORMULA, (...m) => (m[1] || kept.length > 6000 || read(m) === m[0] ? m[0] : '\ue0f0' + String.fromCharCode(0xe100 + kept.push(read(m)) - 1)));
  return [trimmed(away, cut), (x) => x.replace(/\ue0f0([\ue100-\uf8ff])/g, (it, c) => kept[c.charCodeAt(0) - 0xe100] ?? it)];
}
/** The same words with their formulas as they are read. */
export const formulas = (words) => { const [away, back] = putAway(words); return back(away); };
