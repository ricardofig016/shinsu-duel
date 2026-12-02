# Card Authoring — Shinsu Duel

This document is the **entry point** for anyone modifying cards or rules. It does not restate grammar, game rules, or runtime internals — those live in their authoritative files, which this document routes you to. It covers only what those files don't: **how to find the right source of truth for your task**, and the **raw text conventions** that keep card prose consistent.

---

## Pick your task

Read the listed files **in order**. Each task needs a different subset; you rarely need everything.

### Add a new card

1. [`RULES.md`](../RULES.md) — the game vocabulary (keywords, conditions, traits, positions, attributes) and mechanics the card must match.
2. [`docs/COMPILED_CARD_DSL.md`](./COMPILED_CARD_DSL.md) — the full structured-node grammar (nodes, targets, predicates, modifiers, triggers, deck constraints, keywords).
3. [`scripts/card-create.js`](../scripts/card-create.js) — the scaffold for a new card (`npm run create:card <type> <name>`).
4. [`scripts/card-validate.js`](../scripts/card-validate.js) — **domain rules the schema does not enforce**: allowed affiliations/traits/positions/attributes, rank→cost ranges, filename convention, evolution/ignition cross-reference existence.
5. Copy an existing card of the same type as a structural template (see _Reference cards_ below).
6. Optional artwork: drop `<normalizeName(name)>.png` into the artworks folder — see _Card artwork_ below.

### Modify an existing card's effect

1. [`docs/COMPILED_CARD_DSL.md`](./COMPILED_CARD_DSL.md) — the node/field grammar for the effect you are changing.
2. The card's own YAML in [`data/cards/`](../data/cards/) plus its nearest structural neighbor.
3. The compiler rules that constrain how you author: code mapping in [`scripts/lib/compile-normalize.js`](../scripts/lib/compile-normalize.js) and [`scripts/lib/compile-card.js`](../scripts/lib/compile-card.js), evolve/ignite cross-refs in [`scripts/lib/transformation-links.js`](../scripts/lib/transformation-links.js), cardId assignment in [`scripts/card-compile.js`](../scripts/card-compile.js).

### Modify an existing rule / mechanic

1. [`RULES.md`](../RULES.md) — the rule itself (this is the authoritative spec; cards are made to match it).
2. The subsystem doc that owns the behavior — see the architecture docs list in [`README.md`](../README.md) and `docs/`.
3. The implementing runtime file (e.g. [`TargetResolver.js`](../server/game/TargetResolver.js) for targeting rules) — a rule change is a code change, not a card change.

### Add a new rule / new effect type

1. [`docs/COMPILED_CARD_DSL.md`](./COMPILED_CARD_DSL.md) + both schemas (`schemas/card.schema.json`, `schemas/compiled-cards.schema.json`) — the contract you must extend.
2. [`docs/HANDLER_SYSTEM_ARCHITECTURE.md`](./HANDLER_SYSTEM_ARCHITECTURE.md) — how a new `type` maps to a handler and registers in [`EffectResolver.js`](../server/game/EffectResolver.js).
3. [`docs/SERVICE_LAYER_ARCHITECTURE.md`](./SERVICE_LAYER_ARCHITECTURE.md) — the authoritative services any new mutation must delegate to.
4. [`AGENTS.md`](../AGENTS.md) — mandatory process for rules changes (test + regression + docs discipline).

### Reference cards

Structural patterns live in the existing cards — read the closest match before authoring:

| Need                                         | Reference                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Minimal unit / skill / equipment             | `data/cards/units/standard/rachel.yml`, `data/cards/skills/healing_potion.yml`, `data/cards/equipments/frog_fisher.yml`                  |
| Evolution pair                               | `data/cards/units/standard/karaka.yml` + `karaka_ii.yml`                                                                                 |
| Ignition pair                                | `data/cards/equipments/narumada.yml` + `narumada_ignited.yml`                                                                            |
| Landmark / Shinheuh / Conduit                | `data/cards/units/landmark/floor_of_death.yml`, `data/cards/units/shinheuh/stone_doll.yml`, `data/cards/units/conduit/conduit.yml`       |
| Series group (`series` + series card target) | `data/cards/skills/incinerate_i.yml`, `data/cards/skills/fire_core.yml`                                                                 |
| Deck constraint (`generated_by`)             | `data/cards/skills/incinerate_iv.yml`                                                                                                    |
| Deck constraint (`unreachable`)              | `data/cards/equipments/narumada_ignited.yml`                                                                                             |
| Structured triggers / modifiers              | `data/cards/units/standard/karaka_ii.yml`, `data/cards/units/landmark/wooden_horse.yml`, `data/cards/units/standard/evan_edrok.yml`      |
| Compound chains (`sequence` / `conditional`) | `data/cards/units/standard/ja_wangnan.yml`, `data/cards/skills/baang.yml`                                                                |

