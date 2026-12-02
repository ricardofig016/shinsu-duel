import { buildDecisionPromptViewModel, canSubmitDecision } from "/game/viewModels.js";
import { buildDecision } from "/game/actions.js";

/**
 * The prompt the player is answering and the free candidates picked so far.
 * The selection is UI state, not game state: it lives here, and a new decision
 * starts it over while a re-render of the same decision keeps it.
 */
let activeDecisionId = null;
let selectedDecisionChoices = [];
let activeDecisionPrompt = null;

/**
 * Reads the store rather than a snapshot: a candidate click re-renders the
 * prompt against whatever state is current by then.
 */
export const renderDecisionPrompt = (store) => {
  const promptEl = document.querySelector("#decision-prompt");
  const prompt = buildDecisionPromptViewModel(store.state.you?.pendingDecision ?? null);

  if (!prompt) {
    promptEl.classList.add("hidden");
    activeDecisionPrompt = null;
    activeDecisionId = null;
    selectedDecisionChoices = [];
    return;
  }

  // a new decision resets the selection; re-renders of the same decision keep it
  if (activeDecisionId !== prompt.decisionId) {
    activeDecisionId = prompt.decisionId;
    selectedDecisionChoices = [];
  }
  activeDecisionPrompt = prompt;
  promptEl.classList.remove("hidden");

  document.querySelector("#decision-prompt-title").textContent = prompt.title;
  // A fully committed decision (zero free slots) only asks for confirmation.
  document.querySelector("#decision-prompt-hint").textContent = prompt.maxChoices === 0
    ? "Confirm."
    : `Select ${prompt.minChoices === prompt.maxChoices ? prompt.minChoices : `${prompt.minChoices} to ${prompt.maxChoices}`}.`;

  const lockedIds = new Set(prompt.lockedIds);
  const candidatesEl = document.querySelector("#decision-prompt-candidates");
  candidatesEl.replaceChildren(
    ...prompt.candidates.map((candidate) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = candidate.hp != null ? `${candidate.name} (${candidate.hp})` : candidate.name;
      const isSelected = lockedIds.has(candidate.id) || selectedDecisionChoices.includes(candidate.id);
      if (isSelected) button.classList.add("selected");
      if (lockedIds.has(candidate.id)) button.disabled = true;
      button.addEventListener("click", () => {
        selectedDecisionChoices = selectedDecisionChoices.includes(candidate.id)
          ? selectedDecisionChoices.filter((id) => id !== candidate.id)
          : [...selectedDecisionChoices, candidate.id];
        renderDecisionPrompt(store);
      });
      return button;
    })
  );

  document.querySelector("#decision-prompt-confirm").disabled = !canSubmitDecision(prompt, selectedDecisionChoices);
};

/**
 * The decision prompt confirms through one stable listener; locked candidates
 * are engine-committed, so only the free selections are sent.
 */
export const bindDecisionConfirm = (emitDecision) => {
  document.querySelector("#decision-prompt-confirm").addEventListener("click", () => {
    const prompt = activeDecisionPrompt;
    if (!prompt || !canSubmitDecision(prompt, selectedDecisionChoices)) return;
    emitDecision(buildDecision(prompt.decisionId, selectedDecisionChoices));
  });
};
