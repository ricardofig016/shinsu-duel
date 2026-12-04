const faults = new WeakSet();

export function markInputFault(error) {
  const fault = error instanceof Error ? error : new Error(String(error));
  faults.add(fault);
  return fault;
}

export const isInputFault = (error) => faults.has(error);
