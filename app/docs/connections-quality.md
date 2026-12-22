# Connections quality evaluation (public-domain books)

This report measures Alexandria's connection pipeline (`app/server/connections/`) strictly on the ten public-domain starter books seeded by `npm run seed`:

*The Divine Comedy* (Dante / Longfellow), *Essays* (Emerson), *Frankenstein* (Shelley), *Heart of Darkness* (Conrad), *Leaves of Grass* (Whitman), *Moby-Dick* (Melville), *On the Origin of Species* (Darwin), *Phaedrus* (Plato / Jowett), *Religio Medici / Hydriotaphia* (Browne), and *Walden / Civil Disobedience* (Thoreau).

No personal files, notes, drafts, or invented memories were added. Every number below comes from running `app/scripts/eval-connections-quality.mjs` against temporary copies of the ten seeded public-domain books and judging each candidate pair one at a time via the isolated, tool-less Claude CLI (`judgeCandidate`).

## 1. Candidate noise before vs after

Both the baseline (`origin/master` before this pull request) and the improved candidate generator produced their top 25 candidates across the ten public-domain books. Identical pairs appearing in both sets were judged once under the same ruthless isolated judge prompt (which instructs the judge to refuse 70–85% of candidates and accept only specific, grounded connections).

| Metric (top 25 public-domain candidates) | Before | After | Change |
| --- | ---: | ---: | ---: |
| **Accepted by isolated judge** | **7 / 25** (28.0%) | **10 / 25** (40.0%) | **+12.0 pp** (+43% relative) |
| **Refused as noise** | **18 / 25** (72.0%) | **15 / 25** (60.0%) | **−12.0 pp** |
| **Editorial / translator misattributions** | **3** | **0** | **−100%** |
| **Malformed judge replies** | 0 | 0 | 0 |

### Per-signal acceptance (before vs after)

| Signal | Before accepted / tried | After accepted / tried |
| --- | ---: | ---: |
| `rare-phrase` | 2 / 4 (50%) | **3 / 5** (60%) |
| `quotation-allusion` | 1 / 4 (25%) | **3 / 5** (60%) |
| `character-drift` | 1 / 4 (25%) | **1 / 2** (50%) |
| `argument-parallel` | 0 / 5 (0%) | **2 / 5** (40%) |
| `question-answer` | 2 / 4 (50%) | **1 / 5** (20%) |
| `semantic` | 1 / 4 (25%) | 0 / 3 (0%) |

### Six general noise sources removed