---

## The one caveat every author must know

**`npm run validate:cards` passing does not mean a card works at runtime.** The schema and compiler validate _shape_; they do not guarantee a handler exists for every `type`.

`schemas/dsl-catalog.json` is the inventory of every accepted `type` and the runtime owner each category requires. Before authoring an effect, confirm its `type` has an owner: [`server/game/EffectResolver.js`](../server/game/EffectResolver.js) (structural nodes + handler registry) for effects, [`server/game/services/PassiveManager.js`](../server/game/services/PassiveManager.js) for passive triggers, [`server/game/services/ModifierService.js`](../server/game/services/ModifierService.js) for always-on modifiers, and [`server/game/services/GlobalRuleRegistry.js`](../server/game/services/GlobalRuleRegistry.js) for landmark rules. The runtime ownership coverage test in [`CardDataAudit.test.js`](../server/game/tests/integration/CardDataAudit.test.js) fails while any cataloged effect type has no registered handler, so the gap stays visible; at runtime an effect `type` with no handler throws through `EffectResolver`.

---

## Card artwork

A card's artwork file is `<normalizeName(name)>.png` in [`public/assets/images/artworks/`](../public/assets/images/artworks/) (lowercase snake_case: "Twenty-Fifth Baam" → `twenty_fifth_baam.png`, "Karaka II" → `karaka_ii.png`, "Woon's Hammer" → `woons_hammer.png`; apostrophes are dropped, not turned into underscores). The slug is the same derivation the filename convention enforces on the YAML source, so one rule binds card name, card file, and artwork file. Target format is a 1200x800 PNG; the image processing pipeline is documented in that folder's README.

The compiler binds the file at compile time and stamps the resolved path into the compiled card as `artworkPath`; runtime and frontend never derive artwork paths themselves. Two warn-only build notices keep the folder honest:

- **Missing artwork** — every card whose slug has no file.
- **Unmatched files** — artwork files whose slug matches no card, almost always a typo or a renamed card; rename the file together with the card.

Both are warnings, never build failures: a card without art renders the frontend placeholder until its file lands.

---

## Card identity: slug versus cardId

A card carries two identifiers with different lifetimes:

- **slug** (`normalizeName(name)`) — the persistent identifier. The compiler stamps it into every compiled card as `slug` and refuses a compile when two names produce the same slug. Everything persisted outside a running game — deck collections, starter decks — references cards by slug, so adding or reordering cards never corrupts stored decks. A rename changes the slug by definition: the file, artwork, and slug move together in one commit, and stored decks referencing the old slug fail loudly instead of pointing at the wrong card.
- **cardId** — the runtime identifier: a name-sorted compile-time index. `GameState`, handlers, instance ids (`Card#<cardId>#<seq>`), and every in-memory structure consume cardIds; nothing outside the runtime may persist them. When a stored slug list meets the engine (for example when a deck starts a game), the boundary resolves slugs to cardIds through the compiled catalog.

---

## Evolution naming

Evolved units are linked to their base by a Roman-numeral stage marker at the end of the card name: `Karaka` → `Karaka II` → `Karaka III`. The compiler resolves each unit's `evolve:` target as `<root> <next stage>` and writes the reverse `evolvedFrom` link, so stage names are the only link carrier — never append generic suffixes like "- Evolved".

Rules enforced by `npm run validate:cards`:

- A unit whose name ends in a Roman numeral ≥ II must have its parent stage on record (`Karaka III` requires `Karaka II`, which requires `Karaka`).
- Stage markers are reserved: don't name a base unit with a trailing numeral (use words or Arabic digits instead — the marker parser ignores numerals outside the supported window).
- Each `evolve:` trigger list must point at an existing unit one stage up.

The supported marker set lives in [`scripts/lib/stage-name.js`](../scripts/lib/stage-name.js).

