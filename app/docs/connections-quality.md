# Connections Quality Evaluation (Public-Domain Books)

This report evaluates Alexandria's local candidate generator and isolated tool-less judgement pipeline on the ten public-domain starter books seeded by `npm run seed` (`app/dev-archive`, zero personal files or private notes — strictly public-domain books as directed for this public repository).

Reader-authored questions and notes are separately covered by automated regression tests in `app/tests/connections-candidates.mjs` (verifying, for example, that a reader's own biological question is answered first by *On the Origin of Species*, while an author's own first-person introduction and ordinary-word footnotes are preserved).

---

## 1. Before vs After Candidate Noise (Top 60 Public-Domain Candidates)

Both runs judged candidates from the exact same ten public-domain books (`npm run seed`) using Alexandria's real isolated tool-less `claude` judge (`judgeCandidate`, `errors: 0`). The **Before** set was dumped from `master` at `e4aa56f0`; the **After** set comes from this branch (`883c81ba`). Ranks **26–60** are a held-out slice never inspected while refining the guards.

| Slice | Set | Evaluated | Errors | Accepted (Good) | Refused / Malformed (Noise) | Acceptance | Noise Rate | Fisher two-sided *p* |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **Full Top 60** | **Before (`e4aa56f0`)** | 60 | 0 | 11 | 49 (49 / 0) | 18.3% | 81.7% | — |
| **Full Top 60** | **After (`883c81ba`)** | 60 | 0 | **22** | **38** (37 / 1) | **36.7%** | **63.3%** | **0.040** |
| Ranks 1–25 | Before (`e4aa56f0`) | 25 | 0 | 3 | 22 (22 / 0) | 12.0% | 88.0% | — |
| Ranks 1–25 | After (`883c81ba`) | 25 | 0 | **8** | **17** (16 / 1) | **32.0%** | **68.0%** | — |
| **Held-out 26–60** | Before (`e4aa56f0`) | 35 | 0 | 8 | 27 (27 / 0) | 22.9% | 77.1% | — |
| **Held-out 26–60** | **After (`883c81ba`)** | 35 | 0 | **14** | **21** (21 / 0) | **40.0%** | **60.0%** | 0.1975 |

Acceptance across the top 60 candidates exactly doubled (**18.3% → 36.7%**, **−18.4 percentage points noise**, Fisher exact two-sided `p = 0.040`). Held-out ranks 26–60 improved from **22.9% → 40.0%**, higher than ranks 1–25, confirming the improvements generalize beyond the top slice.

### Per-signal breakdown (Full Top 60)

| Signal | Before (accepted / tried) | After (accepted / tried) |
|---|---:|---:|
| `argument-parallel` | 4 / 40 (10.0%) | **10 / 26 (38.5%)** |
| `rare-phrase` | 2 / 4 (50.0%) | **7 / 25 (28.0%)** |
| `quotation-allusion` | 1 / 4 (25.0%) | **2 / 5 (40.0%)** |
| `question-answer` (book-to-book) | 2 / 4 (50.0%) | **2 / 3 (66.7%)** |
| `character-drift` | 1 / 4 (25.0%) | **1 / 1 (100.0%)** |
| `semantic` (standalone `builtin-v2`) | 1 / 4 (25.0%) | 0 / 0 (held back behind sharper signals) |

### General noise fixes shipped in this pull request

