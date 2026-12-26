// Who and what a text names, found in the text alone: no agent, no network, no list of first names.
// Nothing here is certain. What is found is offered, and what the person says stands (cast.mjs).
const list = (s) => new Set(s.trim().split(/\s+/));
export const low = (s) => s.toLowerCase().replace(/[’‘]/g, "'");

// ---- small words, in the languages people are likeliest to write in ----
const MEN = list('mr sir lord uncle father brother king prince duke count baron emperor friar pope bishop deacon herr monsieur don señor signor père frère onkel tío graf master');
const WOMEN = list('mrs ms miss madam lady aunt auntie mother sister queen princess duchess countess baroness empress mistress frau fräulein madame mademoiselle mme mlle doña dona señora señorita signora signorina soeur tante tía gräfin baronin');
const EITHER = list('dr doctor doktor captain capt major professor prof colonel col lieutenant lt sergeant corporal general admiral commander judge reverend rev inspector detective constable president senator governor pater geheimrat docteur capitaine');
const PLAIN = list('mr sir mrs ms miss herr frau monsieur madame señor señora signor signora mademoiselle fräulein');   // any man, any woman: they set nobody apart
const WIFE = list('mrs madam madame mme frau lady señora signora doña dona duchess countess baroness baronin gräfin queen');   // a name shared with somebody else, more often than not
const SHORT = list('mr mrs ms dr capt prof rev lt col st mme mlle messrs jr');
const TITLES = new Set([...MEN, ...WOMEN, ...EITHER]);
const BEFORE = list('new old north south east west great upper lower little saint st san santa sankt mount cape lake fort port mont los las el');   // begins a name, is seldom one itself
const PLACE_WORDS = list(`street st road lane avenue square bridge river lake sea ocean bay gulf strait straits cape island islands isle isles mount mountain mountains hill hills valley forest park harbor harbour hall abbey church cathedral inn tavern hotel lodge cottage villa palace castle tower terrace crescent wharf college school hospital prison theatre museum station county city town village farm falls creek beach coast desert plains manor grange court gardens
  straße strasse platz gasse berg see fluss insel stadt dorf wald rue place pont île mont ville plaza calle río monte isla ciudad via piazza ponte fiume isola`);
const OF_WHAT = list('king queen prince princess duke duchess earl count countess baron emperor lord lady bishop cape bay gulf isle isles strait straits sea mount house church university city coast tower temple valley port land kingdom');
const LINKS = list('de la le du des del della di da dei von van der den zu zur ten ter al el ibn bin ben y e of');
const NOBODY = list(`i i'm i'll i've i'd he she it we they you him us them me who whom whose what which where when why how there here this that these those the a an and but or nor so if as no yes not oh o ah eh well now then my your his her its our their one two
  god gods lord christ heaven heavens hell bible scripture scriptures gospel christian christians christianity sir madam ma'am amen ladyship lordship majesty highness esq copyright almighty providence dieu dios dio gott
  monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december christmas easter
  montag dienstag mittwoch donnerstag freitag samstag sonnabend sonntag januar februar märz mai juni juli oktober dezember weihnachten ostern ich sie ihr ihnen ihre ihrem ihren ihrer und die der das
  chapter book part volume section act scene canto letter preface note figure table page north south east west`);
const SPOKE = list(`said says cried asked answered replied whispered shouted murmured muttered exclaimed thought told nodded smiled laughed sighed rejoined shrugged frowned wept
  sagte fragte rief antwortete dachte nickte lachte wiederholte demanda répondit cria pensa reprit dijo preguntó respondió gritó pensó disse chiese rispose gridò pensò`);
export const SAID = new Set([...SPOKE, ...list(`looked stood sat turned walked went came felt knew saw heard took wanted began stared spoke shook leaned returned continued added observed paused
  stand sah ging kam nahm dit regarda miró`)]);