1. **Editorial introductions and annotator footnotes (`text-utils.mjs`, `units.mjs`):** Translator and editor introductions titled `INTRODUCTION` (such as Benjamin Jowett's commentary on *Phaedrus* and the biographical introduction to *Religio Medici*) and third-person editorial footnotes (`"Emerson says: ..."`) slipped through earlier boilerplate filters and were misattributed to Plato or Emerson. All editorial introductions and third-person annotator footnotes are now filtered while keeping an author's own first-person introduction.
2. **Empirical natural-history prose colliding with literary metaphor (`candidates.mjs`):** Empirical botany, breeding, and biogeography passages in *Origin of Species* (pollen on flowers, frogs on oceanic islands, hereditary deviations in domesticated species) previously flooded `argument-parallel` against figurative mentions of flowers, fruit, seeds, or originality in Emerson and Thoreau. A general empirical-science-vs-metaphor guard blocks surface botanical/zoological collisions unless both sides engage scientific inquiry or share deep extinction/oblivion themes.
3. **Single-axis concept double-counting (`candidates.mjs`):** Because the 26 concept axes make up part of the combined embedding vector, two passages touching one broad topical axis (`nature-wild`, `voyage-sea`, `love-desire`, `guilt-judgement`) previously scored ~0.90 on both concept cosine and full embedding cosine despite unrelated contexts. Scoring now inspects the corpus-trained distributional Random Indexing slice (`dims 78..173`) directly and requires multi-axis or distributionally backed convergence.
4. **Incidental bystanders absorbing another actor's traits (`candidates.mjs`):** `character-drift` previously summed trait words across whole sentences, attributing *"the trembling Dough-Boy"* to Queequeg and *"Ahab clinging to his boat's broken half"* to Fedallah. Trait windows are now strictly clause-local (±9 tokens around the character, stopping at clause boundaries or another proper name, and masking physical broken objects like *"broken keel"* / *"boat's broken half"*).
5. **Rhetorical verse questions and dramatic narrative scenes (`candidates.mjs`):** `question-answer` now skips lyrical verse exclamations (e.g., Whitman's *"What stranger miracle?"*) and past-tense action/dialogue scenes as answer candidates, and requires higher question-sentence specificity.
6. **Casual single name-drops and catalog lists (`candidates.mjs`):** `quotation-allusion` now skips dense proper-name catalogs (such as Whitman's lists of philosophers or world cities) and requires shared conceptual and distributional grounding before pairing two passages that happen to mention Homer, Plato, or Solomon. Signal calibration and round-robin priority now put higher-precision `rare-phrase`, `quotation-allusion`, and `character-drift` ahead of broad `semantic`-only guesses.

## 2. What the app finds on real passages

### Good connections found (all 10 accepted from the top 25 after fixes)

Every quote below is verified verbatim (`start..end`) against the seeded public-domain archive. Blind overall ratings (1–5) and worth-keeping verdicts from two independent models (`claude-opus-5-6` and `gpt-6.3-astra`, shown shuffled pairs with no group or signal labels) appear alongside each discovery:

1. **The sojourner boards a train** (`rare-phrase`) — *Leaves of Grass* (`t-leaves-of-grass-227:9`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:61`) — Blind ratings: **5 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"I see the Humboldt range, I thread the valley and cross the river"* ↔ *"was either threading the valleys, or crossing the plains, or climbing the mountain tops"*
   - Claim: Thoreau says men lost the wanderer's life by becoming tools of their tools. Whitman hands that same life, valley by valley and plain by plain, back to a passenger on the greatest tool of the age.
2. **The soft key, kept or released** (`rare-phrase`) — *The Divine Comedy* (`t-divine-comedy-longfellow-s-translation-complete-13:20`) ↔ *Leaves of Grass* (`t-leaves-of-grass-247:2`) — Blind ratings: **5 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"So softly in unlocking and in locking,"* ↔ *"With the key of softness unlock the locks—with a whisper,"*
   - Claim: Dante's speaker turns soft keys both ways to govern another man's heart; Whitman asks for the same softness only to unlock, so that he can leave. Gentleness is control in one and release in the other.
3. **Your thought in another's mouth** (`quotation-allusion`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-5:5`) ↔ *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:6`) — Blind ratings: **5 / keep** (Claude), **4 / keep** (Codex)
   - Quotes: *"we shall be forced to take with shame our own opinion from another"* ↔ *"opinions do find, after certain revolutions, men and minds like those that first begat them"*
   - Claim: Emerson says a thought you dismiss will return to shame you from a stranger's mouth; Browne says opinions always find new minds, so recurrence proves nothing about their truth, since heresies return too.
4. **Pyramids brought down to the kitchen** (`quotation-allusion`) — *Moby-Dick* (`t-moby-dick-1:7`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-2:88`) — Blind ratings: **4 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"you see the mummies of those creatures in their huge bake-houses the pyramids"* ↔ *"The mainspring is vanity, assisted by the love of garlic and bread and butter."*
   - Claim: Ishmael and Thoreau both strip the pyramids of grandeur by tracing them to appetite: Ishmael makes them bake-houses for broiled ibis, while Thoreau says monuments run on vanity plus garlic, bread and butter.
5. **Ahab disowns both his legs** (`character-drift`) — *Moby-Dick* (`t-moby-dick-51:3` ↔ `t-moby-dick-134:29`) — Blind ratings: **4 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"While his one live leg made lively echoes along the deck, every stroke of his dead limb sounded like a coffin-tap."* ↔ *"I account no living bone of mine one jot more me, than this dead one"*
   - Claim: Early on, Ahab's live leg and dead limb sound out a war between life and death inside him. By the second day of the chase, he cancels that war by declaring neither leg to be himself.
6. **Spring: fly off or stay rooted** (`rare-phrase`) — *Leaves of Grass* (`t-leaves-of-grass-200:1`) ↔ *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-18:13`) — Blind ratings: **4 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"Come, let us lag here no longer, let us be up and away!"* ↔ *"So our human life but dies down to its root, and still puts forth its green blade to eternity."*
   - Claim: The same spring signs push Whitman and Thoreau in opposite directions: Whitman's soul wants to break loose and sail away, while Thoreau finds renewal in what stays rooted and grows back.
7. **Can the world's source be unmade?** (`argument-parallel`) — *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:60`) ↔ *Phaedrus* (`t-phaedrus-2:115`) — Blind ratings: **4 / keep** (Claude), **4 / keep** (Codex)
   - Quotes: *"nor will ever perish upon the ruins of its own principles"* ↔ *"this can neither be destroyed nor begotten, else the whole heavens and all creation would collapse and stand still"*
   - Claim: Browne and Plato both deny that the world can fail from within, but Plato makes its source of motion indestructible, while Browne says the God who created it can also annihilate it.
8. **Is beauty addressed to us?** (`question-answer`) — *Walden* (`t-walden-and-on-the-duty-of-civil-disobedience-10:35`) ↔ *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-8:2`) — Blind ratings: **3 / keep** (Claude), **5 / keep** (Codex)
   - Quotes: *"what youth or maiden conspires with the wild luxuriant beauty of Nature?"* ↔ *"what am I to whom these sweet hints are addressed?"*
   - Claim: Emerson takes the beauty of flowers as a compliment paid to you, while Thoreau says nature's beauty thrives best with no human audience and that people fail to answer it.
9. **Whose light is the inner light?** (`quotation-allusion`) — *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-5:5`) ↔ *Religio Medici* (`t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-3:37`) — Blind ratings: **5 / keep** (Claude), **3 / drop** (Codex)
   - Claim: Emerson and Browne both rank an inner light above the brightest outer one, but Emerson tells you to claim it as your own thought, while Browne insists it is God's and no part of you.