The same applies to ignition targets (`<name> - Ignited`): a transformed card — any evolution or ignition target — is authored [Unreachable](./COMPILED_CARD_DSL.md#deck-constraints) (`deckConstraints: [{ type: unreachable }]`), because it enters play only through its base card's trigger and can never be included in a deck. Author the constraint in the target card's own YAML; nothing derives it.

---

## Card design

The card frame and layout are designed in the [Shinsu Duel Figma file](https://www.figma.com/design/7zMg02emi5SlJAJbpdYuRi/Shinsu-Duel). Consult it when a task touches how cards look on screen.

---

## Raw text conventions

`raw` is player-visible display text. It compiles into display segments and may embed explicit links, but it must read consistently. Follow these conventions from the existing card set; when unsure, match the phrasing of the nearest reference card.

### Inline links

Wrap every reference to shared game vocabulary in an explicit link so the UI can highlight it and show a hover preview. Link types are `card`, `condition`, `trait`, `attribute`, `position`, `affiliation`, `series`, `keyword`, `rule`, `trigger`, and `rank`: `[[card:Bull]]`, `[[condition:Burned]]`, `[[trait:Strong]]`, `[[attribute:Anima]]`, `[[position:Spear Bearer]]`, `[[affiliation:Team Baam]]`, `[[series:Incinerate]]`, `[[keyword:Quick]]`, `[[rule:Shinsu]]`, `[[trigger:Deploy]]`, and `[[rank:Regular]]`. A numeric catalog entry uses one more, the `value` slot, which has no target to resolve and is described below. Structural address words stay plain even when a glossary entry exists for them: `ally`, `enemy`, `deck`, `hand`, `unit`, `card`, `skill`, `equipment`, `damage`, `HP`, and line words like `frontline`. The first pipe overrides the displayed text (`[[card:Kranos|Kranos' Blade]]`); further pipes are reserved parameters — do not add any yet. Every target must exist, or the compile fails with the source path. Link cards wherever the prose names one — the linked card also appears among the card's related cards. See `docs/COMPILED_CARD_DSL.md` → [Display text and links](./COMPILED_CARD_DSL.md#display-text-and-links) for the full contract.

The same syntax and the same rules apply to the prose in the shared catalogs (`server/data/attributes.json`, `traits.json`, `positions.json`, `conditions.json`, `glossary.json`): attribute descriptions and effect lines, condition/trait/position descriptions, and glossary copy. Write that copy in sentence case and its links in title case, exactly as above. A card inherits the mentions of any shared copy it carries or names, so linking `[[card:Fire Core]]` in the Hwayeomsa effect puts Fire Core on the related cards of every Hwayeomsa card. Never link a structural address word, and leave `affiliations.json` plain — it is out of scope. See [Shared catalog copy](./COMPILED_CARD_DSL.md#shared-catalog-copy).

A numeric catalog entry writes its number as a value slot, not a literal placeholder: `I take -[[value:trait]] damage from all sources` in `traits.json`, `Turn end: I take [[value:condition]] damage` in `conditions.json`, and `[[value:count]] cards remaining` in the deck HUD copy. A value slot has no target to resolve; it is filled from the instance when the copy is displayed, and shows `x` where there is no instance. Exactly one slot on a numeric entry, none on any other, and the `numeric` flag stays in step with the copy. See [Value slots](./COMPILED_CARD_DSL.md#value-slots).


### Voice and case

- **First person for the card itself**: `I` / `me` / `my` — "Heal me 3 HP", "I deal +1 damage", "Give me Ghost".
- **Second person for the controlling player**: `you` / `your` — "In your hand", "From your deck".
- **Third person for the bearer** (equipment): "The Bearer's" — "The Bearer has Pierce 1".
- **Every raw text field starts with a capital letter, and text after a trigger label is capitalized too.**
- **Every link displays title case**, including rule, trigger, keyword, condition, trait, rank, and catalog links. Use a display alias only when grammar requires a different form.
- **Canonical trigger shorthand is limited to these forms:** `when i am deployed` → `Deploy`, `when i die` → `Death`, `when i evolve` → `Evolve`, and `when i ignite` → `Ignite`. Do not collapse other clauses such as `when i'm equipped with ...` or `whenever you draw ...`.
- **Mechanic keywords are title case**: `Light Up`, `Extinguish`, `Reclaim`, `Compress`, `Charge`, `Slay`, `Disarm`, `Silence`, `Cleanse`, `Quick`, `Free`, `Unreachable`, and `Spend`, plus all condition and trait names (`Burned`, `Rooted`, `Taunt`, …).
- **Amounts are digits**, never words — `Deal 4`, `Heal 2 HP`, `Burned 3+`.

### Canonical phrasings by effect

| Intent                         | Canonical form                                                                    | Examples                                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Damage                         | `deal {n} to {target}`                                                            | `deal 4 to an enemy`, `deal 2 to 2 enemies`, `deal 3 to all enemies`, `deal 3 to a frontline enemy`, `deal 3 to all Rooted enemies`, `deal 3 to an enemy with Exhausted` |
| Heal                           | `heal {target} {n} HP`                                                            | `heal an ally 5 HP`, `heal me 3 HP`, `heal the bearer 2 HP`, `heal a team sweet and sour member 1 HP`, `heal enemy Conduit 2 HP`                                         |
| Give a condition (numeric)     | `give {Condition} {n} to {target}`                                                | `give Burned 1 to an enemy`, `give Poisoned 1 to a backline enemy`                                                                                                       |
| Give a condition (non-numeric) | `give {target} {Condition}`                                                       | `give an enemy Doomed`, `give me Ghost`                                                                                                                                  |
| Grant a trait                  | `give {target} {Trait} {n}` / `the bearer has {Trait} {n}` / `i have {Trait} {n}` | `give ally Bull Strong 2`, `the bearer has Pierce 1`, `i have Strong 3`, `give me Ruthless 1`                                                                            |
| Cleanse                        | `Cleanse {target}`                                                                | `Cleanse an ally`, `Cleanse all allies`, `Cleanse the bearer`                                                                                                            |
| Remove condition(s)            | `remove {n} condition(s) from {target}` / `remove {Condition} from {target}`      | `remove a condition from an ally`, `remove Burned from an enemy`, `remove 2 random conditions from an ally`                                                              |
| Light Up lighthouses           | `Light Up {n}`                                                                    | `Light Up 1`, `Light Up 3`                                                                                                                                               |
| Extinguish lighthouses         | `Extinguish {n}`                                                                  | `Extinguish 1`                                                                                                                                                           |
| Reclaim                        | `Reclaim {n} [filter]`                                                            | `Reclaim 2 equipments`, `Reclaim 1 Equipment card`, `Reclaim 1`                                                                                                          |
| Compress cost                  | `Compress {n} from {card}`                                                        | `Compress 1 from a Hwayeomsa in your hand`, `Compress 1 from the most expensive card in your hand`                                                                       |
| Charge shinsu                  | `Charge {n}`                                                                      | `Charge 1`                                                                                                                                                               |
| Slay                           | `Slay {target}`                                                                   | `Slay an enemy Regular or Ranker`, `Slay all enemies with Burned 3+`                                                                                                     |
| Create a card                  | `create {Name} in your hand`                                                      | `create Shinwonryu in your hand`, `create a Thorn Fragment of your choice in hand`, `create me by spending 1 Fire Charge`                                                |
| Draw                           | `draw {filter}`                                                                   | `draw an equipment of your choice`                                                                                                                                       |
| Summon                         | `summon {Name/descriptor} from your {deck or hand}`                               | `summon a random 2 cost Shinheuh`, `summon Akryung from your deck or hand`                                                                                               |
| Steal                          | `steal {descriptor}`                                                              | `steal the enemy's cheapest Shinheuh`                                                                                                                                    |
| Disarm                         | `Disarm {target} and send the equipment to {your discard pile}`                   | `Disarm an enemy and send the equipment to your discard pile`                                                                                                            |
| Switch position                | `force {target} to switch positions`                                              | `force an enemy to switch positions`                                                                                                                                     |
| Silence                        | `Silence {target}`                                                                | `Silence an enemy`, `Silence me`                                                                                                                                         |
| Peek hand                      | `see a random card in the opponent's hand`                                        | —                                                                                                                                                                        |
| Copy ability                   | `use an enemy ability`                                                            | `spend 2: use an enemy ability`                                                                                                                                          |

### Targets

- Singular enemy: `an enemy`. Multiple: `2 enemies`, `all enemies`. Line-scoped: `a frontline enemy`, `a backline enemy`. Filtered: `all Rooted enemies`, `2 Burned enemies`.
- Ally: `an ally`, `all allies`, `me`, `the bearer`. `another ally` targets an ally other than the source unit and maps to `exclude_self: true` in the structured target.
- Affiliations keep their natural casing as proper nouns: `team sweet and sour`, `karaka's servants`, `yeon family`.

### Prefixes and scope

- **Spend**: `spend {n}: {effect}` — `spend 1: deal 6 to an enemy`.
- **Position scope**: `{position}: {effect}` — `fisherman: deal 1 to an enemy`, `light bearer: Light Up 1`.
- **Quick / Free**: as an ability prefix `quick: {effect}`, or as a standalone marker `i am Quick` / `Free: Spend 1: deal 1 to an enemy`.
- **Triggered passives** lead with the trigger label and a colon. The collapsed labels are `Deploy`, `Death`, `Evolve`, and `Ignite`; every other trigger keeps its clause: `when i'm equipped with X`, `whenever you draw an equipment`, `when you summon a Shinheuh`.
- **Conditionals**: `if {condition}, {effect}`, or with an `otherwise` branch: `if you have an ally Wave Controller deal 2 to an enemy, otherwise deal 1`. Always-on gates use `while`: `while i am alone on the ally frontline, i have Resilient 1 and Strong 3`.

### Identity and metadata markers

- `i am Unreachable` (deck constraint), `i am Quick` (Quick keyword), `i am Blood Mad` (identity keyword) — the `i am …` form is reserved for these markers.
