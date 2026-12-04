# GameState Architecture — Shinsu Duel

This document describes the GameState architecture: zone model, service layer, lifecycle engine, and snapshot/projection design.

---

## Overview

`GameState.js` is the authoritative runtime engine. It orchestrates all services and owns the complete game state tree. No handler, action, or engine mutates player-state resource fields directly — all resource mutations go through the owning service. `GameState` itself writes only its own orchestration fields (round, turn, pass state, game-over, pending decisions).

| Service                | Responsibility                                            |
| ---------------------- | --------------------------------------------------------- |
| **ShinsuService**      | Shinsu pool math: reset, spend, gain, total               |
| **ZoneService**        | Card movement: draw, discard, add/remove from hand        |
| **CompressionService** | Card cost compression (per card instance)                 |
| **CombatSlotService**  | Position and Shinheuh combat slots                        |
| **LighthouseService**  | Lighthouse life total (cap 40, game-over at 0)            |
| **UnitService**        | Unit combat HP: damage, heal, setHp                       |
| **LifecycleEngine**    | Unit lifecycle: deploy, destroy, transform, equip, move   |
| **TriggerManager**     | Evolution/ignition: AST→event subscriptions               |
| **PassiveManager**     | Triggered and always-on passives: DSL→event subscriptions |
| **GlobalRuleRegistry** | Landmark rules: always-on battlefield rule entries        |
| **AttributeRegistry**  | Pluggable attribute engines (Anima, Hwayeomsa, Jeonsulsa) |

### Landmark lifecycle

`LifecycleEngine` registers landmark rules when a landmark enters play and revokes its source when it leaves. It reconciles continuous landmark grants after deployment, transformation, movement, ownership changes, and landmark removal. `GameState` also reconciles after round-end condition cleanup, because a continuous `grant_global_condition` must return if its source landmark and target still qualify.

A `choose_position` landmark stores its selected code on `unit.chosenPositionCode`. Snapshots and serialized state include that field. The pending decision itself records only serializable candidate data and an internal owning-unit binding used for cancellation. `GlobalRuleRegistry` activates `position: "chosen"` rules only after the code exists and excludes Irregulars from every landmark-rule query. When a landmark leaves play, `LifecycleEngine` cancels its still-pending position choice so the game is not blocked on a decision whose source is gone; resolving a stale choice is a no-op.

Each service owns one resource; nothing outside the service mutates it. See `SERVICE_LAYER_ARCHITECTURE.md` for the full contract.

`GameState` is the single public boundary for game-state operations. Four modules beside it hold parts of its implementation, and `GameState` exposes each operation as its own one-line method, so callers never reach into them:

- `PendingDecisions.js` owns the active decision, the decision stack, the `ResolutionState`, depth, re-entrancy guard, and continuations (see [Pending Decisions](#pending-decisions)). Its event bus, logger, unit lookup, and player list are injected.
- `PlayTracking.js` owns the play counters rules read: cards played this round, skills played this game, repeat plays, abilities used this round, and Barriers spent this round. `GameState` resets it on round start (`resetRound`) and turn end (`resetTurn`).
- `ClientProjection.js` is the stateless per-seat view behind `getClientState` (see [Client Projection](#client-projection)).
- `StateSerialization.js` builds `_createSnapshot()` and `toSerializedState()` (see [Snapshot Design](#snapshot-design)).

`opponentOf(username)` returns the other player; the game-over handlers and the opponent projection use it.

**Card catalog injection.** `GameState` resolves every card lookup (deck construction, `create_card`/`summon`/`transform` handlers, and the Hwayeomsa attribute engine) through an injectable catalog. The constructor accepts `options.cards`; when omitted it falls back to the compiled `server/data/cards.json`. Tests inject a stable fixture catalog (`server/game/tests/fixtures/cards.js`) so balance changes to shipped cards never affect implementation tests — only the catalog _contract_ (`schemas/compiled-cards.schema.json`) is shared.

---

## Zone Model

Each player state has typed zones:

```js
{
  deck:        Card[],     // ordered, top = last element
  hand:        Card[],     // visible to owner only
  discard:     Card[],     // face-up
  field: {
    frontline: Unit[],
    backline:  Unit[],
  },
  lighthouses:  { amount, max: 40 },
  shinsu:       { normalAvailable, normalSpent, recharged },
  combatSlots:  { fisherman: { available }, light-bearer: { available }, ... },
  shinheuhSlot: { available, used },
  fireCharges:    number,  // Hwayeomsa resource
}
```

---

## Rules Enforced

| Rule                             | Enforcement                                       |
| -------------------------------- | ------------------------------------------------- |
| Max 5 units per line             | `LifecycleEngine.deployUnit` requests a choice    |
| Same-name unit check             | `LifecycleEngine.deployUnit` rejects duplicate    |
| Landmark replacement             | `LifecycleEngine.deployUnit` destroys old         |
| Frontline blocks backline        | `TargetResolver.resolveTargets`                   |
| Taunt forces targeting           | `TargetResolver.applyTauntFilter`                 |
| Conditions end-of-round          | `GameState` round end handler                     |
| Disabled suppresses passives     | `PassiveManager` condition check                  |
| Undying intercepts lethal damage | `unit:death:intent` before `unit:killed`          |
| Card requirements                | `RequirementValidator` before cost deduction      |
| First card this round            | `PlayTracking`, read via `getCardsPlayedThisRound` |
| Skills played this game          | `PlayTracking`, read via `getSkillsPlayedThisGame` |
| Barrier once per round           | `DealDamageHandler` → `GameState.consumeBarrier`   |
| Barrier resets per round         | `GameState` round start → `PlayTracking.resetRound` |
| Shinsu max = round num           | `ShinsuService.reset`                             |
| Recharged shinsu max 2           | `ShinsuService.reset`                             |
| Equipment returns on death       | `LifecycleEngine.destroyUnit`                     |
| Empty deck → loss                | `ZoneService.draw` → `GameState` game-over        |
| 0 lighthouses → loss             | Lighthouse-depleted event → `GameState` game-over |
| Unreachable cards                | Deck construction rejects them;                   |

---

## Pending Decisions

Some effects and actions require a player choice mid-resolution (target selection, line-overflow destruction). `GameState.createPendingDecision()` publishes the choice and blocks further `processAction()` calls until `resolveDecision()` is called with a validated selection. A decision carries an optional `lockedIds` list — targets that are already committed (mandatory Taunt units, or a whole forced selection) and excluded from the player's own choices — surfaced to clients via `getClientState`, `toSerializedState`, and the `DECISION_PENDING` event. Target decisions are created even when the outcome is forced: a fully committed decision carries `minChoices: 0` and waits for a confirmation. Only random/Blinded selections resolve without a decision. `cancelPendingDecisions(predicate)` drops pending decisions whose source left play (a landmark destroyed while its position choice is open), discarding their resolve callbacks and continuations and restoring the next stacked decision, if any.

`PendingDecisions` holds this lifecycle; `GameState`'s decision methods delegate to it. `gameState.pendingDecision` is a read-only getter for the active decision. Tests observe the resolution state, depth, and re-entrancy guard through `toSerializedState()` (`resolutionState`, `resolutionDepth`, `isExecutingResolution`).

### Resolution Lifecycle State

The engine tracks an explicit `ResolutionState` (exported from `PendingDecisions.js`):

| State       | Meaning                                                       |
| ----------- | ------------------------------------------------------------- |
| `IDLE`      | No pending decisions; accepting actions and normal event flow |
| `RESOLVING` | One or more pending decisions exist; actions are blocked      |

`hasUnresolvedDecisions()` exposes the current state. The state transitions `IDLE → RESOLVING` on `createPendingDecision()` and `RESOLVING → IDLE` when the last decision is resolved and no stacked decisions remain.

A line-overflow deployment is deferred: the card remains in hand and no shinsu is spent while its owner chooses. Resolving a field-unit choice destroys it before the card enters play; resolving the pending-card choice pays for and discards that card without ever exceeding the five-unit limit.

### Nested Decisions & Stacking

Decisions are **stacked** LIFO. When a resolve callback creates a new pending decision (e.g. an overflow destroy triggers a target-selection effect), the new decision becomes the active one — the resolving decision is **not** pushed to the stack since it's being cleaned up by the resolution's `finally` block. Decisions created outside of a resolve callback (while one is already pending) are pushed to the stack normally.

Nesting is capped at `MAX_RESOLUTION_DEPTH` (16) to prevent infinite decision loops from buggy resolution callbacks.

### Re-entrancy Guard

`resolveDecision()` is NOT re-entrant: calling it from within a resolve callback or `onResolved` continuation throws. Nested decisions must use `createPendingDecision()` instead. The `finally` block always cleans up the decision stack and transitions to `IDLE` when empty, even if the resolve callback throws.

Callers that still have work to do after the choice resolves — e.g. ending the turn, or resolving the next effect in a card's effect list — register a continuation instead of running that work inline:

```js
gameState.completeActionAfterDecision(() => {
  // Runs immediately if there's no pending decision, or once the
  // current one resolves. Multiple continuations queue in order.
  gameState.endTurn();
});
```

The round lifecycle uses the same queue: turn end, round-end cleanup, the next round setup, each per-round draw, and turn start each resume only after the previous phase's decision resolves. Game over stops queued lifecycle work.

This guarantees an action never advances the turn (or a card never resolves its next effect) before the player's choice has actually changed state.

---

## LifecycleEngine API

```js
// Deploy a unit from hand
LifecycleEngine.deployUnit(gameState, username, handIndex, positionCode)
  → { unit, overflowDestroyed }

// Destroy a unit (emits unit:destroyed with its reason, cleans modifiers)
LifecycleEngine.destroyUnit(gameState, unit, reason = "destroyed")

// Kill a unit through the lethal pipeline: death intent (Undying) →
// unit:killed (the killer's Bloodthirsty restores HP here) → destroy.
LifecycleEngine.killUnit(gameState, unit, { sourceId, sourceOwner })

// Atomic transformation (evolution/ignition)
LifecycleEngine.transformUnit(gameState, unit, targetCardId)
LifecycleEngine.transformEquipment(gameState, unit, targetCardId, equipmentId)

// Attach equipment to unit. Normal units hold one equipment (replaced on re-equip);
// Living Ignition Weapons accumulate distinct equipment card definitions.
LifecycleEngine.attachEquipment(gameState, username, handIndex, targetUnit)

// Detach one equipment card (or all, if omitted). Ignited equipment
// reverts to its base form when it returns to hand.
LifecycleEngine.detachEquipment(gameState, unit, equipment?)
```

`unit.equipmentAttachments` is the canonical equipment representation. It contains every attached card instance.

---

## Unit Lookup

`GameState._findUnit(unitId)` resolves a unit by instance ID through an O(1) `_unitIndex` map, kept in sync by `LifecycleEngine` (`_indexUnit` on deploy, `_unindexUnit` on destroy). A linear scan over both fields serves as a fallback for unit-shaped test stubs that bypass the lifecycle engine.

---

## Client Projection

`getClientState(username)` builds the per-username view the net layer sends on every snapshot, through the stateless `projectClientState(gameState, username)` in `ClientProjection.js`. It carries `round`, `currentTurn`, `gameOver`, and two seat projections:

- `you`: `combatSlotCodes` and `combatSlots` with their per-code status, `shinheuhSlot`, `deckSize` and `discardSize`, `lighthouses`, `fireCharges`, `hand` as full card views, `field` units carrying their granted abilities, `shinsu`, `username`, `passButton`, and `pendingDecision` when the viewer owns it (`decisionId`, `type`, `candidates`, `minChoices`, `maxChoices`, `lockedIds`).
- `opponent`: `combatSlotCodes` and `combatSlots`, `shinheuhSlot`, `deckSize`, `lighthouses`, `field` units in the public projection with no granted abilities, `hand`, `shinsu`, `username`, and a `passButton` that is always disabled. Hand cards are empty objects unless the card is marked visible, and the opponent's pending decision is never included.

`shinheuhSlot` keeps one shape across all its states, so the flags themselves say which state a seat is in: `{ available: false, used: false }` means the seat has no slot, `{ available: true, used: false }` means it exists and is unspent, and `{ available: false, used: true }` means it exists and is spent. A consumer's existence predicate is therefore `available || used`. What grants, consumes, revokes, and resets the slot, and when, is owned by the Anima engine and the combat-slot service: see [ATTRIBUTE_SYSTEM_ARCHITECTURE.md](./ATTRIBUTE_SYSTEM_ARCHITECTURE.md#anima-engine) and [SERVICE_LAYER_ARCHITECTURE.md](./SERVICE_LAYER_ARCHITECTURE.md#combatslotservice).

Field units are projected with the runtime state a client renders: instance id, current HP, owner, placed and chosen position codes, conditions with their effective magnitudes from the `ModifierStack`, the traits the unit currently has with their effective values and the numeric flag their copy states a number under, equipment attachment names, and the engine-derived readouts below. Your units additionally carry granted abilities with their registry codes. Printed card data (name, cost, traits, attributes, abilities, positions) comes along inside each unit's card view; printed prose (requirements, effects, rules, evolve/ignition triggers, ability and passive text) carries the compiler's display segments and the `relatedCards` stamp (see [COMPILED_CARD_DSL.md](./COMPILED_CARD_DSL.md)), which the client resolves against the catalog it fetches from `GET /cards/data`; the `attributes` codes drive attribute mechanics client-side, such as the Hwayeomsa fire-charge panel.

Derived readouts the engine itself acts on are projected rather than left for the consumer to re-derive:

- `keywords` — the keyword code strings on the unit, from the shared `KeywordResolver` through `GameState.effectiveKeywords(unitId)`. The projection and the engine's own Free check are the same call, so the keywords a seat reads are the keywords the engine acts on; a `first: true` grant counts until the unit has used an ability this round.
- `runtimeAffiliations` and `runtimeAttributes` — the codes the `ModifierStack` granted the unit, limited to those its card does not already print (a printed code is already on the card view), each in the projected catalog entry shape trait views use.
- `deployLines` — where the card may deploy, from the shared deploy-line rule, beside the printed `positions` it is resolved from. The rule and the board slots built from it are documented in [Board Placement](./NET_PROTOCOL_ARCHITECTURE.md#board-placement).
- `requirements` entries are `{ text, check }` — `text` the compiled display segments the card face already renders, `check` the same requirement node with `text` removed, so a requirement's `type` and its parameters (`position`, `side`, `affiliation`, `attribute`, `name`) are readable as data instead of parsed from prose.

`effectiveCost` is resolved per seat. `Card.toSanitizedObject()` stamps a display value — printed cost minus in-hand compression, clamped at zero — and the projection overwrites it with `ModifierService.getEffectiveCost(card, seat, gameState)` for every card it builds for that seat: the seat's hand, and the nested card of its own field units. The engine charges through that same service, so the seat reads the number it will be charged; a card read outside its owner's projection (the opponent's field unit, or a hand card a peek revealed) keeps the display value only.

**Public derived state is projected; hidden state is not.** Everything the `ModifierStack` derives and the engine reads is public, so both seats' views carry it: conditions, traits, keywords, and runtime-granted affiliations and attributes. A seat's view withholds only what that seat could not know: the engine's private per-round card counter behind the `first_card_this_round` requirement check, any other seat's deck contents beyond a size, the opponent's granted abilities, and the opponent's cards with costs resolved for the opponent rather than for the viewer. The opponent's hand stays shape-only unless a card is marked visible, and its pending decision is never included, as above.

Engine-committed decision candidates sit inside the candidates list: `lockedIds` are the committed picks (mandatory Taunt targets, or a whole forced selection), the `minChoices`/`maxChoices` range counts only the free selections, and the engine prepends the locked ids itself when the decision resolves. Clients render locked candidates pre-selected and disabled and submit only the free selections; a `minChoices: 0` decision is a pure confirmation. The net layer wraps this view with the session revision counter; transport semantics are documented in `NET_PROTOCOL_ARCHITECTURE.md`.

---

## Snapshot Design

The engine exposes two capture functions to the Logger. Both delegate to `StateSerialization.js`; each component that owns state serializes its own part (`ModifierStack`, `AbilityRegistry`, `PendingDecisions` for the resolution and pending-decision fields, `PlayTracking` for the round tracking), and `serializeState` assembles them in a fixed key order:

1. **`_createSnapshot()`** — the flat, cheap diff view, called before/after every root event. It includes per unit:
   - Active conditions per unit (from ModifierStack)
   - Active traits per unit (from ModifierStack)
   - Runtime-granted ability codes per unit (from AbilityRegistry)
   - Equipment attachments
   - Combat slot status, Shinheuh slot status, fire charges
   - Hand/deck/discard sizes, lighthouses, shinsu

2. **`toSerializedState()`** — the complete deterministic serialization for replay. It additionally captures ordered zone contents (deck/hand/discard card ids and runtime fields), the full `ModifierStack` and `AbilityRegistry` dumps, pending-decision metadata, ID/RNG/clock counters, and map-backed round tracking. Identical game histories serialize to identical JSON: zones serialize in game order and map-backed state (`cardsPlayedThisRound`, `repeatPlays`) in engine insertion order — both are functions of the action stream, never of iteration luck. Canonicalizing the map order instead would desynchronize the serialization from the diff-based replay reconstruction, which rebuilds keys in event order.

`_createSnapshot()` is used for state diffs; `toSerializedState()` is used by the `InitialState`, `UserAction`, `UserDecision`, and `EventFailure` log entries and by `ReplayDriver`.