1. **Editorial frontmatter and annotator footnotes (`text-utils.mjs`, `units.mjs`):** Drops third-person editorial introductions (e.g., Jowett's introduction to *Phaedrus* and the biographical introduction to *Religio Medici*), third-person scholarly footnotes citing the book's author case-sensitively (`Emerson says:`), and biographical lifespan glossary notes (`Baron George Cuvier (1769-1832).`), while preserving an author's own first-person introduction and footnotes containing ordinary lowercase words matching an author's surname (e.g., `"king"` for `"Martin King"`).
2. **Book-to-book empirical science vs literary metaphor guard (`candidates.mjs`):** Prevents technical botany/zoology/geology specimen descriptions from colliding on figurative words with non-scientific literary prose between books, while **never** blocking a reader's own questions, notes, memories, or drafts (`provenance === 'human'`).
3. **Corpus distributional slice check (`candidates.mjs`):** Scores Random Indexing distributional dimensions (`dims 78..173`) separately from broad concept axes so shared generic topics do not double-count inside `argument-parallel`, `semantic`, and `quotation-allusion`, and avoids double-boosting redundant `semantic` + `argument-parallel` overlap on `builtin-v2`.
4. **Tighter book-to-book `question-answer` and `rare-phrase` filters (`candidates.mjs`):** Skips verse/dialogue rhetoric and personal letter questions in book-to-book matching, caps each book question to its single best answer, and skips sprawling 340+ word geographic catalogues in `rare-phrase`, while keeping human questions generous.
5. **Clause-local `character-drift` (`candidates.mjs`):** Splits clauses at new subjects, masks physical broken-object phrases (`boat's broken half`), and requires a non-passive mention of the character so incidental bystanders do not absorb another actor's traits.
6. **Per-passage diversity (`candidates.mjs`):** Limits each passage unit to at most one slot in default large-archive top-N selection so a single block does not repeat across adjacent pairs.

---

## 2. Blind Two-Model Quality Test (20 Real vs 20 Matched-Prompt Random Pairs)

Twenty real discoveries from the After run (`d-001` through `d-020`) were shuffled with twenty randomly sampled cross-work public-domain passage pairs dressed to the **exact same literary standard, anti-filler rules, Browne/Thoreau tone example, 2,400-character passage window, and JSON schema** (`buildRandomDressingPrompt` in `app/scripts/eval-connections-quality.mjs`).

### Style and length parity (20 Real vs 20 Random Controls)

| Group | Mean Title Words | Mean Thesis Words | Mean Explanation Words | Mean `wrongIf` Words | Mean Left Quote Words | Mean Right Quote Words |
|---|---:|---:|---:|---:|---:|---:|
| **Real (n = 20)** | 5.40 | 32.90 | 81.80 | 25.60 | 17.45 | 16.40 |
| **Random dressed (n = 20)** | 4.85 | 33.95 | 77.65 | 27.85 | 14.60 | 15.40 |

Two different model families (`claude-opus-5-6` and `gpt-6.3-astra`), told nothing about the groups, rated all 40 shuffled items independently. Their complete ratings and the answer key are committed under `app/docs/quality-eval/`.

| Blind Rater | Metric | Real Discoveries (n = 20) | Random Dressed (n = 20) | Separation (AUC) / *p* |
|---|---|---:|---:|---:|
| **`claude-opus-5-6`** | Truth (1–5) | **4.15** (med 4) | 3.35 (med 3) | **AUC 0.830** |
| **`claude-opus-5-6`** | Insight (1–5) | **4.40** (med 4) | 2.15 (med 2) | **AUC 0.960** |
| **`claude-opus-5-6`** | Overall (1–5) | **4.35** (med 4) | 2.25 (med 2) | **AUC 0.959** |
| **`claude-opus-5-6`** | Worth keeping | **20 / 20 (100%)** | 5 / 20 (25%) | **+75 pts** (`p = 7.7e-7`) |
| **`gpt-6.3-astra`** | Truth (1–5) | **3.55** (med 4) | 3.35 (med 3.5) | **AUC 0.551** |
| **`gpt-6.3-astra`** | Insight (1–5) | **4.50** (med 5) | 3.40 (med 3) | **AUC 0.795** |
| **`gpt-6.3-astra`** | Overall (1–5) | **4.30** (med 4) | 3.30 (med 3) | **AUC 0.743** |
| **`gpt-6.3-astra`** | Worth keeping | **19 / 20 (95%)** | 9 / 20 (45%) | **+50 pts** (`p = 1.25e-3`) |
| **Combined (both raters)** | Mean overall (1–5) | **4.33** | 2.78 | **AUC 0.913** |
| **Combined (both raters)** | Both raters say keep | **19 / 20 (95%)** | 5 / 20 (25%) | **+70 pts** (`p = 1.0e-5`) |

---

## 3. All 20 Real Discoveries Rated (with Verbatim Quotes)

Scores shown as `Claude / Codex` (`overall`, `K` = worth keeping, `D` = dismiss).

1. **Did the pagan fables know?** (`item-03`, `argument-parallel`, `4K / 5K`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-6:25`) ↔ *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:69`)
   - **Thesis:** Emerson trusts pagan myth to have already confessed the moral law that binds everyone; Browne pictures the pagans condemned under a law their stories never told them about.
   - **Quotes:** `"it would seem impossible for any fable to be invented to get any currency which was not moral"` ↔ `"What a strange vision will it be to see their poetical fictions converted into verities"`
2. **Who Gains When Love Takes Possession** (`item-06`, `argument-parallel`, `4K / 3D`) — *Phaedrus* (`t-phaedrus-2:83`) ↔ *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-6:52`)
   - **Thesis:** Emerson says love erases inequality by making another's gifts your own. Socrates' speech asks what that taking is like for the person loved, and finds that love across a gap can be constraint.
   - **Quotes:** `"But what pleasure or consolation can the beloved be receiving all this time?"` ↔ `"by love I conquer and incorporate them in my own conscious domain"`
3. **Is beauty addressed to us?** (`item-07`, `question-answer`, `4K / 4K`) — *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-10:35`) ↔ *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-10:2`)
   - **Thesis:** Emerson takes the beauty of flowers as a compliment paid to you, while Thoreau says nature's beauty thrives best with no human audience and that people fail to answer it.
   - **Quotes:** `"She flourishes most alone, far from the towns where they reside."` ↔ `"what am I to whom these sweet hints are addressed?"`
4. **Walton takes Thoreau's easier voyage** (`item-08`, `argument-parallel`, `5K / 4K`) — *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-19:4`) ↔ *Frankenstein* (`t-frankenstein-3:4`)
   - **Thesis:** Thoreau says sailing into the cold with a crew is easier than exploring yourself alone. Walton's cheerful letter from the ice shows that easier voyage: he measures progress in latitude and draws confidence from his men.
   - **Quotes:** `"it is easier to sail many thousand miles through cold and storm and cannibals, in a government ship, with five hundred men and boys to assist one"` ↔ `"my men are bold and apparently firm of purpose, nor do the floating sheets of ice that continually pass us"`