const WHERE = { in: 2, into: 2, at: 1.2, near: 1.4, through: 1, across: 1.2, toward: .8, towards: .8, around: 1, round: .6, outside: 1.2, inside: 1.2, beyond: .8, aboard: 3, leaving: .8, left: .4, reached: 1, reach: 1, from: .6, to: .4, off: 1, bei: .3, nach: 1.6, aus: 1.2, à: .8, dans: 1.6, vers: .8, en: 1.2, hacia: 1, desde: 1, verso: 1 };
export const ARTICLES = list('a an the this that these those my your his her its our their some any no every each another');
const A_WORD = new Set([...ARTICLES, ...list('der die das den dem des ein eine einen einem einer eines kein keine mein meine sein seine ihr ihre dieser diese dieses diesem diesen unser unsere unserem unseren unserer meinem meinen meiner seinem seinen seiner ihrem ihren ihrer im am zum zur vom beim ins ans aufs un une le la les l ce cette mon ma mes son sa ses una uno el los las unos unas este esta mi mis su sus il lo gli i questo questa')]);
const ONE_OF = list('a an another every each no any many some two three few several ein eine einen einem einer kein keine keinen keiner viele vielen viel wenige einige einigen alle allen aller zwei drei vier fünf mehrere paar manche solche solcher jede jeder jeden jedes welche welcher welchen etwas nichts mehr un une una uno chaque cada ogni');
export const GOES_ON = list(`is was were are be been being had has have did does do will would could should might must may can and or but nor as at in on of to by for from with without into upon over under through that which who whom when while where than then so if not never now all also only still ever just again too
  war ist hatte hat und oder aber in im an am auf mit von zu als wie nicht nun auch noch est était avait a et ou mais dans sur avec pour que qui ne se era fue y o con por no è e ma che non si`);
const TO_BE_IN = list('into at near through across toward towards around round outside inside beyond aboard leaving reached reach off nach hacia desde verso');   // of a writer one says only “in Homer”
const BEINGS = list('angel angels devil deity supreme almighty creator maker saviour redeemer baptist evangelist apostle virgin muse muses fates furies griffin turk jew jews greek greeks teufel engel schöpfer diable ange diablo ángel diavolo angelo');
const ALSO_NAMES = /(?:an|ch|men|ern|ine)$/;   // Duncan, Friedrich, Carmen, Augustine: they are of a people, or a kind, only where “the” or “a” is said of them too
const OF_A_PEOPLE = /(?:[iecm]ans?|[^aeiou]ites?|ese)$/;
const HERE = list(`europe asia africa america england scotland wales britain atlantic pacific arctic mediterranean baltic caribbean adriatic aegean thames rhine danube nile seine alps andes himalaya siberia bavaria prussia saxony
  europa asien afrika amerika schottland atlantik pazifik rhein donau themse alpen preußen bayern sachsen pommern angleterre écosse afrique amérique rhin normandie bretagne
  paradise alabama alaska arizona arkansas california carolina colorado connecticut dakota delaware florida idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia wisconsin wyoming ontario quebec
  boston chicago concord salem plymouth dublin vesuvius etna sinai ararat parnassus helicon
  manhattan brooklyn philadelphia baltimore niagara hudson potomac orinoco amazon ganges indus euphrates tigris volga elbe weser oder neckar isar rhone rhône loire garonne tiber arno po severn tweed pyrenees apennines caucasus cordillera
  oxford cambridge edinburgh glasgow liverpool manchester york canterbury norwich florence venice naples milan turin genoa pisa siena lucca verona padua ravenna bologna mantua syracuse sicily tuscany lombardy romagna provence burgundy geneva cologne leipzig dresden hamburg munich frankfurt
  troy thebes sparta corinth carthage babylon nineveh jerusalem bethlehem nazareth galilee judea palestine persia mesopotamia assyria phoenicia macedonia thrace attica hellas delphi dodona olympus ithaca crete ephesus antioch alexandria constantinople byzantium pompeii`);

