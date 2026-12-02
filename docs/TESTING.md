# Testing & Fixtures — Shinsu Duel

This document is the **entry point** for writing tests and creating test fixtures. It explains how the test suite is laid out, how tests get their cards, and the edit pipelines to follow.

---

## Run the tests

- **Full suite:** `npm run test` (wraps Jest with the required Node flags). Never use bare `npx jest` — it breaks ESM.
- **Quiet by default:** `npm run test` prints only the final totals line plus failure details, and collects no coverage. Use the HTML report in `reports/test-report.html` for full results.
- **Full visibility:** `npm run test:loud` runs the same suite with the default reporter, per-test lines, and a coverage table.
- **Focused:** `npm run test -- <pattern>` (e.g. `npm run test -- ModifierRuntimeIntegration`).

## Test layout

Tests live in `server/game/tests/`, mirroring the source tree under `server/game/` plus concern-based folders:

| Folder         | Holds                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| `actions/`     | One test per action (`DeployUnitAction`, `PlaySkillAction`, …); `debug/` mirrors the dev console's `actions/debug/` |
| `attributes/`  | Attribute engine tests (`AnimaEngine`, `HwayeomsaEngine`, …)                                             |
| `handlers/`    | One test per handler class                                                                               |
| `services/`    | Service unit tests (`PassiveManager`, `ModifierService`, `RequirementValidator`, …)                      |
| `net/`         | Net layer tests: session, protocol, gateway, registry, and bridge units plus real-transport suites        |
| `core/`        | Engine components at `server/game/` root (`EventBus`, `GameState`, `ModifierStack`, `TargetResolver`, …) |
| `integration/` | Cross-component flows (evolution, triggers, modifiers, lifecycle, final actions)                         |
| `regression/`  | Regression suites keyed to a specific past bug                                                           |
| `replay/`      | `ReplayDriver` determinism                                                                               |
| `utils/`       | `SeededRng` and other shared utilities                                                                   |

### Server modules outside the engine

Tests for server modules that are not part of the engine live in a `tests/` subfolder of their area, mirroring the area's sources: `server/bots/tests/`, `server/decks/tests/`, `server/routes/tests/`, and `server/utils/tests/`. Route tests mount the router under test with injected storage, and the net harness injects its own accounts and deck library through `createGameServer`, so no suite reads or writes the runtime data files; the shipped-data audits (`StarterDeckAudit`) are the same class of exception as `CardDataAudit`.

The shared helper `tests/utils.js` lives at the tests root; subfolder tests import it as `../utils.js` and source modules as `../../…`. Use `git mv` for renames to preserve history.

### Shared helpers (`tests/utils.js`)

- `setupGameWithHands({ Alice: [...names], Bob: [...] })` — build a game with the named fixtures in each player's hand.
- `setupGameWithCardsInHand([...names])` — Alice holds the named cards; Bob gets a default deck.
- `createTestGame()` — empty two-player game with legal decks.
- `deployUnit(game, username, name, positionCode)` — deploy a unit from hand by name.
- `advanceToRound(game, round)`, `getCardIdByName(name)`, `createLegalDeck([...ids])`, `expectShinsuState(...)`.
- `confirmPendingDecision(game)` — confirm every pending committed decision (zero free slots) as its owner, until none remains; no-op when nothing is pending. Fails loudly on a decision that still requires free choices — those tests submit choices explicitly.

### Frontend tests

Tests for browser modules live in `public/tests/`, mirroring `public/` (e.g. `public/tests/utils/markdown.test.js` tests `public/utils/markdown.js`, `public/tests/game/` tests the DOM-free game modules in `public/game/`). They join the same suite as plain ESM and run in Node, so they must stay DOM-free; DOM behavior is verified in the browser.

### Net tests (`tests/net/`)

Two layers, both owned by the net test folder:

- **Unit suites** (`GameSession`, `protocol`, `socketGateway`, `SessionRegistry`, `eventBridge`, `eventFirehose`, `debugGateway`, `debugQueries`, `debugContract`, `inboundGuards`, `BotSeats`, `SeatPresence`, `DevConsoleGateway`) drive the net modules with fake sockets and never open a port. `debugContract` builds its messages with the client's own builders (`public/game/actions.js`), the way `protocolParity` compares the two protocol vocabularies.
- **Real-transport suites** (`protocolContract`, `reconnect`, `deckSelection`, `DevRoomLogging`, `debugConsole`, `glossaryContract`) drive `harness.js`, which boots the express app plus Socket.IO on an ephemeral port through `server/createGameServer.js`, keeps room records in an injected in-memory store, authenticates both players through the real `/auth/login` endpoint, and connects them with `socket.io-client` (a devDependency). Games, accounts, and decks all belong to the harness: the fixture catalog, in-memory accounts, and a temporary deck library, so net tests never read or write `server/data`. The harness snapshots that directory when it is created and checks it on `close()`, so a wiring mistake that lets a suite reach the runtime files fails the suite that caused it (`data-isolation.js`).

Each test creates its own harness and `afterEach` disconnects every client and closes the io server and HTTP server; the seats are always Alice and Bob, matching the fixture helpers.

---

## Card fixtures

Tests never read shipped card data. They resolve cards **only** against the test-owned catalog at `tests/fixtures/cards.js` (which imports the compiled artifact `tests/fixtures/cards.json`), injected via `GameState`'s `options.cards`. `CardDataAudit` and `DslCatalogContract` (shipped data + schema contracts) and `FixtureCardAudit` (fixture data) are the only tests that touch real files.

### Shipped-data audits

`CardDataAudit.test.js` audits `data/cards/` against `server/data/cards.json` on every run: fresh-compile parity, stable name-sorted ids, recursive DSL-catalog coverage, runtime handler ownership, and the artwork slug contract (every compiled `artworkPath` is absent or exactly `/assets/images/artworks/<normalizeName(name)>.png`). Its handler-coverage test is intentionally strict — it fails while a cataloged dispatchable `type` has no registered handler. `DslCatalogContract.test.js` keeps `schemas/dsl-catalog.json` in lockstep with both JSON Schemas and the compiler's accepted vocabulary:

```powershell
npm run test -- CardDataAudit
npm run test -- DslCatalogContract
```

`FixtureCardAudit.test.js` enforces the fixture contract only; production audits never gate fixtures.

### Authoring workflow

Fixtures are **authored as YAML** in `tests/fixtures/yaml/{units,skills,equipments}/`, using the **same source shape as `data/cards/`**:

- positions/attributes/affiliations in display form (`"spear bearer"`, `"red witch"`, `"team sweet and sour"`).
- traits as strings with optional value (`strong 10`, `taunt`).
- `requirements` as structured check objects with display `raw` (see the requirements grammar in `COMPILED_CARD_DSL.md`).
- `evolve:` / `ignition:` as structured trigger objects with display `raw`, exactly like real cards.

Run `npm run compile:fixtures` to normalize and schema-validate them through the real compiler (`scripts/compile-fixtures.js` reuses `compileCard`/`cleanCompiled` from `scripts/lib/compile-card.js` and `resolveEvolve*`/`resolveIgnite*` from `scripts/lib/transformation-links.js`) and regenerate `tests/fixtures/cards.json`. **Never hand-edit the compiled JSON** — the compiler is the single path from YAML source to artifact.

The same run writes the test-owned shared-catalog copy to `tests/fixtures/catalog-copy.json` (and its mention index to `catalog-mentions.json`), so suites never read `server/data/compiled/`. Shared catalog copy is authored against the shipped pool, so the fixture compile resolves it with the fixture pool first and the shipped pool as fallback; fixture card text likewise resolves fixture-first. `tests/utils.js` registers that artifact through `setCompiledCatalogCopy`, which is what every card view, condition projection, and catalog route in the suite then serves.

Id assignment:

- Generic fillers keep ids **1–40** (generated in code, never authored).
- Named fixtures are name-sorted and assigned **10000+** by the compiler, mirroring `card-compile.js`.

One deliberate deviation from `card-compile.js`:

- `card-validate.js` domain rules (rank→cost ranges, kind/position/line/rule constraints) do not apply — fixtures deliberately exercise edge shapes.

### Conventions (enforced by `FixtureCardAudit.test.js`)

- Named fixtures use compiler-assigned ids **10000+** (name-sorted) with a `Test` prefix (e.g. `Test Scout`); they mirror the mechanics a test exercises. Exact-name exceptions follow the shipped engines that resolve them: `Fire Core` (`HwayeomsaEngine`) and `Conduit` (`JeonsulsaEngine` looks it up by name via `findCardsByName`).
- Generic fillers use ids **1–40** and MUST keep the lowest ids: JS integer-like object keys sort numerically, so `createLegalDeck` slices them first and default decks contain only fillers. They are generated in `compile-fixtures.js` (`buildFillers`), not authored as YAML.
- Fillers exist so every test can build a **legal 30-card deck** (RULES.md) without leaking named fixtures into default decks. They are inert (`Test Filler N`, cost 1, hp 3, regular, fisherman, no abilities/passives).
- `Fire Core` keeps its exact name (`HwayeomsaEngine` hardcodes it); `series: "incinerate"` / `"thorn-fragment"` are kept so engines resolve them structurally.
- Structural codes (`series`, trait/position/affiliation/attribute codes) reuse the shipped catalog vocabulary (`server/data/*.json`).

`FixtureCardAudit.test.js` validates the compiled `cards.json` against `schemas/compiled-cards.schema.json`, checks id/name uniqueness, resolves codes against the shipped vocab, asserts ≥30 eligible cards, checks transformation cross-references, forbids `custom`/`handler` DSL, and checks the fixture shared-catalog copy against the shipped one (same catalogs, entries, and prose fields, so a display path can never find a field missing only in fixtures).

---

## Edit pipelines

### Write a new test

1. Pick the folder from the layout table (mirror the source file's home, or use `integration/`/`regression/` for cross-component/bug-specific coverage).
2. Import helpers from `../utils.js` and fixtures by name via `getCardIdByName(...)`.
3. Build the board with `setupGameWithHands` + `deployUnit` (or `createTestGame`), then drive actions via `game.processAction({ type, data })`.

### Create a fixture card

1. Add a YAML file in `tests/fixtures/yaml/<type plural>/` with a unique `Test`-prefixed name.
2. Run `npm run compile:fixtures` (fails with a precise schema error if the shape is wrong).
3. Reference it by name in tests via `getCardIdByName("Test …")`.

### Edit a fixture card

1. Edit its YAML (never `cards.json`).
2. Run `npm run compile:fixtures`.
3. Run the affected focused tests, then `npm run test`.

### Fix a bug

1. Fix the underlying cause first.
2. Add a regression test in `tests/regression/` (or the matching folder) that would have failed before the fix, covering the specific failure mode plus edge cases where practical.
3. Focused tests, then `npm run test`.

---

## Key files

| File                                                  | Role                                              |
| ----------------------------------------------------- | ------------------------------------------------- |
| `server/game/tests/utils.js`                          | Shared test helpers (deck/game construction); registers the fixture shared-catalog copy |
| `server/game/tests/net/harness.js`                    | Real-transport net harness (app + sockets, login) |
| `server/game/tests/fixtures/yaml/**`                  | Fixture source (YAML, same shape as `data/cards`) |
| `server/game/tests/fixtures/cards.json`               | Compiled fixture artifact (generated)             |
| `server/game/tests/fixtures/catalog-copy.json`        | Compiled fixture shared-catalog copy (generated)  |
| `server/game/tests/fixtures/cards.js`                 | Thin importer of `cards.json` + `byName`          |
| `server/game/tests/fixtures/FixtureCardAudit.test.js` | Fixture contract/audit gate                       |
| `scripts/compile-fixtures.js`                         | Fixture compiler (`npm run compile:fixtures`)     |
| `scripts/lib/compile-*.js`, `scripts/lib/transformation-links.js` | Shared compiler primitives (reused by fixtures)   |
| `schemas/compiled-cards.schema.json`                  | The compiled contract fixtures must satisfy       |
