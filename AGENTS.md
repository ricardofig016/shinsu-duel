# Agent Guidelines

All agents must strictly follow the instructions and guidelines in this file.
Answer concisely, the user doesn't want an essay for every request. Not everything needs to be explained in depth. A short answer the user actually reads is better than a wall of text that he doesn't.

## Mission

Treat every change as part of the long-term resurrection and evolution of this project. Preserve the project's rules, architectural integrity, and ability to support increasingly complex cards, interactions, and game mechanics.

## Docs-First Exploration

`docs/` is the complete, authoritative map of this codebase. Start every task from `docs/` and trust it fully: work from what the docs state without reading source to confirm them. Open source code only when the docs lack a fact you need.

- System behavior or architecture: read the matching doc in `docs/` (one exists for every major system), then open only the source files that doc names.
- Card or rule work: `docs/CARD_AUTHORING.md` first.
- Test or fixture work: `docs/TESTING.md` first (test layout, the `compile:fixtures` pipeline, and fixture conventions).
- UI styling work that: `docs/UI_THEME.md` first.
- Needed fact missing from the docs: read the narrowest source that answers it, nothing more, and tell the user about the doc gap.

## Engineering Principles

- Prefer correct, clean architecture over backward compatibility with obsolete or flawed implementations.
- Fix underlying design imperfections instead of adding patches, compatibility shims, duplicated paths, or special cases.
- Favor enterprise-quality design: clear ownership, strong invariants, separation of concerns, explicit contracts, maintainability, extensibility, observability, and deterministic behavior.
- Design for future mechanics that may involve nested effects, chained triggers, transformations, delayed resolution, replacement effects, simultaneous events, player decisions, dynamic targets, and interactions between any existing or future systems.
- Do not introduce isolated components. Integrate new behavior through the project's established services, registries, event system, lifecycle, state model, and data contracts.
- Keep authoritative state mutation behind the appropriate service or engine. Avoid direct mutation when an existing authoritative boundary exists.
- Avoid hidden coupling, duplicated sources of truth, ambiguous ownership, and APIs that accept multiple competing representations of the same concept.
- Prefer explicit, typed or schema-validated contracts and fail clearly when input cannot be modeled safely.

## Rules and Project Context

- Treat `RULES.md` as the authoritative source for game behavior unless the user explicitly overrides it.
- Respect compiler/runtime boundaries: card YAML is source data, compiled card data is a build artifact, and runtime code must use the compiled contract.
- Always use the canonical event-name constants from `server/game/EventCatalog.js` (`EVT`) when emitting or subscribing to events — never hardcode event-name strings.
- Preserve event ordering, lifecycle phases, ownership rules, targeting rules, and service boundaries.
- Never reference implementation history in code, tests, or docs: no "Phase X", "phase 1/2", "later phase", or similar wording tied to how the work was sequenced.
- Names and organization must reflect the current architecture, not the order work was completed.
- When a requirement or rule is ambiguous, never guess. Ask the user for clarification before implementation.
- The only edits you are allowed to do to `todo\TODO.md` is change `[ ]` to `[x]`, nothing else

## Planning and Implementation

Before implementing a non-trivial change:

1. Identify the purpose of the change and its role in the project's broader goals.
2. Gather context from `docs/` first; open only the source the docs point to.
3. Identify gaps, risks, invariants, edge cases, and interactions with future mechanics.
4. Define clear acceptance criteria for the work.

During implementation:

- Keep components cohesive and APIs narrow.
- Use existing abstractions where they are sound; improve them rather than bypassing them when they are not.
- Preserve deterministic and reproducible behavior where possible.
- Handle failure, cancellation, stale state, re-entrancy, and repeated calls explicitly.
- Keep changes focused. Do not alter unrelated behavior or documentation unnecessarily.
- Update documentation when a component's contract, ownership, integration, or usage changes.

## Documentation

- Keep public behavior and documentation aligned with the actual implementation.
- Keep architecture documentation concise and practical. Document what a component is, why it has its design, how it integrates with related components, and how to use it. Do not write implementation history, phase reports, or unnecessary commentary.
- Before changing documentation, review all relevant files in `docs/`; update only the sections affected by the current contract or architecture, and add a new document only when an important complex component is not adequately covered.
- Keep documentation concise and include only what is needed, no more.
- Avoid unecessary comments in code.
- Treat `docs/` as a single documentation center: every piece of information should be documented at most once across all doc files, in a single file.

## Testing and Bug Discipline

- Every component and meaningful branch must be thoroughly tested.
- Every time a new bug is found, first fix the underlying cause, then add a regression test that would have failed before the fix.
- Regression tests must cover the specific failure mode, including edge cases where practical.
- Test successful behavior, invalid input, boundary conditions, lifecycle cleanup, repeated operations, failure paths, event ordering, and interactions with related systems.
- Run the relevant focused tests during development and the full test suite before finishing.
- Run tests via `npm run test`. Do NOT use bare `npx jest`. The `test` script already wraps Jest with the required Node flags (`node --experimental-vm-modules node_modules/jest/bin/jest.js`).
- Tests must never depend on shipped card data. Resolve cards against the test-owned fixture catalog (`server/game/tests/fixtures/cards.js`) and inject it via `GameState`'s `options.cards` (or the `tests/utils.js` helpers). You are free to create new fixtures — author them as YAML and run `npm run compile:fixtures` (see `docs/TESTING.md`).

## Acceptance Criteria

A change is complete only when:

- Its purpose and architectural ownership are clear.
- It follows `RULES.md` and existing system contracts.
- Invariants and failure behavior are explicit and tested.
- New bugs discovered during the work have regression tests.
- Relevant documentation is accurate and concise.
- Focused and full validation pass, or remaining failures are clearly reported with their cause.
