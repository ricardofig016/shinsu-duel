# Tooltip System

How tooltip copy is owned, served, and rendered. `RULES.md` remains the source
of truth for game text; this document covers only the pipeline that carries it
to the screen.

---

## Ownership

All tooltip copy is server-owned. The frontend never authors descriptive text;
it only arranges server-provided fields into styled entries. Copy reaches the
client through two channels:

- **Card views** (`Card.toSanitizedObject`, `server/game/Card.js`) — positions
  (name, description, verbose description, line), traits, conditions, and
  attributes (tooltip title, description, effect lines, icon path).
- **The glossary route** (`GET /glossary`, `server/routes/glossary.js`) —
  everything outside the card views: type and kind summaries, rank entries,
  header concept descriptions (passives, evolve, ignition, requirements), HUD
  strings (shinsu, HP, lighthouses, fire charges, deck), line labels, and the
  chosen suffix. Data lives in `server/data/glossary.json`.
- **The shared data catalogs** (`server/data/conditions.json`, `traits.json`,
  `attributes.json`, `positions.json`, `affiliations.json`) — the condition,
  trait, attribute, position, and affiliation vocabularies every part of the
  game resolves codes against: the engine and card views server-side, and the
  content routes `GET /conditions`, `/traits`, `/attributes`, `/positions`,
  `/affiliations` for client lookups such as inline-link hover copy. These
  files are engine data too (conditions and attributes drive mechanics), not
  only tooltip copy.