10. **Who Pays to Correct Injustice** (`argument-parallel`) — *Civil Disobedience* (`t-walden-and-on-the-duty-of-civil-disobedience-20:11`) ↔ *Emerson, Essays* (`t-essays-by-ralph-waldo-emerson-4:14`) — Blind ratings: **4 / keep** (Claude), **3 / drop** (Codex)
    - Claim: Emerson trusts that bad government brings on its own correction. Thoreau says the wrongdoers must undo the wrong themselves, even if it destroys them.

### Examples of noise removed from the top 25

- **Botany vs gift essay (`argument-parallel`):** *Origin of Species* (`4:25`, pollen transfer on trees with innumerable flowers) ↔ *Emerson, Gifts* (`8:2`, why flowers make good presents) — refused as pure word-level coincidence; now eliminated by the empirical-science guard.
- **Translator commentary misattributed to Plato (`quotation-allusion` & `argument-parallel`):** Jowett's `INTRODUCTION` (`t-phaedrus-1:42`, `t-phaedrus-1:58`) comparing Plato to Aristotle ↔ *Religio Medici* and *Emerson* — now excluded at unit extraction.
- **Editor footnote misattributed to Emerson (`rare-phrase`):** `t-essays-by-ralph-waldo-emerson-end-1:fn54` (*"Of this great English poet and prose writer..., Emerson says:"*) ↔ *Phaedrus* — now excluded at unit extraction.
- **Bystander character drift (`character-drift`):** Queequeg (`t-moby-dick-34:9` ↔ `110:6`, attributing Dough-Boy's trembling and the carpenter's orders to Queequeg) and Fedallah (`48:6` ↔ `134:24`, attributing Ahab clinging to his boat's broken half to Fedallah) — now eliminated by clause-local subject windows and physical-object masking.
- **Surface word collisions in `semantic` and `question-answer`:** *Frankenstein* (`7:9`, mourning *"my beloved William!"*) ↔ *Phaedrus* (`2:82`, possessive lover and beloved); Whitman's rhetorical sea exclamation (`210:2`) ↔ Melville's comical porpoise classification (`32:42`); casual single name-drops of Homer and Solomon across unrelated arguments — all dropped from the top 25.

### Remaining noise still caught by the judge

Fifteen of the top 25 local candidates were still refused by the isolated judge — for example, Whitman's continental catalogue (`86:2`) ↔ Thoreau's joking list of wild sounds (`5:27`), Browne on decayed teeth surviving cremation (`10:35`) ↔ Thoreau's figure of a political backbone (`20:16`), and *Phaedrus* (`2:83`) ↔ *Religio Medici* (`4:19`) sharing generic love/affection vocabulary. The local stage is deliberately fast and zero-dependency; the isolated judge reliably rejects these 15 pairs before they ever reach the reader.

## 3. Blind two-model quality test (real discoveries vs random dressed pairs)

To prove that the accepted public-domain discoveries beat random passage pairs dressed in the exact same JSON format, tone, length, and verbatim quote style, all 10 accepted discoveries from the AFTER top-25 run were mixed with 10 random cross-book public-domain pairs dressed by the same Claude CLI. All 20 items were stripped of group labels, signals, scores, and IDs, shuffled (`item-01`..`item-20`), and rated blind by two independent models told nothing about real vs random (`claude-opus-5-6` and `gpt-6.3-astra`):

| Metric | `claude-opus-5-6` Real (`n=10`) | `claude-opus-5-6` Random (`n=10`) | `claude-opus-5-6` AUC / Diff | `gpt-6.3-astra` Real (`n=10`) | `gpt-6.3-astra` Random (`n=10`) | `gpt-6.3-astra` AUC / Diff |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Truth** (1–5 mean / med) | **4.00** / 4.0 | 3.20 / 3.0 | **AUC 0.900** (+0.80) | **4.20** / 4.0 | 3.50 / 3.5 | **AUC 0.690** (+0.70) |
| **Insight** (1–5 mean / med) | **4.30** / 4.0 | 2.10 / 2.0 | **AUC 0.985** (+2.20) | **4.70** / 5.0 | 2.80 / 3.0 | **AUC 0.970** (+1.90) |
| **Overall** (1–5 mean / med) | **4.30** / 4.0 | 2.10 / 2.0 | **AUC 0.985** (+2.20) | **4.40** / 5.0 | 2.70 / 2.5 | **AUC 0.910** (+1.70) |
| **Worth keeping** | **100%** (10/10) | **0%** (0/10) | **+100 pp** | **80%** (8/10) | **20%** (2/10) | **+60 pp** |

- Zero real discoveries scored 2 or below overall from either blind rater.
- Both blind raters gave 5/5 overall to *"The sojourner boards a train"* and *"The soft key, kept or released"*, and agreed on keeping 8 of the 10 real discoveries (while agreeing on rejecting 8 of the 10 random controls).

## Reproducing

```bash
cd app
npm run seed
node scripts/eval-connections-quality.mjs --preview-candidates --limit 25
node scripts/eval-connections-quality.mjs --eval-top --count 25 --out /tmp/alex-eval
node scripts/eval-connections-quality.mjs --score --key /tmp/alex-eval/answer-key.json --ratings /tmp/alex-eval/r1.json /tmp/alex-eval/r2.json
```
