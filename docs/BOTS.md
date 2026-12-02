# Bots — Shinsu Duel

This document describes the bot system: how a bot opponent is assembled from a playstyle and a deck method, how it occupies a seat, and the guarantees that keep it a fair seat occupant.

---

## Overview

A bot opponent is a seat occupant with no socket. It is assembled from two independent axes, so every playstyle combines with every deck method and adding one of either is a registry entry, not new architecture:

| Axis            | Lives in                    | Answers                                    |
| --------------- | --------------------------- | ------------------------------------------ |
| Playstyle       | `server/bots/playstyleRegistry.js` | how the seat behaves each turn |
| Deck method     | `server/bots/deckMethodRegistry.js` | where the seat's deck comes from |

The bot roster (`public/game/bots.js`) is the single source of every bot's id, display name and blurb, and every deck method's id and label. It lives under `public/` so the play page and the server import the same module. Both registries check their ids against it when created (`assertImplementsRoster` in `server/bots/rosterContract.js`), so a bot or deck method listed without an implementation, or implemented without a listing, fails at server start. A bot seat plays under `botSeatName(bot)` (`[BOT] <name>`, in `server/bots/botSeat.js`). `createRoom` refuses unknown ids; the client's pick travels in the room record as `{ opponent: "bot", bot: "<playstyle>", deckMethod: "<method>" }`.

The first playstyles and deck methods:

- **Whatever** — passes every turn, resolves a forced decision with the first valid candidates.
- **Drunk** — each turn a weighted random move category, then a random move within it; a random valid subset for decisions.
- **Mirror mine** — the bot plays the human seat's re-read deck at start, so a deck edited between pick and start is mirrored as edited.
- **Randomly generated** — a fresh legal deck drawn from the deck-legal slug pool, seeded and shuffled deterministically.
- **Random from my decks** — one of the human's own legal decks, chosen uniformly, falling back to a generated deck when none is legal.

## Playstyles

A playstyle is a pure function of the seat's own redacted view and a seeded rng:

- `decideTurn(view, rng, excluded)` → a player action (`{ type, data }`) without identity fields, which the gateway stamps,
- `resolveRetry(view, excluded, rng)` → the move to submit after a refusal, from the same view,
- `resolveDecision(decision, rng)` → `{ decisionId, choices }`.

The controller refuses a playstyle that does not expose all three; Whatever satisfies `resolveRetry` with the same pass it plays every turn. The view is exactly what `buildStateView` builds for the seat: `currentTurn`, the seat's own sanitized hand, shinsu, field, and its own pending decision. `server/bots/playstyles/decisions.js` projects a decision into the free-choice pool (candidates minus `lockedIds`) that both playstyles resolve within.