Every prose field in those catalogs is authored with the same inline-link
syntax as card text and compiled into display segments at build time. The
engine keeps reading the authoring files for mechanics; the card views and the
content routes serve the compiled copy from
`server/data/compiled/catalog-copy.json` (see
[COMPILED_CARD_DSL.md](./COMPILED_CARD_DSL.md#shared-catalog-copy)). The
`affiliations` catalog stays plain text and carries no links.

A numeric trait or condition states its number as a `value` slot in that copy
(`I take -[[value:trait]] damage from all sources`), never as a literal
placeholder. The slot has no build-time target: the card view states the value
a card face prints, the `GameState` projection states the effective value a
deployed unit has, and the tooltip fills the slot from whichever it was handed.
A tooltip with no instance behind it shows the fallback `x`.

When the glossary is unavailable, tooltips degrade to what the card views
still carry: glossary-only tooltips (type letter, rank, header concepts, HUD)
are skipped, and no copy is substituted from the frontend.

---

## Styled entries

The shared tooltip component (`public/components/tooltip/`) renders a list of
entries. An entry is a plain string, or `{ text, style }` with one of:

| Style    | Used for                                              |
| -------- | ----------------------------------------------------- |
| `italic` | Descriptions and concept lines (context, muted); equipment-granted ability lines on a deployed unit |
| `strong` | Emphasis (the card's own rank in the rank tooltip)    |
| `label`  | The battlefield line label (uppercase, small)         |

Entries read in that order too: what the tooltip is about in the game comes
first — the card's own printed text, an entry's effect lines, a rank's cost
range, a deployed unit's own abilities — and the italic flavor that explains it
follows. A concept line or a lore description never opens a tooltip.

Two further entry shapes serve card-prose tooltips:

- `{ segments }` — compiled display segments (see
  [COMPILED_CARD_DSL.md](./COMPILED_CARD_DSL.md)); the linked-text renderer
  (`public/utils/card-text-dom.js`) turns them into DOM so inline links keep
  working inside tooltips.
- `{ node }` — a pre-built DOM element. Callers build elements; nothing renders markup strings. This is how a card link's hover shows a card face.

Rendering stays injection-safe either way: styled entries only add a class,
string entries render as text content, and segment/node entries render
through the element-building renderer. Entry assembly helpers live in
`public/utils/tooltip-entries.js` (pure, unit-tested in
`public/tests/utils/tooltip-entries.test.js`); the glossary is fetched once
per page load by `public/utils/glossary.js`.

A tooltip mounts on the body through the shared layer in
`public/utils/component-util.js` rather than inside the component that owns the
hover target. Two reasons: it has to paint above whatever hosts it (a tooltip
inside a card-detail-overlay slot would sit in that card's stacking context and
lose to any card with a higher z-index), and it is positioned against the
containing block it lands in, which the layer keeps at the page origin. The
tooltip component measures that block from the frame itself, so a host that
still positions or transforms its subtree places the tooltip correctly anyway.

`addTooltip` builds nothing up front: the tooltip component is mounted on the
target's first hover (`public/utils/tooltip-lazy.js`), because a card carries
about ten tooltips and building them all made a catalog page mount hundreds of
components nobody hovered, which also slowed every layout measurement after
them. A tooltip built during a hover is handed that hover's pointer
(`initialHover`) and shows for it. `addTooltip` returns a handle whose
`release()` detaches the tooltip for good; a caller replacing a tooltip on a
target that stays on the page (the deck count) releases the old one first.
Dropping a tooltip also removes the listeners it attached to its target.

The layer also owns the tooltip's lifetime, because a host that removes its own
subtree cannot take a body-mounted tooltip with it. A tooltip is dropped once it
has loaded and its hover target has left the document, and those two conditions
are both load-bearing:

- a tooltip that is still loading is never removed, because its renderer is
  still running against the element and would finish on a detached one. A
  target that leaves while its tooltip is loading is therefore dropped when that
  load settles;
- a target that has never been in the document has not left it, because callers
  build an element and then append it. A dropped tooltip is rebuilt on the
  target's next hover, so a target a host detaches and re-attaches keeps it.

The layer observes the document, because the target's own events cannot report
its removal: a host that deletes a subtree never fires the `mouseout` that hides
the frame, so the frame would stay painted over the page until something else
mounted a tooltip. Pruning on the body's changes drops it in the same task its
target left, before the next paint, so no host has to release its tooltips.

Holding Shift pins tooltips in place, so the pointer can move onto one and
hover the links inside it. `public/utils/tooltip-pin.js` owns the pin state:

- pressing Shift pins every tooltip that is showing; a pinned tooltip stops
  following the pointer and stays open when the pointer leaves its target;
- a tooltip opened from inside a pinned tooltip is placed at the pointer, then pinned, so nested link
  hovers stay readable; every other tooltip keeps its normal behavior;
- releasing Shift, or the window losing focus, unpins everything and hides each
  tooltip unless the pointer is over its target, the tooltip itself, or a
  tooltip opened from inside it; leaving the innermost tooltip then closes the
  chain;
- every framed tooltip carries a muted footer naming the shortcut.

A frame shows only through `showTooltipFrame`, which stacks it above every
tooltip shown before it: tooltips share one layer on the body, and a card-link
preview's own tooltips mount before the preview, so mount order would paint
them underneath it. A frame hides only through `hideTooltipFrame`, which fires
`tooltip-hidden` on it. Inline-link tooltips are built per hover and drop themselves on that event
rather than on the link's `mouseleave`, so a pinned one outlives the hover. A
hover abandoned while loading cannot clear a newer hover on the same link.

The tooltip's stylesheet only ever targets the tooltip's own classes. Its
frame can host a whole component as an entry node, so an element selector such
as `.tooltip-frame h1` reaches into that component's markup; that is how a
preview card's cost circle once took the tooltip title's size.

A card-link preview is a real card, so it is built in an off-screen host
(`.card-text-preview-host`): a card fits its own text as it renders, and a
detached card measures zero everywhere, keeps its text at full size, and shows
the last lines clipped. The tooltip that receives the preview takes the element
out of that host.

---

## Inline text links

Compiled display segments may carry links (`[[type:ref]]`, see
[CARD_AUTHORING.md](./CARD_AUTHORING.md)); the linked-text renderer
(`public/utils/card-text-dom.js`) turns them into highlighted spans at the
text choke points (card-vertical text area and header tooltips, unit-card
horizontal ability tooltips, tooltip entries). Each link span carries a lazy
hover tooltip built from server-owned data:

| Link type                                | Hover shows                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| `card`                                   | A card preview: the card face rendered through card-vertical, shown bare (the card is the whole tooltip, no frame chrome or title) |
| `condition`, `trait`, `attribute`, `position` | The catalog entry's title or name, then its effect lines, then its own prose in italic (`GET /conditions`, `/traits`, `/attributes`, `/positions`) |
| `keyword`, `rule`, `trigger`             | The glossary `keywords`/`terms`/`triggers` copy (`GET /glossary`)             |
| `series`, `affiliation`                  | A "Cards in this series/affiliation" label, then every card in that group on one comma-separated line, each a card link; computed from the card catalog (`GET /cards/data`) |
| `rank`                                   | The rank's cost range, then its prose (`GET /glossary`)                     |

The `value` slot is the exception: it is a link in the copy, but not a
reference, so it renders as plain text with no highlight and no hover — see
[Value slots](./COMPILED_CARD_DSL.md#value-slots).

Card links are also clickable: clicking moves the card detail overlay's focus
when it is open, and opens the overlay for that card everywhere else. The
data catalogs fetch once per page load inside the renderer; a failed fetch
degrades to no hover tooltip, never to missing text.

---

## Rank ranges: single source

Rank cost ranges live in `server/game/ranks.js` and are consumed by both the
build-time card validator (`scripts/card-validate.js`) and the glossary route,
which composes the served rank list from it. The displayed ranges cannot drift
from the enforced ones.

---

## Tooltip copy map

| Tooltip                            | Title                       | Text                                                        |
| ---------------------------------- | --------------------------- | ----------------------------------------------------------- |
| Board combat slot, card positions  | Position name               | Line label, description, italic verbose description; the chosen variant appends the glossary chosen suffix |
| Shinheuh combat slot (board)       | The `kinds` glossary entry's name (`Shinheuh`) | That entry's description, with no line label and no italic verbose tail |
| Special-kind position chip (a Landmark or Shinheuh on the board or a card face) | The placement slot's name | Line label, then the kind's own glossary description as compiled display segments — no italic verbose tail, because a kind authors no verbose copy |
| Deployed unit artwork (`unit-card-horizontal`) | Unit name | The unit's own abilities as segment entries, then its equipment-granted abilities in italic — both keep their inline links |
| Equipment header icon (both card faces) | Equipment (the glossary type name) | Attached equipment on one comma-separated line, with card links for catalog matches |
| Deployed unit hp (both card faces) | "<current>/<max> HP", or "<current> HP" when the card states no maximum | The glossary's current-hp copy |
| Card hp below its maximum on entry | "<entry>/<max> HP" | The glossary's entry-hp copy |
| Type letter (card-vertical)        | Kind name (standard shows "Unit") or type name | Kind or type summary from the glossary  |
| Rank trapezoid                     | "Rank" (glossary rank title) | Every rank with its cost range and description, the card's own rank strong, then the italic concept |
| Attribute header icon              | Server-composed (guide attributes get "Guide - <name>") | The attribute's effect lines (the RULES.md core-mechanic block), then its italic prose description |
| Evolve / Ignition / Passives / Requirements header icons | Glossary concept name | The card's printed texts, then the italic concept description |
| Trait / condition icon (both card faces) | Catalog name, plus the entry's value for a numeric entry ("Resilient 3", or "Resilient X" where no instance supplies one) | The entry's compiled prose, with its value slots filled from the instance |
| HUD (shinsu, recharged, HP, lighthouses, fire charges, deck, round) | Glossary name | Glossary texts, then the entry's optional `description` in italic; the deck copy's `[[value:count]]` slot fills with the viewer's remaining count, the round copy's `[[value:round]]` and `[[value:shinsuCap]]` with the current round and its normal shinsu cap |

A special-kind chip and a position chip share the position builder in
`public/utils/tooltip-entries.js`, so the only difference is the copy behind
them: the registry attaches a kind slot's description in
`server/game/displayCatalogs.js`, and `public/utils/positions.js` states the
served slot shape.

Every prose field above arrives as compiled display segments, so a link
authored in shared catalog copy renders in the tooltip. The entries are
assembled by the builders in `public/utils/tooltip-entries.js`, which also
carry the values (`values`, keyed by slot) a numeric entry's copy fills from.
A surface with no instance to read a number from, such as a
`[[trait:Resilient]]` link hover, shows the slot's fallback `x` and titles the
entry with the placeholder `X`.

---

## Copy sources

Condition, trait, attribute, position, and glossary copy is authored in
`server/data/*.json` and compiled into `server/data/compiled/catalog-copy.json`
by `npm run compile:cards`; the card views and the content routes serve the
compiled form. The artifact, its layout, and the projection into card views are
documented once in
[COMPILED_CARD_DSL.md](./COMPILED_CARD_DSL.md#shared-catalog-copy). No test
compares this copy against `RULES.md`: the data files are the authoring source,
and a rule change updates them in the same change.