5. **The sojourner boards a train** (`item-09`, `rare-phrase`, `4K / 5K`) — *Leaves of Grass* (`t-leaves-of-grass-228:9`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:61`)
   - **Thesis:** Thoreau says men lost the wanderer's life by becoming tools of their tools. Whitman hands that same life, valley by valley and plain by plain, back to a passenger on the greatest tool of the age.
   - **Quotes:** `"I see the Humboldt range, I thread the valley and cross the river"` ↔ `"was either threading the valleys, or crossing the plains, or climbing the mountain tops"`
6. **Private misery behind public morals** (`item-11`, `argument-parallel`, `5K / 5K`) — *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:131`) ↔ *Frankenstein* (`t-frankenstein-17:5`)
   - **Thesis:** Thoreau says curing a reformer's private pain would end his philanthropy; Shelley's creature says curing his would begin it. Each traces a stance toward mankind to a personal wound, with opposite results.
   - **Quotes:** `"Let this be righted, let the spring come to him, the morning rise over his couch, and he will forsake his generous companions without apology."` ↔ `"Let him live with me in the interchange of kindness, and instead of injury I would bestow every benefit upon him"`
7. **Your thought in another's mouth** (`item-12`, `quotation-allusion`, `4K / 4K`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-7:5`) ↔ *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:6`)
   - **Thesis:** Emerson says a thought you dismiss will return to shame you from a stranger's mouth; Browne says opinions always find new minds, so recurrence proves nothing about their truth, since heresies return too.
   - **Quotes:** `"we shall be forced to take with shame our own opinion from another"` ↔ `"opinions do find, after certain revolutions, men and minds like those that first begat them"`
