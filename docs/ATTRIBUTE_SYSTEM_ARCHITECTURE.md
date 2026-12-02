# Attribute System Architecture — Shinsu Duel

This document describes the pluggable attribute engine system and the attribute implementations: Anima, Hwayeomsa, and Jeonsulsa.

---

## Overview

Attributes change core gameplay mechanics for specific units. Each attribute is an independent engine registered with the `AttributeRegistry`:

```js
const registry = new AttributeRegistry();
registry.register("anima", new AnimaEngine(eventBus));
registry.register("hwayeomsa", new HwayeomsaEngine(eventBus, cards));
registry.register("jeonsulsa", new JeonsulsaEngine(eventBus, cards));
```

`LifecycleEngine` calls the registry on deployment, transformation, and removal. Engines provide only the hooks they need:

- `setup(unit, gameState)` wires an attribute when a unit deploys or gains that attribute by transforming.
- `cleanup(unit, gameState)` unwires an attribute when a unit leaves play or loses that attribute by transforming.
- `onDeploy(unit, gameState)` runs only on deployment, after setup. Transformation leaves retained attributes wired.

---

## Anima Engine

**Core mechanic (RULES.md):**

> Round start: gain a single-use Shinheuh combat slot if you don't already have one.

### State

Per-player: `shinheuhSlot: { available: boolean, used: boolean }` — owned by `CombatSlotService`; the engine decides only when to grant or revoke.

### Lifecycle

1. **Round start.** Each deployed Anima unit subscribes `AnimaEngine._grantShinheuhSlot` to `round:started`. The engine asks whether its owner's field holds an Anima unit, counting an `anima` attribute granted through the `ModifierStack` as well as a printed one. Yes: `CombatSlotService.grantShinheuhSlot()` sets `available = true` and emits `shinheuh:slot:granted`, but only while both flags are false, so a spent slot is never re-granted. No: `CombatSlotService.revokeShinheuhSlot()` clears `available` and leaves `used` untouched, so a revoked unspent slot ends at `{ available: false, used: false }`, indistinguishable from no slot at all, while a spent slot stays `{ available: false, used: true }`.
2. **Shinheuh ability use.** `UseAbilityAction` refuses a non-Free Shinheuh ability unless `CombatSlotService.isShinheuhSlotAvailable()`, then calls `CombatSlotService.consumeShinheuhSlot()`, which sets `available = false, used = true`.
3. **Round end.** `GameState`'s `round:ended` handler calls `CombatSlotService.resetShinheuhSlot()` for every player, clearing both flags.
4. **Anima unit leaves play.** `LifecycleEngine` calls `AttributeRegistry.onUnitRemoved`, which unsubscribes that unit's round-start listener. The flags are untouched.

All Shinheuh slot mutations go through `CombatSlotService` — the engine never touches `playerState.shinheuhSlot` directly. What the flag combinations tell a client is documented in [GAMESTATE_ARCHITECTURE.md](./GAMESTATE_ARCHITECTURE.md#client-projection).

### API

```js
animaEngine.setup(unit, gameState);

// Called when the unit leaves play or loses Anima
animaEngine.cleanup(unit);

// Static wrappers over CombatSlotService, with no production caller:
// UseAbilityAction consumes the slot and GameState's round-end handler
// resets it.
AnimaEngine.consumeSlot(owner, gameState) → boolean;
AnimaEngine.resetSlot(owner, gameState);
```

---

## Hwayeomsa Engine

**Core mechanic (RULES.md):**

> Spend 1, Free: gain 1 Fire Charge, create Fire Core in hand.
> Fire Core: Quick — consume Fire Charges to create Incinerate I-IV.

### State

Per-player: `fireCharges: number` — mutated only through `GameState._modifyFireCharges(username, delta)`.

### Fire Charge Generation

```js
hwayeomsaEngine.generateFireCharge(username, gameState)
  → { success: boolean, charges: number, reason?: string }
```

Validates: Hwayeomsa unit on field, sufficient shinsu (1). Creates Fire Core card in hand if not already present.

Fire Core's compiled `create_card` effect (card target `{ type: skill, name: Incinerate }`) is resolved by `CreateCardHandler`, which delegates the `fire_charge` resource to this engine's `getAvailableLevels`/`consumeCharges` — selecting the highest affordable Incinerate.

### Incinerate Consumption

```js
hwayeomsaEngine.consumeCharges(username, level, gameState)
  → Card | null
```

Levels:
| Level | Name | Charges |
|---|---|---|
| 1 | Incinerate I | 1 |
| 2 | Incinerate II | 3 |
| 3 | Incinerate III | 5 |
| 4 | Incinerate IV | 7 |

### Available levels query

```js
hwayeomsaEngine.getAvailableLevels(username, gameState)
  → [{ level: 1, name: "Incinerate I", chargesNeeded: 1 }, ...]
```

---

## Jeonsulsa Engine

**Core mechanic (RULES.md):**

> when i'm deployed, heal 2 HP from or summon Conduit on the enemy backline

### State

The engine owns no counters. Its state is the Conduit token itself: a `kind: conduit` unit on the enemy backline, created with `entryHp: 2` of 8 max HP. Everything the Conduit does after entering play (Ghost, the self-kill conditional, Baang plays) lives in its card passives and runs through `PassiveManager`.

### Lifecycle

1. **Deploy:** scan the enemy field for a Conduit. Found → heal it 2 HP through the standard `heal` handler pipeline (capped at its fixed 8 max HP, heal amplifiers on the deploying Jeonsulsa apply, `HEAL_APPLIED` announced with the Jeonsulsa as the source). Not found → look up the Conduit card data and `LifecycleEngine.summonUnit(gameState, enemyOwner, card, "backline")`; a full enemy backline fizzles the summon and discards the card. The summon is re-entrant — it runs inside the deploying unit's attribute wiring, so the Conduit's full event chain completes before the deployer's own deploy event fires.
2. **After entry:** the Conduit's passives handle the rest — Ghost on round start, the self-kill and Baang passives on round start and `activation` events.

The heal runs outside any event chain (inside the deploying unit's placement), so the engine executes it under a standalone root context from `EventBus.createRootContext` — child events reach every subscriber while the state lands in the enclosing player action's log entry.

### API

```js
// Called by LifecycleEngine when a Jeonsulsa unit is deployed
jeonsulsaEngine.onDeploy(unit, gameState);
```

The engine subscribes to no events and needs no cleanup.

---

## Extending: Adding a New Attribute

1. Create `server/game/attributes/<name>Engine.js` with the applicable lifecycle hooks above.
2. Register it in the `GameState` constructor:

   ```js
   this._attributeRegistry.register(
     "jeonsulsa",
     new JeonsulsaEngine(this.eventBus, this.cards),
   );
   ```

3. No changes needed to `LifecycleEngine` or `GameState` — the registry pattern handles everything generically.

---

## Attribute List

| Attribute | Engine               |
| --------- | -------------------- |
| Anima     | `AnimaEngine.js`     |
| Hwayeomsa | `HwayeomsaEngine.js` |
| Jeonsulsa | `JeonsulsaEngine.js` |
