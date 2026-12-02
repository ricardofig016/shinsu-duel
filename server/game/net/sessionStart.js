import { validateDeckCards } from "../../decks/deckValidation.js";
import { buildDeckFanSlugs } from "../../decks/deckFan.js";
import { buildSlugIndex } from "../../utils/card-catalog.js";
import { isDevRoomCode } from "../devRooms.js";

/**
 * Re-validate every pending pick of a session against the live deck library,
 * resolve the stored slugs to the engine's cardIds, and build the versus
 * reveal. A human seat whose deck was deleted, became unbuildable, or (in a
 * normal room) became illegal since its pick has the pick cleared. The bot
 * seat has no stored pick: its deck method resolves a fresh deck at start
 * time from the human seat's re-read deck.
 *
 * @param {object} args
 * @param {object} args.session the session about to start
 * @param {object} args.catalog the compiled card catalog
 * @param {object} args.deckLibrary the deck library exposing getOwnedDeck
 * @param {object|null} args.botSeat the room's bot seat, or null
 * @param {Function} args.warn `(message, meta)` sink for an unplayable bot deck
 * @returns {Promise<{ decks: object, enforceDeckRules: boolean, reveal: object[] }|null>}
 *   the start plan, or null when a seat has no valid deck
 */
export async function resolveSessionStart({ session, catalog, deckLibrary, botSeat, warn }) {
  const dev = isDevRoomCode(session.roomCode);
  const bySlug = buildSlugIndex(catalog);
  const decks = {};
  const reveal = [];
  let humanDeck = null;
  let enforceDeckRules = true;

  for (const username of session.usernames) {
    if (botSeat && username === botSeat.seatName) {
      const resolved = await resolveBotDeck({ session, botSeat, catalog, deckLibrary, dev, humanDeck, warn });
      if (!resolved) return null;
      const cardIds = resolved.cards.map((slug) => bySlug.get(slug)?.cardId);
      if (cardIds.some((cardId) => cardId === undefined)) return null;
      decks[username] = cardIds;
      reveal.push({ username, deckName: resolved.name, fan: buildDeckFanSlugs(resolved.cards, catalog) });
      if (resolved.illegal) enforceDeckRules = false;
      continue;
    }

    const pick = session.getDeckPick(username);
    if (!pick) return null;

    const deck = await deckLibrary.getOwnedDeck(pick.deckId, username);
    const validation = deck ? validateDeckCards(deck.cards, catalog) : null;
    if (!validation || !validation.buildable || (!validation.legal && !dev)) {
      session.clearDeckPick(username);
      return null;
    }
    // The re-read record is what the human seat plays; the bot's deck
    // methods that depend on it resolve against the same live deck.
    humanDeck = { name: deck.name, cards: deck.cards };

    const cardIds = deck.cards.map((slug) => bySlug.get(slug)?.cardId);
    if (cardIds.some((cardId) => cardId === undefined)) {
      session.clearDeckPick(username);
      return null;
    }
    decks[username] = cardIds;
    // The reveal describes the deck that is dealt, which is the re-read
    // record, not the snapshot the seat picked: a seat that edited the deck
    // in another tab between picking and the start plays the edited deck.
    reveal.push({ username, deckName: deck.name, fan: buildDeckFanSlugs(deck.cards, catalog) });
    if (!validation.legal) enforceDeckRules = false;
  }

  return { decks, enforceDeckRules, reveal };
}

/**
 * Resolve the bot seat's deck through its deck method at start time. A
 * method that fails, or a deck that is not buildable (or not legal outside
 * a dev room), aborts the start without a stored pick to clear — the room
 * stays in selection until the method produces a deck.
 *
 * @returns {Promise<{ name: string, cards: string[], illegal: boolean }|null>}
 */
async function resolveBotDeck({ session, botSeat, catalog, deckLibrary, dev, humanDeck, warn }) {
  try {
    const pick = await botSeat.deckMethod.resolve({
      catalog,
      deckLibrary,
      ownerUsername: botSeat.opponentName,
      humanDeck,
      rng: botSeat.rng,
    });
    const validation = validateDeckCards(pick.cards, catalog);
    if (!validation.buildable || (!validation.legal && !dev)) {
      warn(`SocketGateway: bot deck for room ${session.roomCode} is not playable`, {
        method: botSeat.deckMethodId,
        problems: validation.problems.join(" "),
      });
      return null;
    }
    return { name: pick.name, cards: pick.cards, illegal: !validation.legal };
  } catch (error) {
    warn(`SocketGateway: bot deck resolution for room ${session.roomCode} failed`, {
      method: botSeat.deckMethodId,
      error: error.message,
    });
    return null;
  }
}