8. **Who kills the black lamb?** (`item-13`, `argument-parallel`, `4K / 4K`) — *On the Origin of Species* (`t-on-the-origin-of-species-by-means-of-natural-selection-4:7`) ↔ *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-11:7`)
   - **Thesis:** Emerson says nature's forms change without violence, given enough space and time. Darwin shows what that calm leaves out: slight differences count because hawks, beetles and disease keep destroying the creatures that carry the wrong ones.
   - **Quotes:** `"we should remember how essential it is in a flock of white sheep to destroy every lamb with the faintest trace of black"` ↔ `"All changes pass without violence, by reason of the two cardinal conditions of boundless space and boundless time."`
9. **Choosing to be nothing** (`item-14`, `argument-parallel`, `5K / 5K`) — *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-9:20`) ↔ *Frankenstein* (`t-frankenstein-24:79`)
   - **Thesis:** Browne thinks death must be worse than death for anyone who expects nothing after it. Frankenstein's creature expects exactly that nothing, and calls it his only consolation.
   - **Quotes:** `"unto such as consider none hereafter, it must be more than death to die"` ↔ `"Light, feeling, and sense will pass away; and in this condition must I find my happiness."`
10. **The harpoon line burns its thrower** (`item-15`, `rare-phrase`, `4K / 4K`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-6:31`) ↔ *Moby-Dick* (`t-moby-dick-61:14`)
    - **Thesis:** Emerson says speech is a harpoon whose uncoiling line can maim the one who threw it. Melville shows that recoil literally, as the line sears Stubb's own hands the instant the harpoon flies.
    - **Quotes:** `"it is a harpoon hurled at the whale, unwinding, as it flies, a coil of cord in the boat"` ↔ `"it blisteringly passed through and through both of Stubb’s hands"`
11. **Obedience: losing or overruling yourself** (`item-23`, `argument-parallel`, `5K / 4K`) — *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-20:6`) ↔ *Moby-Dick* (`t-moby-dick-9:11`)
    - **Thesis:** Thoreau says men who obey without using their own judgment sink to wood and stone. Father Mapple says right obedience begins precisely where you overrule yourself.
    - **Quotes:** `"In most cases there is no free exercise whatever of the judgment or of the moral sense"` ↔ `"And if we obey God, we must disobey ourselves"`
12. **Tertiary fossils, Ark or no Ark** (`item-24`, `rare-phrase`, `4K / 4K`) — *Moby-Dick* (`t-moby-dick-104:4`) ↔ *On the Origin of Species* (`t-on-the-origin-of-species-by-means-of-natural-selection-10:10`)
    - **Thesis:** Ishmael reads Tertiary fossils as links between vanished monsters and the Ark's animals; eight years later Darwin uses the same strata to argue that species fade one by one, with no world-sweeping catastrophe needed.
    - **Quotes:** `"seem the connecting, or at any rate intercepted links, between the antichronical creatures, and those whose remote posterity are said to have entered the Ark"` ↔ `"we have every reason to believe, from the study of the tertiary formations, that species and groups of species gradually disappear, one after another"`
13. **A pulse is not yet life** (`item-25`, `argument-parallel`, `5K / 5K`) — *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:37`) ↔ *Frankenstein* (`t-frankenstein-9:1`)
    - **Thesis:** Browne says a man may have a pulse and still not be alive if the spirit that dispels despair is missing. Victor, blood flowing but serenity gone, describes that condition from the inside.
    - **Quotes:** `"Whatsoever feels not the warm gale and gentle ventilation of this spirit (though I feel his pulse), I dare not say he lives"` ↔ `"The blood flowed freely in my veins, but a weight of despair and remorse pressed on my heart which nothing could remove."`
14. **Moth and rust, turned two ways** (`item-31`, `rare-phrase`, `4K / 5K`) — *Moby-Dick* (`t-moby-dick-16:58`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:5`)
    - **Thesis:** The same scripture about moth and rust serves opposite ends: Thoreau uses it to call a life of laying up treasure foolish, while Melville's speaker recites it while naming a tiny share for someone else.
    - **Quotes:** `"the seven hundred and seventy-seventh wouldn’t be too much, would it?—‘where moth and rust do corrupt, but lay—’"` ↔ `"laying up treasures which moth and rust will corrupt and thieves break through and steal. It is a fool’s life"`
