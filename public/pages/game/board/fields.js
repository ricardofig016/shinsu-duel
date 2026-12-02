import { loadComponent } from "/utils/component-util.js";
import { buildUnitViewModel } from "/game/viewModels.js";
import { buildUseAbilityAction } from "/game/actions.js";
import { dropUnwanted, elementsOf, orderChildren } from "./mounted.js";

export const renderFields = async (state, emitAction) => {
  for (let player of ["you", "opponent"]) {
    const interactive = player === "you";
    for (let line in state[player].field) {
      const lineContainer = document.querySelector(`#${player}-container .${line}-container`);
      const registry = elementsOf(lineContainer);
      const trailing = [...lineContainer.children].filter(
        (child) => !child.classList.contains("unit-card-horizontal-component")
      );
      const wanted = new Set();
      const order = [];
      for (let unitView of state[player].field[line]) {
        const key = `unit-${unitView.id}`;
        wanted.add(key);
        // A unit's element is remounted only when what it shows changed; the
        // signature is the whole view, so hp, conditions, and chosen positions
        // all count.
        const unit = buildUnitViewModel(unitView);
        const signature = JSON.stringify({ unit, interactive });
        let mounted = registry.get(key);
        if (!mounted) {
          const element = document.createElement("div");
          element.classList.add("unit-card-horizontal-component");
          element.dataset.unitId = unitView.id;
          mounted = { element, signature: null };
          registry.set(key, mounted);
          lineContainer.appendChild(element);
        }
        if (mounted.signature !== signature) {
          await loadComponent(mounted.element, "unit-card-horizontal", {
            unit,
            interactive,
            onAbilityClick: interactive
              ? (unitId, abilityCode) => emitAction(buildUseAbilityAction(unitId, abilityCode))
              : null,
          });
          mounted.signature = signature;
        }
        order.push(mounted.element);
      }
      dropUnwanted(registry, wanted);
      // units lead the line container so the position drop zones stay at the end
      orderChildren(lineContainer, order, trailing);
    }
  }
};
