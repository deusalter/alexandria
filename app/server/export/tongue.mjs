// Which language a text in Latin letters is written in, told by its small words: how common each of them is in one language and in another.

// The commonest words of each, the commonest first. What stands before an apostrophe is a word here too.
const COMMON = {
  en: 'the and of to a in that is it was i he for with as his on be at by not but had this you from are or have she they which her an we all were there one my so if when their them what no will been has would who him more can do me your its into than then could some our how out up about',
  de: 'die der und in zu den das ich nicht er sie es ist mit sich ein von auf dem so eine als auch an wie war für des im aber man hat noch wenn nur aus bei nach wir oder um einen du sind was mir mich einer werden durch wird ihr sein haben einem über daß dass kann doch da vor zum zur hatte ihn habe sehr mehr diese keine',
  fr: 'de la le et les à l des il en est que un une d je qui ne pas dans ce qu elle se du pour on plus au vous s n sur son par mais c nous lui a avec tout sa ou cette sont être y même bien si comme fait était ses m avait aux ils ces où j sans leur deux tu te ta',
  es: 'de la que el en y a los se no un las del por con una su es lo para al como más o pero sus le ha me si sin sobre este ya todo esta cuando muy también fue había era son entre está ser porque nos qué yo te hay mi desde ni él tu cada así',
  it: 'di che e la il un a non per in una è si i le l da con sono del ma come al mi lo della se ha più gli nel d dei ne anche alla io ci questo delle era o quando tutto su c essere dal aveva lui lei suo sua poi nella ho tu ti chi cui',
  pt: 'a de o que e do da em um os para com não uma se as no na por mais é dos ao como mas foi ele das à seu sua ou ser quando muito nos já está eu também só pelo pela isso são entre era me depois sem aos te tu lhe há ela num',
  nl: 'de het een van en in is dat op te zijn met die niet voor er aan als ook om maar dan bij ik hij was ze zij of door naar over uit nog wel wat men meer kan je deze had dit we heeft worden al hebben tot geen u zo werd na hun moet wordt haar onder zich hem ons nu mijn daar',
  da: 'og i at det er en til på af de den som med for der ikke et har var jeg han fra men om vi sig så kan man eller skal hun hvor ud blev nu da når sin havde hvad også efter ved mig over end ham dem vil dette være denne mere op hans du alle bliver kun bare noget min dig din ind nogen uden mellem igen nå meget lidt aldrig altid gennem tilbage sådan',
  no: 'og i det er på til en som å for av at med de den ikke har han et om jeg var fra men vi så kan skal eller hun der seg ble når hva etter ved blir meg også da hadde mer ut bare nå man mot sin over du opp være alle enn vil deg din eg ikkje eit ein ei frå dei vart vert kva berre inn noen noe uten mellom igjen hvor ham dem dette denne hans kun min litt aldri alltid gjennom tilbake slik',
  sv: 'och i att det en som på är av för med den till inte om de ett jag han var men sig har så från vi kan när man eller hon ska skall hade där ut över efter nu vid sin mig också än dem blev vad mycket mot upp bara alla detta hans här vara under bli du dig din icke',
  pl: 'i w nie na z się do to że jest a o jak ale po co tak za od jego dla czy przez ze już tylko może był by go są ich jej tym mnie ma ja które który oraz było przed lub tego też gdy być tej nas kiedy nad bardzo więc jako ten jeszcze u',
  la: 'et in non est ad cum ut qui quod sed si a ab ex de ac quae quam nec esse atque etiam per hoc se aut enim sunt me quid autem eius haec tamen neque erat pro mihi te nihil omnia ille nos vel sic iam ita quo sit ne id quoque nunc inter',
};
const TONGUES = Object.keys(COMMON), SAYS = new Map();
// What a word says for a language: more the commoner it is there, and nothing where it is not among them.
TONGUES.forEach((lang, k) => COMMON[lang].split(' ').forEach((word, i) => { if (!SAYS.has(word)) SAYS.set(word, TONGUES.map(() => 0)); SAYS.get(word)[k] = Math.log(120 / (1 + 0.35 * i)); }));
// Danish and Norwegian have most of theirs in common: those say as much for the one as for the other, and what is only in one of them tells the two apart.
const DA = TONGUES.indexOf('da'), NO = TONGUES.indexOf('no'); for (const x of SAYS.values()) if (x[DA] && x[NO]) x[DA] = x[NO] = Math.max(x[DA], x[NO]);
// Letters a language is written with beside the plain ones. English, Dutch and Latin have none, and Italian too few.
const OWN = { de: /[äöüß]/, fr: /[àâçèéêëîïôœùû]/, es: /[áéíñóú]/, pt: /[áâãàçéêíóôõú]/, da: /[æøå]/, no: /[æøå]/, sv: /[åäö]/, pl: /[ąćęłńóśźż]/ };
// Letters that none of the twelve is written with. They come with names, which begin with a capital; a text full of them in its other words is in another language.
const STRANGE = /[ěščřžůťďňľĺŕőűşğıțșţăđðþýėįųķļņģŵŷơưạảấầẩậắằặẹẻếềểệịọỏốồổộớờởợụủứừửựỳỵỷ]/;

/** The language of these texts, or null where they are too short, or in none of the twelve. They are read in a dozen places, so that no long quotation decides it. */
export function tongueOf(texts) {
  const all = texts.join('\n'), part = Math.max(1500, Math.floor(all.length / 12)), words = Array.from({ length: 12 }, (_, k) => all.slice(k * part, k * part + 1500)).join(' ').normalize('NFC').match(/\p{L}+/gu) || [], low = words.map((w) => w.toLowerCase());
  if (words.length < 60 || words.filter((w, i) => STRANGE.test(low[i]) && !/^\p{Lu}(\p{Ll}|$)/u.test(w)).length > words.length * 0.03) return null;
  const said = TONGUES.map(() => 0), times = new Map(); for (const w of low) times.set(w, (times.get(w) || 0) + 1);
  for (const [w, n] of times) SAYS.get(w)?.forEach((x, k) => { said[k] += x * Math.min(n / words.length, 0.08); });   // no word makes a language by itself, as the many “a” of Hungarian would make it Portuguese
  // In its own language a text comes to about 1 or more; in one that is not here, to a half with the nearest. Learned prose has fewer small words: then its language leads the others by far, and is seen in its letters too, as Indonesian with its many “di” is not Italian, nor Swahili with “na” and “za” Polish.
  const most = Math.max(...said), k = said.indexOf(most), next = Math.max(...said.filter((_, i) => i !== k && !(k === DA && i === NO) && !(k === NO && i === DA)));
  return most > 0.6 || (most > 0.3 && most > 2 * next && low.filter((w) => OWN[TONGUES[k]]?.test(w)).length > words.length * 0.05) ? TONGUES[k] : null;
}