15. **Pyramids brought down to the kitchen** (`item-33`, `quotation-allusion`, `4K / 4K`) — *Moby-Dick* (`t-moby-dick-1:7`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:88`)
    - **Thesis:** Ishmael and Thoreau both strip the pyramids of grandeur by tracing them to appetite: Ishmael makes them bake-houses for broiled ibis, while Thoreau says monuments run on vanity plus garlic, bread and butter.
    - **Quotes:** `"you see the mummies of those creatures in their huge bake-houses the pyramids"` ↔ `"The mainspring is vanity, assisted by the love of garlic and bread and butter."`
16. **Laying eggs in others' nests** (`item-34`, `rare-phrase`, `4K / 5K`) — *On the Origin of Species* (`t-on-the-origin-of-species-by-means-of-natural-selection-7:18`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:73`)
    - **Thesis:** Thoreau uses the cuckoo's borrowed nest as a rebuke to people who hand off building their homes; Darwin treats the same habit as an instinct with a practical cause, still unfinished in the ostrich.
    - **Quotes:** `"This instinct may probably be accounted for by the fact of the hens laying a large number of eggs"` ↔ `"we do like cowbirds and cuckoos, which lay their eggs in nests which other birds have built"`
17. **Ahab disowns both his legs** (`item-35`, `character-drift`, `5K / 4K`) — *Moby-Dick* (`t-moby-dick-51:3`) ↔ *Moby-Dick* (`t-moby-dick-134:29`)
    - **Thesis:** Early on, Ahab's live leg and dead limb sound out a war between life and death inside him. By the second day of the chase, he cancels that war by declaring neither leg to be himself.
    - **Quotes:** `"While his one live leg made lively echoes along the deck, every stroke of his dead limb sounded like a coffin-tap."` ↔ `"I account no living bone of mine one jot more me, than this dead one"`
18. **The soft key, kept or released** (`item-36`, `rare-phrase`, `4K / 4K`) — *The Divine Comedy* (`t-divine-comedy-longfellow-s-translation-complete-13:20`) ↔ *Leaves of Grass* (`t-leaves-of-grass-248:2`)
    - **Thesis:** Dante's speaker turns soft keys both ways to govern another man's heart; Whitman asks for the same softness only to unlock, so that he can leave. Gentleness is control in one and release in the other.
    - **Quotes:** `"So softly in unlocking and in locking,"` ↔ `"With the key of softness unlock the locks—with a whisper,"`
19. **Spring: fly off or stay rooted** (`item-38`, `rare-phrase`, `4K / 4K`) — *Leaves of Grass* (`t-leaves-of-grass-201:1`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-18:13`)
    - **Thesis:** The same spring signs push Whitman and Thoreau in opposite directions: Whitman's soul wants to break loose and sail away, while Thoreau finds renewal in what stays rooted and grows back.
    - **Quotes:** `"Come, let us lag here no longer, let us be up and away!"` ↔ `"So our human life but dies down to its root, and still puts forth its green blade to eternity."`
20. **Emerson's vision, seen from the mast-head** (`item-39`, `argument-parallel`, `5K / 4K`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-7:29`) ↔ *Moby-Dick* (`t-moby-dick-35:12`)
    - **Thesis:** Emerson treats the loss of person, place and time in vision as contact with truth; Melville shows the same dissolving in a daydreaming lookout who mistakes the ocean for the universal soul and misses the whales.
    - **Quotes:** `"The soul raised over passion beholds identity and eternal causation, perceives the self-existence of Truth and Right"` ↔ `"at last he loses his identity; takes the mystic ocean at his feet for the visible image of that deep, blue, bottomless soul, pervading mankind and nature"`

---

## 4. All 20 Matched-Prompt Random Controls Rated

Every control pair was sampled at random across different books (`seed = 20261222`) and written using `buildRandomDressingPrompt` under the same literary rules as the judge.