// What the computer knows of the world without asking anybody: countries, the cities clocks are named for, and languages, which name no one.
let world;
function theWorld() {
  if (world) return world;
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], codes = letters.flatMap((a) => letters.map((b) => a + b)), places = new Set(HERE), tongues = new Set();
  for (const lang of ['en', 'de', 'fr', 'es', 'it']) for (const [type, into] of [['region', places], ['language', tongues]]) {
    const names = new Intl.DisplayNames([lang], { type, fallback: 'none' });
    for (const code of codes) { let name; try { name = names.of(type === 'region' ? code : code.toLowerCase()); } catch { /* no such code */ } if (name) into.add(low(name)); }
  }
  for (const zone of Intl.supportedValuesOf('timeZone')) places.add(low(zone.split('/').pop().replace(/_/g, ' ')));
  return world = { places, tongues };
}

// ---- the words of a text ----
// Notes to self, marks of footnotes and citations, addresses and the signs of slant are blanked out, sign for sign, so that every word stays where it is.
export function plain(text) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return text.replace(/<!--[\s\S]*?(?:-->|$)/g, blank).replace(/\[\^[^\]\s]+\]:?|\[[^[\]\n]*@[^[\]\n]*\]/g, blank).replace(/\]\([^)\n]*\)/g, blank).replace(/https?:\/\/\S+/g, blank).replace(/[*_#>[\]\uE000-\uF8FF]/g, ' ');
}

const WORD = /\p{L}[\p{L}\p{M}\p{N}]*(?:['’\-‑]\p{L}[\p{L}\p{M}\p{N}]*)*/gu, GAP = /^\.?[ \t\u00a0]+$/, WRAPPED = /^\.?[ \t\u00a0]*\n[ \t\u00a0]*$/, ELIDED = /^(?:[ldmnstcj]|qu)['’](?=\p{Lu})/iu, OWN = /^(.+?)['’]s$/iu;
// Each word: where it is, whether it is written like a name, whether a capital says anything there, and whether it follows the word before it directly (`next`) or over the end of a line (`wraps`).
export function wordsOf(text) {
  const out = []; let last = null;
  for (const m of plain(text).matchAll(WORD)) {
    let word = m[0], start = m.index; const own = OWN.exec(word), elided = ELIDED.exec(word); if (own && own[1].length > 1) word = own[1]; if (elided) { word = word.slice(elided[0].length); start += elided[0].length; }
    const between = last ? m.input.slice(last.end, m.index).replace(/^['’]s/i, '') : '\n', cap = /^\p{Lu}/u.test(word), caps = word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase();
    const dotted = !!last && between.startsWith('.') && (SHORT.has(last.key) || /^\p{Lu}$/u.test(last.word)), begins = !elided && (!last || /[\n“"„«»‘(—–!?…:]/.test(between) || (between.includes('.') && !dotted)), joined = !!last && !last.own && (dotted || !between.includes('.'));
    out.push(last = { word, key: low(word), start, end: start + word.length, cap, caps, begins, elided: !!elided, own: !!own, next: joined && GAP.test(between), wraps: joined && WRAPPED.test(between), comma: between.startsWith(','), dot: dotted ? '.' : '' });
  }
  return out;
}

const add = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n), into = (map, key, item) => { if (!map.has(key)) map.set(key, []); map.get(key).push(item); };

// ---- every run of words that is written like a name, and how it is used ----
function phrases(chapters) {
  const { tongues, places } = theWorld(), words = new Map(); let total = 0, articles = 0, capitals = 0;
  const of = (key) => { let s = words.get(key); if (!s) words.set(key, s = { then: null, mid: 0, begin: 0, low: 0, det: 0, one: 0, adj: 0, said: 0, after: 0, titled: 0, from: null }); return s; };
  for (const { words: t } of chapters) { total += t.length;
    for (let i = 0; i < t.length; i++) {
      const w = t[i], s = of(w.key), p = w.next ? t[i - 1] : null, q = t[i + 1]?.next ? t[i + 1] : null; if (p && !p.cap && A_WORD.has(p.key)) { articles++; if (w.cap) capitals++; } if (w.caps) continue; if (!w.cap) { s.low++; continue; } if (w.begins) s.begin++; else s.mid++;
      if (q?.cap && !q.caps && !w.own) add(s.then ||= new Map(), q.key);
      if (w.elided) s.det++; if (p) { if (TITLES.has(p.key) && p.cap) s.titled++; if (/^(?:nach|in|aus|von|bis|bei|über)$/.test(p.key)) (s.from ||= new Set()).add(p.key); if (A_WORD.has(p.key)) s.det++; else if (!p.cap && p.next && /(?:e|en|em|er|es)$/.test(p.key) && A_WORD.has(t[i - 2]?.key)) s.after++; if (ONE_OF.has(p.key)) s.one++; }
      if (q && !q.cap && !w.own && !GOES_ON.has(q.key) && !SAID.has(q.key)) s.adj++; if (!w.begins && ((p && SAID.has(p.key)) || (q && !w.own && SAID.has(q.key)))) s.said++;
    } }
  const nouns = articles > 4 && capitals / articles > .35;   // as in German, where every noun has a capital
  const common = (key) => { const s = of(key); return (s.det + s.after + s.one) / Math.max(1, s.mid + s.begin) > .1; }, known = new Map();
  // 'yes', 'risky' (Will, Mother: a word of every day that is a name here too) or ''.
  const judge = (key) => {
    if (known.has(key)) return known.get(key); const s = of(key), caps = s.mid + s.begin, share = (s.mid + s.begin * .25) / (s.mid + s.begin * .25 + s.low); let is = 'yes';
    if (NOBODY.has(key) || key.length < 2 || !s.mid || tongues.has(key)) is = '';
    else if (s.one > 1 && s.one / caps > .08) is = '';   // a Quaker, every Englishman
    else if (nouns && (common(key) || /(?:ung|heit|keit|schaft|tum|nis|ion|tät|sucht|ungen|heiten|keiten)$/.test(key) || !(s.said > 1 || s.titled || places.has(key) || (s.from?.size > 1 && s.from.has('nach'))))) is = '';
    else if (/(?:ish|ese|[iecm]ans?|ch|men|man|atic|onic|ern|ine|polar)$/.test(key) && !places.has(key) && !s.said && (s.adj + s.det) / caps > .5 && (s.det / caps > .1 || !ALSO_NAMES.test(key))) is = '';   // the Spanish ships
    else if (share < .72) is = !nouns && s.mid > 3 && s.said > 1 && s.det / s.mid < .25 ? 'risky' : '';
    known.set(key, is); return is;
  };
  // The Glass Room: a word of every day that nearly always stands behind this one, with its capital, is the end of the name.
  const ends = (a, b) => { const s = of(a), n = s.then?.get(b) || 0; return !nouns && n > 2 && n / (s.mid + s.begin) > .8 && b.length > 2 && !NOBODY.has(b) && !tongues.has(b); };
  const found = new Map();
  for (const { words: t } of chapters) for (let i = 0; i < t.length; i++) {
    const w = t[i], n = t[i + 1]; if (!w.cap || w.caps) continue; const goes = !!n?.next && n.cap && !n.caps, titled = goes && TITLES.has(w.key) && !NOBODY.has(n.key) && !(nouns && common(n.key)), before = goes && BEFORE.has(w.key) && !!judge(n.key);
    let is = judge(w.key); if (is === 'risky' && w.begins && !(goes && judge(n.key) === 'yes')) is = ''; if (!is && !titled && !before) continue;
    let j = i + 1, less = 0; for (;;) {   // less: how long the name would be without a word of every day at its end
      const x = t[j]; if (!x?.next || x.caps) break; if (x.cap) { if (judge(x.key) || PLACE_WORDS.has(x.key) || (titled && j === i + 1)) { j++; continue; } if (ends(t[j - 1].key, x.key)) { less ||= j - i; j++; continue; } break; }
      if (!LINKS.has(x.key) || (x.key === 'of' && !OF_WHAT.has(t[j - 1].key))) break; let y = j + 1; if (t[y]?.next && !t[y].cap && (x.key === 'of' ? t[y].key === 'the' : LINKS.has(t[y].key))) y++; if (!(t[y]?.next && t[y].cap && !t[y].caps && judge(t[y].key))) break; j = y + 1;
    }
    const run = t.slice(i, j); if (run.length === 1 && (!is || BEFORE.has(w.key) || PLAIN.has(w.key))) continue;
    const id = run.map((x) => x.key).join(' '), p = w.next ? t[i - 1] : null, pp = p?.next && A_WORD.has(p.key) ? t[i - 2] : null, end = run.at(-1), q = t[j]; let f = found.get(id); if (!f) found.set(id, f = { id, short: less ? run.slice(0, less).map((x) => x.key).join(' ') : '', keys: run.map((x) => x.key), forms: new Map(), count: 0, person: 0, place: 0, there: 0, own: 0, who: 0, the: 0, said: 0 });
    const speaks = (p && SAID.has(p.key) ? 2 : 0) + (q?.next && !end.own && SAID.has(q.key) ? 1.5 : 0); f.count++; add(f.forms, run.map((x, k) => (k ? x.dot + ' ' : '') + x.word).join('')); if (p?.key === 'the') f.the++; if (end.own) f.own++; if (q?.next && !end.own && /^(?:who|whose|whom)$/.test(q.key)) f.who++; if (TO_BE_IN.has(pp ? pp.key : p?.key)) f.there++; if (SPOKE.has(pp ? pp.key : p?.key) || (q?.next && !end.own && SPOKE.has(q.key))) f.said++;
    f.person += speaks + (end.own ? .15 : 0) + (q?.comma && /^(?:who|whose|qui)$/.test(q.key) ? 2 : 0) + (p && /^(?:dear|poor|young|old|lieber|liebe|cher|chère|querido|caro)$/.test(p.key) ? 1.5 : 0); f.place += WHERE[p?.key] || (pp ? (WHERE[pp.key] || 0) * .6 : 0); i = j - 1;
  }
  return { found, total, nouns, words };
}

// ---- which of them are one ----
// “Captain Ahab” is Ahab. “Mr. Darcy” is Darcy, though there is a Miss Darcy, when he is named far more often. Mrs. Bennet is never simply Bennet.
// Where the text does not settle it (is Henry Clerval both Henry and Clerval?) the pair is offered, not joined.
function gather({ found, nouns, words }) {
  const { places } = theWorld(), all = [...found.values()].map((f) => { const lead = f.keys.length > 1 && TITLES.has(f.keys[0]) ? f.keys[0] : '', core = lead ? f.keys.slice(1) : f.keys; return { ...f, lead, core: core.join(' '), first: core[0], last: core.at(-1), size: core.length, geo: !lead && f.keys.length > 1 && (PLACE_WORDS.has(f.keys[0]) || PLACE_WORDS.has(f.keys.at(-1))), known: places.has(f.id) }; });
  const titled = new Map(), bare = new Map(), root = new Map(), maybe = [], sum = (l) => l.reduce((n, f) => n + f.count, 0), top = (f) => { while (root.has(f)) f = root.get(f); return f; }, join = (a, b) => { a = top(a); b = top(b); if (a !== b) root.set(a, b); };
  for (const f of all) if (f.lead) into(titled, f.core, f); else bare.set(f.core, f);
  for (const [core, those] of titled) {
    const itself = bare.get(core), wives = those.filter((f) => WIFE.has(f.lead)), girls = those.filter((f) => WOMEN.has(f.lead) && !WIFE.has(f.lead)), men = those.filter((f) => !WOMEN.has(f.lead)), rank = men.filter((f) => MEN.has(f.lead) && !PLAIN.has(f.lead)).sort((a, b) => b.count - a.count)[0];
    const man = men.filter((f) => f === rank || PLAIN.has(f.lead) || EITHER.has(f.lead)).sort((a, b) => b.count - a.count); for (const f of man.slice(1)) join(f, man[0]); for (const f of men) if (!man.includes(f)) maybe.push([f, itself || man[0]]); if (!itself) continue;
    if (man.length) { if (sum(man) >= 2 * (sum(wives) + sum(girls))) join(man[0], itself); else maybe.push([itself, man[0]]); } else { if (girls.length === 1 && !wives.length) join(girls[0], itself); for (const f of wives) maybe.push([itself, f]); }
  }
  const full = all.filter((f) => f.size > 1 && f.count > 1 && !f.geo && !f.known && !f.the && !LINKS.has(f.core.split(' ')[1])), firsts = new Map(), lasts = new Map(), one = (map, a, b) => { if (!map.has(a)) map.set(a, new Set()); map.get(a).add(b); };
  for (const f of full) { one(firsts, f.first, f.last); one(lasts, f.last, f.first); }
  for (const f of full) {
    if (f.lead) { if (bare.has(f.core)) join(f, bare.get(f.core)); continue; } if (BEFORE.has(f.first)) continue;
    const a = bare.get(f.first), z = bare.get(f.last), first = !!a && !a.geo && firsts.get(f.first).size === 1; if (first) join(f, a); if (!z || z.geo || z === a || lasts.get(f.last).size > 1) continue;
    if (!first && !(a?.count > 1) && !(titled.get(f.last) || []).some((x) => WOMEN.has(x.lead))) join(f, z); else maybe.push([first ? a : f, z]);
  }
  // “The Vincys” are no person; “Effis Mutter” is Effi's.
  const gone = new Set(), name = (core) => bare.get(core) || titled.get(core)?.[0];
  for (const f of all) if (f.size === 1 && f.core.endsWith('s')) { const less = f.core.slice(0, -1), single = name(less) || (less.endsWith('e') && name(less.slice(0, -1))); if (single && single.count > f.count * .5) { if (nouns && !f.the) join(f, single); else gone.add(f); } else if (!single && words.get(less)?.one) gone.add(f); }
  const groups = new Map(); for (const f of all) if (!gone.has(f)) into(groups, top(f), f);
  return { groups, maybe: maybe.map((pair) => pair.map(top)).filter(([a, b]) => a !== b && !gone.has(a) && !gone.has(b)) };
}

const written = (f) => [...f.forms].sort((a, b) => b[1] - a[1])[0][0];

// chapters: [{ n, words }]. Gives { names: [{ kind, name, also, count }], perhaps: [[name, name]] }, the most named first.
export function findNames(chapters) {
  const seen = phrases(chapters), { groups, maybe } = gather(seen), least = Math.min(8, 2 + Math.floor(seen.total / 50000)), names = [], of = new Map();
  for (const [top, g] of groups) {
    const sum = (key) => g.reduce((n, f) => n + f[key], 0), count = sum('count'); if (count < least) continue; const lead = g.some((f) => f.lead), geo = g.some((f) => f.geo), main = (g.some((f) => !f.lead) ? g.filter((f) => !f.lead) : g).toSorted((a, b) => b.count - a.count)[0];
    const person = sum('person') / count + (lead ? 1 : 0), place = sum('place') / count + (geo ? 1.5 : 0) + (main.known ? .25 : 0), the = sum('the') / count > .6, spoken = sum('said') / count > .03;
    // “In Homer” is said of what he wrote: nobody is ever near him, or on the way there.
    const quoted = !geo && !main.known && !the && !sum('there') && (sum('own') / count > .12 || person >= .3);
    // The Pequod is somewhere to be; the Vicar speaks.
    const kind = TITLES.has(main.core) ? 'people' : the && !lead ? (spoken || sum('who') / count > .05 || (!main.known && !geo && (BEINGS.has(main.last) || OF_A_PEOPLE.test(main.last))) ? 'people' : 'places') : !quoted && place > person * 1.2 && place > .16 && (geo || main.known || sum('place') > 2.4) ? 'places' : 'people';
    const entry = { kind, name: (the ? 'The ' : '') + written(main), also: g.filter((f) => f !== main).toSorted((a, b) => b.count - a.count).map(written), count, short: Object.fromEntries(g.filter((f) => f.short).map((f) => [f.id, f.short])) }; names.push(entry); of.set(top, entry);
  }
  return { names: names.sort((a, b) => b.count - a.count), perhaps: maybe.map((pair) => pair.map((f) => of.get(f)?.name)).filter(([a, b]) => a && b) };
}
