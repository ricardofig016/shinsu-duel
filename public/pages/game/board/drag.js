import { toggleCardFlip } from "/utils/card-flip.js";
import { clearDragged, setDragged } from "./dragRecord.js";
import { hidePlacementSlots, revealPlacementSlots } from "./placementSlots.js";

// How far the pointer may travel before a press counts as a drag rather than a
// click; a click on a hand card turns it over.
export const DRAG_THRESHOLD_PX = 4;

/**
 * Shared ghost-drag for hand cards. Each card type reveals its own drop
 * targets and records its hand index; the targets themselves own the mouseup
 * handlers that emit actions (guarded by that record).
 */
export const beginCardDrag = (event, cardDiv, handCard, cardType) => {
  if (event.button !== 0) return; // left click
  // create dragging card
  const cardDrag = cardDiv.cloneNode(true);
  const innerCard = cardDrag.querySelector(".card-vertical-component");
  if (innerCard) cardDrag.removeChild(innerCard);
  cardDrag.classList.add("card-dragging");
  document.body.appendChild(cardDrag);
  // position dragging card
  cardDrag.style.left = `${event.clientX - cardDrag.offsetWidth / 2}px`;
  cardDrag.style.top = `${event.clientY - cardDrag.offsetHeight / 2}px`;
  document.body.classList.add("dragging");

  // reveal the drop targets this card type accepts
  let cleanupDropTargets = () => {};
  let onWindowResize = null;
  if (cardType === "unit") {
    revealPlacementSlots(handCard.card);
    setDragged("unit", handCard.index);
    cleanupDropTargets = hidePlacementSlots;
  } else if (cardType === "skill") {
    setDragged("skill", handCard.index);
    const opponentContainer = document.querySelector("#opponent-container");
    opponentContainer.classList.add("skill-drop-active");
    // veil over the whole opponent side, sized to its page rect so it floats
    // above the side's content without touching any tooltip containing blocks
    const overlay = document.querySelector("#skill-drop-overlay");
    const positionOverlay = () => {
      const rect = opponentContainer.getBoundingClientRect();
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    };
    positionOverlay();
    overlay.classList.remove("hidden");
    onWindowResize = positionOverlay;
    cleanupDropTargets = () => {
      opponentContainer.classList.remove("skill-drop-active");
      overlay.classList.add("hidden");
    };
  } else {
    setDragged("equipment", handCard.index);
    const dropTargets = document.querySelectorAll("#you-container .unit-card-horizontal-component");
    dropTargets.forEach((target) => target.classList.add("equip-drop-active"));
    cleanupDropTargets = () =>
      dropTargets.forEach((target) => target.classList.remove("equip-drop-active"));
  }

  // A press that never moves is a click, not a drag: the card it lands on turns
  // over, and until the pointer moves the card is left where it is. Hiding the
  // card it was pressed on is what the drag does once it starts — doing it on
  // mousedown instead made a `visibility: hidden` card stop matching `:hover`,
  // and the browser does not re-hit-test until the pointer moves again, so a
  // card clicked in the hand came to rest at its un-hovered size under a
  // motionless cursor.
  const startX = event.clientX;
  const startY = event.clientY;
  const pressedCardLink = event.target?.closest?.(".card-text-link-clickable") != null;
  let moved = false;
  const onMouseMove = (moveEvent) => {
    if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > DRAG_THRESHOLD_PX) {
      moved = true;
      cardDiv.classList.add("invisible");
    }
    cardDrag.style.left = `${moveEvent.clientX - cardDrag.offsetWidth / 2}px`;
    cardDrag.style.top = `${moveEvent.clientY - cardDrag.offsetHeight / 2}px`;
  };
  const onMouseUp = () => {
    // remove dragging card
    document.body.removeChild(cardDrag);
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    if (onWindowResize) window.removeEventListener("resize", onWindowResize);
    document.body.classList.remove("dragging");
    cardDiv.classList.remove("invisible");
    cleanupDropTargets();
    clearDragged();
    if (!moved && !pressedCardLink) toggleCardFlip(cardDiv);
  };
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
  if (onWindowResize) window.addEventListener("resize", onWindowResize);
};