`server/bots/turnOptions.js` is the one projection of the engine's action preconditions: `projectTurnOptions(view)` mirrors what the action handlers' `validate()` methods admit — pass, a fire charge, one `use-ability-action` per printed and granted ability, an affordable skill in hand, an equipment against each owned unit, a position switch toward each projected switch destination, and a deploy per printed position (or one through its kind's placement slot for a non-standard card). It is a pure function of the view and never touches `GameState`; the contract suite `server/bots/tests/turnOptions.test.js` feeds every projected move back to the engine, which is what keeps the mirror honest. `moveKey(move)` is the single definition of move identity, so the controller's exclusion set and the tests agree on what "the same move" means.

Two rules shape the pool. A precondition the view cannot read is attempted rather than excluded, so a legal move is never hidden — a requirement entry carrying no `check` at all is read the same way. Switches come from each own unit's projected `switchDestinations` (see [NET_PROTOCOL_ARCHITECTURE](NET_PROTOCOL_ARCHITECTURE.md#board-placement)), so the pool never offers an illegal switch. A deploy into a full line substitutes rather than refusing (§Battlefield 6), so it stays in the pool and the engine answers it with the `line_overflow` decision the controller resolves.

Drunk keeps no candidate logic of its own. `decideTurn` projects that pool and drops the moves `excluded` names. It then picks a category by weight among the categories that still have a move, and a move uniformly within it. The weights are `CATEGORY_WEIGHTS` in `DrunkPlaystyle.js`: ability 5 (a fire charge counts as one), skill 4, equip 3, deploy 2, switch 1. Picking the category first keeps a hand full of deploy and switch variants from drowning out abilities and skills. Pass is never weighed: it is the answer only when no other move is left.

### Unverifiable preconditions

Three cases stay unverifiable from the view, and all are attempted rather than excluded, because a refused move costs a retry and never the turn:

- `first_card_this_round` reads the engine's private per-round play counter, which no seat view carries.
- Affordability is read from the card view, not asked of the engine: the pool uses the `effectiveCost` the seat projection resolved, and falls back to the printed cost when a card view carries none. A discount the view does not carry — a card view without a resolved cost, or one that reaches only the engine after the snapshot the bot is acting on — is invisible to the pool, so the engine charges the real number and refuses the move, which costs a retry.
- An equip under a landmark's `prevent_equip` rule: the engine applies the rule in `LifecycleEngine.attachEquipment` during execute, and the view ships a landmark's rules as display segments, so no check can be built from them.

## Deck methods

A deck method is a pure, stateless `resolve(context)`:

```
resolve({ catalog, deckLibrary, ownerUsername, humanDeck, rng })
  → { deckId, name, cards: slugs, illegal }
```

`humanDeck` is the human seat's deck record re-read at start time — the same live deck the human seat itself plays under, so a deck edited between pick and start is what a deck method that depends on it resolves. Methods run at start time inside the gateway's start resolution (`resolveSessionStart` in `server/game/net/sessionStart.js`), and the result is validated by `validateDeckCards` like any human pick. A bot seat stores no pick of its own — `game-deck-status` reports the seat as a bot, and the deck stops being secret at the same moment every deck does: the versus reveal. A method that throws, or a deck that cannot be made buildable (or legal outside a dev room), aborts the start and the room stays in selection; the next start trigger — a re-pick, a reconnect — resolves again.

The deck-legal slug pool that generated decks draw from is `buildLegalSlugPool` in `server/decks/deckValidation.js` — the same pool shape the engine's default-deck pool uses, excluding Unreachable and test cards.

## The bot seat

The gateway keeps one bot seat per bot room and reuses it across reconnects. A dev-room restart stops that seat and assembles a fresh one from the same arguments, so the replacement game starts with a live controller and the room seed's bot rng from its start. A bot deck the validation calls illegal (possible only in a dev room) turns off `enforceDeckRules` the same way an illegal human pick does.

`server/bots/botSeat.js` assembles one room's bot seat: the spec is validated there (`parseBotSpec`), making `createBotSeat` the single refusal point for a broken room record — the gateway catches its throw and refuses the connection. From the validated spec it builds the roster identity, the playstyle instance, the deck method instance, and the controller bound to the session registry and the gateway's validated paths. The bot seat's rng derives deterministically from the room's game seed (`deriveBotSeed`), so a seeded room replays identically end to end — bot decisions included — without touching the engine's own rng stream.

`server/bots/BotSeatController.js` is the seat's connection and driver:

- it implements `send(event, payload)` and is attached with `session.attach(seatName, controller)`, so the seat can also hold browser connections,
- it reacts only to the snapshots its seat is delivered: a pending decision owned by the seat is resolved first, otherwise an enabled turn is played,
- every move is submitted through `submitAction` / `submitDecision`, stamped and validated like any player input; rejections arrive back through its own `send`,
- one move is in flight at a time and a scheduled move reads the newest view seen, so a rejection is answered from the freshest snapshot,
- a rejection does not spend the turn: the controller keeps the moves attempted for the current snapshot — cleared on every snapshot — adds the refused move's key, and asks the playstyle through `resolveRetry(view, excluded, rng)` for another move excluding everything attempted,
- while a decision is pending only an answer to that decision is submitted, otherwise only a turn action,
- when the playstyle throws, offers a move already attempted, or offers the wrong kind of move, the controller submits its own safe fallback: the first answer to the pending decision not yet attempted (`firstOpenAnswer` in `server/bots/playstyles/decisions.js`), or a pass. A broken or exhausted playstyle therefore never stalls the game,
- the attempted set only grows within a snapshot and the fallbacks are finite, so the loop needs no retry counter; once the fallbacks are spent too, the seat goes quiet until the next snapshot,
- the driver goes quiet for good on game over or on `stop()`.

The reaction delay is `BOT_ACTION_DELAY_MS` in `BotSeatController.js`. It is designed as the humanized-delay point — production bots act after a short randomized pause so their moves read on the board, and the pause doubles as the re-entrancy guard that keeps a bot from reacting inside a broadcast stack frame. Its current value is **0 ms**, a deliberate setting while the project is in its playtesting stage, injected through the controller's `scheduler`/`delayMs` options.

## Fairness invariant

A bot sees only what a human seat sees. It reacts solely to the per-seat snapshots `GameSession` delivers to its connection — the same redacted `getClientState(username)` payload: its own hand readable, the opponent's hand face down, decks as sizes only, decisions only when it owns them, and no engine-private state such as the per-round card counter — and it never touches `GameState` internals. The net suite pins this over the real transport (`server/game/tests/net/botRoom.test.js`), including the deck-status redaction of the human's pick.

## Testing

Unit suites live in `server/bots/tests/` (registries, playstyles, the turn-option projection, deck methods, controller) and resolve decks against the fixture catalog. The real-transport suite `server/game/tests/net/botRoom.test.js` drives full bot rooms through the harness: seating, deck resolution per method, deck-rule enforcement, both playstyles progressing a game (Drunk putting units on its field), a dev-room restart that replaces a stopped bot with a fresh seat, and the information-parity guarantee above.
