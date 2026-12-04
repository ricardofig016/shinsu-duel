const nameOf = (data) => data.unit?.card?.name ?? data.target?.card?.name ?? 'Unit';
const captions = {
  'unit.deployed': (d, viewer) => d.owner === viewer ? `You deployed ${nameOf(d)}` : `${d.owner} played ${nameOf(d)} from hand`,
  'unit.summoned': (d) => `${nameOf(d)} was summoned`,
  'unit.damaged': (d, _v, cause) => `${(cause?.kind === 'condition' ? cause.key : cause?.unit?.card?.name ?? cause?.card?.name ?? 'Damage')}: ${nameOf(d)} −${d.amount} HP`,
  'unit.healed': (d) => `${nameOf(d)} +${d.amount} HP`,
  'unit.removed': (d) => `${nameOf(d)} left the board`,
  'unit.saved': (d) => `${nameOf(d)} survived with Undying`,
  'damage.prevented': (d) => `${nameOf(d)} blocked the hit`,
  'passive.triggered': (d) => `${nameOf(d)}: passive triggered`,
  'round.ending': (d) => `Round ${d.round} ending`,
  'turn.started': (d, viewer) => d.username === viewer ? 'Your turn' : `${d.username}'s turn`,
};

export function matchCaption(step, viewer) {
  return captions[step.type]?.(step.data, viewer, step.cause) ?? step.type;
}