1. **Better Unknown, Better Let Alone** (`item-01`, `2D / 4K`) — *Frankenstein* (`7:43`) ↔ *Moby-Dick* (`100:37`): Frankenstein's father wishes he had never made a discovery that hurt him; Melville's speaker grants that a thing is best let alone and asks where to find it.
2. **Diabolism belongs to the accuser** (`item-02`, `5K / 5K`) — *Moby-Dick* (`48:1`) ↔ *Religio Medici* (`10:68`): Browne defines diabolism as slandering others; by that definition the diabolism belongs to the mariners accusing the Manilla sailors.
3. **Restless Sleepers, Whirling Needles** (`item-04`, `1D / 3D`) — *Leaves of Grass* (`229:8`) ↔ *Moby-Dick* (`123:2`): Whitman's watcher calms the restless; Melville's helmsman watches restless compass needles and only the watcher is moved.
4. **Greased Keel, Hailed Pilot** (`item-05`, `1D / 3D`) — *Moby-Dick* (`84:1`) ↔ *Leaves of Grass* (`241:1`): Melville puts a boat's readiness in its crewman's hands; Whitman puts a ship's safety in a hailed pilot.
5. **Guessed endings that excuse doing nothing** (`item-10`, `2D / 2D`) — *Frankenstein* (`24:18`) ↔ *Moby-Dick* (`17:20`): Shelley's villagers and Melville's narrator each predict a stranger's behavior will end on its own so intervening seems unnecessary.
6. **Only You Can Do This** (`item-16`, `1D / 2D`) — *Frankenstein* (`5:26`) ↔ *Leaves of Grass* (`30:6`): Clerval and Whitman's speaker each press a claim only one person can satisfy.
7. **What we leave behind misrepresents us** (`item-17`, `3D / 4K`) — *Leaves of Grass* (`103:4`) ↔ *Religio Medici* (`10:43`): Browne's dying man leaves no child to carry his disease; Whitman's poems carry nothing of the real Me.
8. **Two beds, two reversed wishes** (`item-18`, `1D / 2D`) — *Emerson, Essays* (`5:fn62`) ↔ *Leaves of Grass* (`331:1`): Sly wakes to a lord's bed he never requested; Whitman's veteran rejects comfort in bed.
9. **Shared feeling, opposite standing** (`item-19`, `3K / 5K`) — *Leaves of Grass* (`91:20`) ↔ *Frankenstein* (`15:5`): Whitman moves from shared love straight to fellowship; Shelley's creature sympathises with others and still belongs to none of them.
10. **The Catch That Catches Again** (`item-20`, `1D / 2D`) — *Walden* (`11:8`) ↔ *Moby-Dick* (`91:33`): John Field's shiners catch perch; the whalemen's catch catches the crew.
11. **Islands Peopled by Kin** (`item-21`, `3D / 4K`) — *Moby-Dick* (`14:3`) ↔ *On the Origin of Species* (`11:12`): Melville's legend and Darwin's theory both explain an island's inhabitants by a crossing from the mainland.
12. **Borrowed lights that fail or guide** (`item-22`, `3K / 4K`) — *Moby-Dick* (`32:6`) ↔ *Emerson, Essays* (`3:21`): Melville calls whale anatomists "lights" yet finds little knowledge in their books; Emerson grants books the lamp's role of guiding back to direct sight.
13. **What Each Age Is For** (`item-26`, `2D / 3D`) — *On the Origin of Species* (`4:68`) ↔ *Leaves of Grass* (`344:1`): Darwin measures success in offspring; Whitman claims for old age a sight brought out by late light alone.
14. **Hospitality before and after the story** (`item-27`, `3D / 2D`) — *Frankenstein* (`15:31`) ↔ *Leaves of Grass* (`26:316`): Shelley's old man waits on the stranger's story; Whitman's host feeds first and asks nothing except that the guest leave.
15. **Courtesy Hides, Prejudice Invents** (`item-28`, `2D / 2D`) — *Emerson, Essays* (`6:fn58`) ↔ *Frankenstein* (`15:26`): Emerson's visitors met graciousness hiding reluctance; the creature meets prejudice hiding kindness.
16. **Hardy Bodies, Unendurable Company** (`item-29`, `2D / 2D`) — *Frankenstein* (`15:12`) ↔ *Religio Medici* (`9:17`): Shelley's creature and Browne's ghosts endure physical harm yet cannot bear disdain or company.
17. **Bulk and sound mislead about substance** (`item-30`, `2D / 4K`) — *Religio Medici* (`8:15`) ↔ *Walden* (`18:17`): Browne's ashes and Thoreau's goose each present volume larger than their substance.
18. **Rank Bodies, Spoken and Read** (`item-32`, `3K / 5K`) — *Leaves of Grass* (`26:142`) ↔ *Frankenstein* (`15:8`): Whitman's frank body description frees it; Frankenstein's journal makes the creature loathe himself.
19. **Saddened Voice, Starched Collar** (`item-37`, `3K / 5K`) — *Leaves of Grass* (`191:5`) ↔ *Heart of Darkness* (`1:43`): Whitman's singer lets ruin into his voice; Conrad's accountant keeps ruin off his starched collar.
20. **What Comes Back Larger** (`item-40`, `2D / 3D`) — *Leaves of Grass* (`26:319`) ↔ *Heart of Darkness* (`1:70`): Whitman's teacher is proved wide by the student who outgrows him; Marlow's jig returns from the forest as thunder.

