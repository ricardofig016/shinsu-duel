export default class AttributeRegistry {
  constructor() {
    this._engines = new Map();
  }

  register(name, engine) {
    this._engines.set(name, engine);
  }

  get(name) {
    return this._engines.get(name) || null;
  }

  onUnitDeployed(unit, gameState) {
    const attributes = unit.card?.attributes || [];
    for (const attr of attributes) {
      this.get(attr)?.setup?.(unit, gameState);
    }
    for (const attr of attributes) {
      this.get(attr)?.onDeploy?.(unit, gameState);
    }
  }

  onUnitTransformed(unit, gameState, previousAttributes) {
    const attributes = unit.card?.attributes || [];
    for (const attr of previousAttributes) {
      if (!attributes.includes(attr)) this.get(attr)?.cleanup?.(unit, gameState);
    }
    for (const attr of attributes) {
      if (!previousAttributes.includes(attr)) this.get(attr)?.setup?.(unit, gameState);
    }
  }

  onUnitRemoved(unit, gameState) {
    for (const attr of unit.card?.attributes || []) {
      this.get(attr)?.cleanup?.(unit, gameState);
    }
  }
}
