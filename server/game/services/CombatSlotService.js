import EVT from "../EventCatalog.js";

/**
 * Authoritative service for ALL combat slot management.
 *
 * Each player has 5 position combat slots plus a Shinheuh slot.
 * No other code may mutate these slots directly — all slot read/write
 * goes through this service.
 *
 * RULES.md §Resources: Combat Slots
 */
export default class CombatSlotService {
  // ── Position combat slots ────────────────────────────────────────────

  static isAvailable(playerState, positionCode) {
    const slot = playerState?.combatSlots?.[positionCode];
    return slot ? slot.available : true;
  }

  static consume(playerState, positionCode, eventBus) {
    const slot = playerState?.combatSlots?.[positionCode];
    if (!slot || !slot.available) return false;
    slot.available = false;
    eventBus?.emit(EVT.COMBAT_SLOT_CHANGED, { owner: playerState.username, positionCode, reason: "spent" });
    return true;
  }

  static resetAll(playerState, eventBus) {
    if (!playerState?.combatSlots) return;
    const changed = Object.values(playerState.combatSlots).some((slot) => !slot.available);
    for (const code of Object.keys(playerState.combatSlots)) {
      playerState.combatSlots[code].available = true;
    }
    if (changed) eventBus?.emit(EVT.COMBAT_SLOT_CHANGED, { owner: playerState.username, reason: "reset" });
  }

  // ── Shinheuh combat slot (Anima attribute) ───────────────────────────

  static isShinheuhSlotAvailable(playerState) {
    return playerState?.shinheuhSlot?.available === true;
  }

  static consumeShinheuhSlot(playerState, eventBus) {
    if (!playerState?.shinheuhSlot?.available) return false;
    playerState.shinheuhSlot.available = false;
    playerState.shinheuhSlot.used = true;
    eventBus?.emit(EVT.COMBAT_SLOT_CHANGED, { owner: playerState.username, positionCode: "shinheuh", reason: "spent" });
    return true;
  }

  static grantShinheuhSlot(playerState, eventBus, owner) {
    if (!playerState) return;
    if (!playerState.shinheuhSlot) {
      playerState.shinheuhSlot = { available: false, used: false };
    }
    const slot = playerState.shinheuhSlot;
    if (!slot.available && !slot.used) {
      slot.available = true;
      if (eventBus) eventBus.emit(EVT.SHINHEUH_SLOT_GRANTED, { owner });
    }
  }

  static revokeShinheuhSlot(playerState, eventBus) {
    if (playerState?.shinheuhSlot) {
      const changed = playerState.shinheuhSlot.available;
      playerState.shinheuhSlot.available = false;
      if (changed) eventBus?.emit(EVT.COMBAT_SLOT_CHANGED, { owner: playerState.username, positionCode: "shinheuh", reason: "revoked" });
    }
  }

  static resetShinheuhSlot(playerState, eventBus) {
    if (playerState?.shinheuhSlot) {
      playerState.shinheuhSlot.available = false;
      const changed = playerState.shinheuhSlot.used;
      playerState.shinheuhSlot.used = false;
      if (changed) eventBus?.emit(EVT.COMBAT_SLOT_CHANGED, { owner: playerState.username, positionCode: "shinheuh", reason: "reset" });
    }
  }
}
