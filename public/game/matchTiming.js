export const MATCH_TIMING = Object.freeze({
  presets: { placeholder: 300, hit: 450, heal: 400, entry: 500, banner: 650, reveal: 300 },
  default: { preset: "placeholder" },
  steps: {
    "unit.damaged": { preset: "hit" },
    "unit.healed": { preset: "heal" },
    "unit.deployed": { self: { duration: 180 }, opponent: { preset: "entry" } },
    "unit.summoned": { preset: "entry" },
    "round.ending": { preset: "banner" },
    "turn.started": { preset: "banner" },
    "card.revealed": { preset: "reveal" },
    "unit.removed": { duration: 300 },
    "passive.triggered": { duration: 350 },
    "damage.prevented": { duration: 350 },
    "unit.saved": { duration: 400 },
  },
  presentations: {},
});

export function matchTiming(step, viewer, settings, config = MATCH_TIMING) {
  const owner = step.data.owner ?? step.data.username ?? step.data.target?.owner ?? step.data.unit?.owner;
  const side = owner === viewer ? 'self' : 'opponent';
  const profile = config.presentations[step.presentation] ?? config.steps[step.type] ?? config.default ?? {};
  const variant = { ...profile, ...profile[side] };
  return settings.enabled ? (variant.duration ?? config.presets[variant.preset] ?? 0) / settings.speed : 0;
}