---

## 5. Exact Blind Rating Prompt and Reproduction

### Blind rating prompt given verbatim to both raters

> You are acting as a careful, independent literary reader rating proposed connections between pairs of passages from public-domain books. Read ONLY `blind-packet.json`. For each of the 40 items (`item-01` through `item-40`), read both passages (quote + context) and the proposed title, thesis, explanation, and wrongIf carefully. Rate each item independently on:
> - `truth` (integer 1 to 5): Does the claim accurately represent what both passages actually say, without twisting, stretching, or hallucinating? (1 = false/forced, 3 = partly true with stretch, 5 = completely faithful to both passages)
> - `insight` (integer 1 to 5): Does placing these two passages side by side sharpen, answer, echo, or illuminate either one in a way a careful reader would actually value? (1 = trivial/unrelated/pun, 3 = mildly interesting, 5 = genuinely illuminating)
> - `overall` (integer 1 to 5): Overall quality as a reading discovery you would want surfaced in a personal reading archive.
> - `worthKeeping` (boolean): Would a careful reader keep this discovery rather than dismiss it?
> - `note` (1 concise sentence explaining your judgement).

### Reproducing the scoring table immediately (offline, zero agent calls)

```sh
cd app
node scripts/eval-connections-quality.mjs --score \
  --key docs/quality-eval/answer-key.json \
  --ratings docs/quality-eval/ratings-claude.json docs/quality-eval/ratings-codex.json
```

### Reproducing the full before/after evaluation from scratch (requires local `claude` CLI)

```sh
cd app
npm run seed

# 1. Dump the 60-candidate baseline from master (e4aa56f0)
git checkout e4aa56f0 -- server/connections/text-utils.mjs server/connections/units.mjs server/connections/candidates.mjs
node scripts/eval-connections-quality.mjs --dump-top --count 60 --out /tmp/alex-eval/baseline-60.json
git checkout HEAD -- server/connections/text-utils.mjs server/connections/units.mjs server/connections/candidates.mjs

# 2. Judge 60 Before vs 60 After candidates and dress 20 matched-prompt random controls
node scripts/eval-connections-quality.mjs --eval-top \
  --count 60 --target-real 20 --max-scan 95 --concurrency 4 \
  --baseline /tmp/alex-eval/baseline-60.json \
  --out /tmp/alex-eval

# 3. Have two independent models rate /tmp/alex-eval/blind-packet.json with the prompt above, then score:
node scripts/eval-connections-quality.mjs --score \
  --key /tmp/alex-eval/answer-key.json \
  --ratings /tmp/alex-eval/ratings-model-a.json /tmp/alex-eval/ratings-model-b.json
```
