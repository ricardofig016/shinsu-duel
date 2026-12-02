import { loadComponent } from "/utils/component-util.js";
import { buildHandCardViewModel } from "/game/viewModels.js";
import { beginCardDrag } from "./drag.js";
import { dropUnwanted, elementsOf, orderChildren } from "./mounted.js";

/** Keep the hand cards aligned across the container width. */
export const alignHandCards = () => {
  document.querySelectorAll(".hand-container").forEach((handContainer) => {
    const handContainerWidth = window.innerWidth - handContainer.getBoundingClientRect().left;
    const cards = handContainer.querySelectorAll(".card-vertical-component");
    if (cards.length === 0) return;
    const cardWidth = cards[0].offsetWidth;
    // the fan's overlap is rebuilt from scratch: cards are reused now, so an
    // offset left over from a larger hand would keep the fan spread
    cards.forEach((card) => {
      card.style.marginLeft = "";
    });
    if (cards.length * cardWidth < handContainerWidth) handContainer.style.justifyContent = "center";
    else {
      const cardOffset = (handContainerWidth - cardWidth) / (cards.length - 1);
      cards.forEach((card, index) => {
        if (index !== 0) card.style.marginLeft = `${-cardWidth + cardOffset}px`;
      });
    }
  });
};

export const renderHands = async (state) => {
  for (let player of ["you", "opponent"]) {
    const handContainer = document.querySelector(`#${player}-container .hand-container`);
    const registry = elementsOf(handContainer);
    const wanted = new Set();
    const order = [];
    for (let i = 0; i < state[player].hand.length; i++) {
      const handCard = buildHandCardViewModel(state[player].hand[i], i);
      // a readable card is keyed by its instance, so it survives a draw or a
      // play that shifts the hand and two copies of one card stay two cards; a
      // hidden card is one of several identical backs and is keyed by its slot
      const key = `${player}:${handCard.isHidden ? `slot-${i}` : `card-${handCard.instanceId}`}`;
      wanted.add(key);
      let mounted = registry.get(key);
      if (!mounted) {
        const element = document.createElement("div");
        element.classList.add("card-vertical-component");
        if (handCard.isHidden) element.classList.add("no-focus");
        handContainer.appendChild(element);
        mounted = { element };
        registry.set(key, mounted);
        await loadComponent(element, "card-vertical", {
          card: handCard.card,
          isSmall: true,
        });

        // your own cards drag: units deploy onto position zones, skills play
        // onto either board, equipments equip onto one of your deployed units
        const cardType = handCard.card.type;
        const draggable = player === "you" && !handCard.isHidden && ["unit", "skill", "equipment"].includes(cardType);
        if (draggable) {
          element.addEventListener("mousedown", (event) => {
            // the hand index moves as cards are played, so it is read from the
            // element at drag time rather than captured here
            beginCardDrag(event, element, { card: handCard.card, index: Number(element.dataset.handId) }, cardType);
          });
        }
      }
      if (player === "you") mounted.element.dataset.handId = String(i);
      order.push(mounted.element);
    }
    dropUnwanted(registry, wanted);
    orderChildren(handContainer, order);
  }

  alignHandCards();
};
