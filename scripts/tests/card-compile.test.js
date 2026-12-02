import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checkArtworks } from "../lib/asset-checks.js";
import { compileAll, compileCards } from "../card-compile.js";

describe("card-compile transformation triggers", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "card-compile-triggers-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeEvolvingUnit(evolveYaml) {
    await fs.writeFile(path.join(tmpDir, "a.yml"), `type: unit
name: A Unit
cost: 1
hp: 3
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
deckConstraints: []
evolve:
${evolveYaml}
`, "utf-8");
    await fs.writeFile(path.join(tmpDir, "a_ii.yml"), `type: unit
name: A Unit II
cost: 1
hp: 3
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
deckConstraints: []
evolve: []
`, "utf-8");
  }

  test("compiles structured evolution triggers into typed ASTs with normalized fields", async () => {
    await writeEvolvingUnit(`  - type: equip
    cardName: Test Armor
    position: Fisherman
    raw: "Fisherman: equip with Test Armor"
`);

    const { cards } = await compileCards({ cardsDirectory: tmpDir });
    const unit = cards.find((card) => card.name === "A Unit");

    expect(unit.evolveInto.triggers).toEqual([
      { type: "equip", cardName: "Test Armor", position: "fisherman", text: ["Fisherman: equip with Test Armor"] },
    ]);
  });

  test("rejects a non-object evolution trigger entry", async () => {
    await writeEvolvingUnit(`  - "when i am deployed"
`);

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow('A Unit.evolve[0]: expected a structured trigger object with a "type" and "raw"');
  });

  test("compiles a side-filtered kill trigger", async () => {
    await writeEvolvingUnit(`  - type: kill
    target: { side: enemy }
    raw: "When I kill an enemy"
`);

    const { cards } = await compileCards({ cardsDirectory: tmpDir });
    expect(cards.find((card) => card.name === "A Unit").evolveInto.triggers).toEqual([
      { type: "kill", target: { side: "enemy" }, text: ["When I kill an enemy"] },
    ]);
  });

  test.each([
    ["  - type: kill\n    target: unit\n    raw: \"When I kill a unit\"\n", "A Unit.evolve[0].target: expected { side: ally | enemy | any }"],
    ["  - type: kill\n    target: { side: self }\n    raw: \"When I kill myself\"\n", "A Unit.evolve[0].target: expected { side: ally | enemy | any }"],
    ["  - type: deploy\n    target: { side: enemy }\n    raw: \"Deploy\"\n", 'A Unit.evolve[0].target: trigger type "deploy" does not accept a target'],
  ])("rejects an unsupported transformation trigger target", async (yaml, error) => {
    await writeEvolvingUnit(yaml);
    await expect(compileCards({ cardsDirectory: tmpDir })).rejects.toThrow(error);
  });

  test("rejects an evolution trigger type outside the catalog", async () => {
    await writeEvolvingUnit(`  - type: banana
    raw: "mystery trigger"
`);

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow('A Unit.evolve[0]: unknown trigger type "banana"');
  });
});

/**
 * `compileAll` writes the compiled shared-catalog copy next to the card
 * artifact, so a test that redirects its output must redirect those too.
 * Otherwise a test compile would overwrite the checked-in artifacts.
 */
const compileInto = (options) => {
  const dir = options.cardsDirectory;
  return compileAll({
    ...options,
    catalogCopyPath: path.join(dir, "catalog-copy.json"),
    catalogMentionsPath: path.join(dir, "catalog-mentions.json"),
  });
};

describe("card-compile compileAll (fixture)", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "card-compile-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test("compiles structured YAML into a zero-custom/zero-handler artifact", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Skill
cost: 1
deckConstraints: []
effects:
  - type: deal_damage
    amount: 2
    target: { side: enemy }
    raw: "deal 2 to an enemy"
`, "utf-8");

    await fs.writeFile(path.join(tmpDir, "unit.yml"), `type: unit
name: Test Unit
cost: 2
hp: 5
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
keywords:
  - Jeonsul Baang
deckConstraints:
  - type: unreachable
    raw: "i am Unreachable"
`, "utf-8");

    const outputPath = path.join(tmpDir, "cards.json");
    const cards = await compileInto({
      cardsDirectory: tmpDir,
      outputPath,
      runValidate: false,
    });

    expect(cards).toHaveLength(2);
    const serialized = JSON.stringify(cards);
    expect(serialized).not.toContain('"custom"');
    expect(serialized).not.toContain('"handler"');

    const written = JSON.parse(await fs.readFile(outputPath, "utf-8"));
    expect(Object.keys(written)).toHaveLength(2);
    const unit = Object.values(written).find((card) => card.name === "Test Unit");
    expect(unit.deckConstraints[0]).toEqual({ type: "unreachable", text: ["i am Unreachable"] });
    expect(unit.keywords).toEqual([{ code: "jeonsul-baang" }]);
  });

  test("fails fast on a prose effect instead of guessing meaning", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Skill
cost: 1
deckConstraints: []
effects:
  - "deal 2 to an enemy"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("expected a structured effect object");
  });

  test("rejects a trigger-less passive whose branch is not revoke-safe", async () => {
    await fs.writeFile(path.join(tmpDir, "unit.yml"), `type: unit
name: Test Unit
cost: 2
hp: 5
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives:
  - type: deal_damage
    amount: 1
    target: { side: enemy }
    raw: "always deal 1"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("Compiled card data failed");
  });

  test("accepts a trigger-less conditional passive with revoke-safe branches", async () => {
    await fs.writeFile(path.join(tmpDir, "unit.yml"), `type: unit
name: Test Unit
cost: 2
hp: 5
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives:
  - type: conditional
    if:
      type: alone_on_line
      line: frontline
    then:
      type: sequence
      steps:
        - type: grant_trait
          trait: strong
          amount: 1
          target: { side: self }
    raw: "while alone, strong 1"
`, "utf-8");

    const cards = await compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    });

    expect(cards).toHaveLength(1);
  });

  test("keeps the granted ability's own display segments in the compiled artifact", async () => {
    await fs.writeFile(path.join(tmpDir, "equipment.yml"), `type: equipment
name: Test Arms
cost: 1
requirements:
effects:
  - type: grant_ability
    target: { side: bearer }
    ability:
      type: grant_trait
      trait: pierce
      amount: 1
      target: { side: self }
      raw: "give me Pierce"
    raw: "ability: give me Pierce"
`, "utf-8");

    const cards = await compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    });

    const effect = cards[0].effects[0];
    expect(effect.text).toEqual(["ability: give me Pierce"]);
    expect(effect.ability.text).toEqual(["give me Pierce"]);
  });

  test("rejects a grant_ability whose inner ability carries no raw", async () => {
    await fs.writeFile(path.join(tmpDir, "equipment.yml"), `type: equipment
name: Test Legs
cost: 1
requirements:
effects:
  - type: grant_ability
    target: { side: bearer }
    ability:
      type: deal_damage
      amount: 3
      target: { side: enemy }
    raw: "ability: deal 3 to an enemy"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("Compiled card data failed");
  });

  test("rejects a remove_conditions with mode random/choose but no amount", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Cleanse
cost: 1
deckConstraints: []
effects:
  - type: remove_conditions
    mode: random
    target: { side: ally }
    raw: "remove a random condition from an ally"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("Compiled card data failed");
  });

  test("accepts a remove_conditions with a valid mode and amount", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Cleanse
cost: 1
deckConstraints: []
effects:
  - type: remove_conditions
    mode: random
    amount: 1
    target: { side: ally }
    raw: "remove a random condition from an ally"
`, "utf-8");

    const cards = await compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    });

    expect(cards).toHaveLength(1);
  });

  test("accepts a shared-target sequence with link steps", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Shared
cost: 1
deckConstraints: []
effects:
  - type: sequence
    targets: { side: enemy, count: 3 }
    steps:
      - type: deal_damage
        amount: 2
        target: { link: sequence }
      - type: give_condition
        condition: burned
        target: { link: sequence }
    raw: "deal 2 to 3 enemies and give them Burn"
`, "utf-8");

    const cards = await compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    });

    expect(cards).toHaveLength(1);
    const effect = cards[0].effects[0];
    expect(effect.targets).toEqual({ side: "enemy", count: 3 });
    expect(effect.steps[0].target).toEqual({ link: "sequence" });
    expect(effect.steps[1].target).toEqual({ link: "sequence" });
  });

  test("rejects a link target with a non-sequence link value", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Bad Link Value
cost: 1
deckConstraints: []
effects:
  - type: sequence
    targets: { side: enemy }
    steps:
      - type: deal_damage
        amount: 2
        target: { link: banana }
    raw: "deal 2 to a shared target"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("Compiled card data failed");
  });

  test("rejects `targets` on a non-sequence node", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Bad Targets
cost: 1
deckConstraints: []
effects:
  - type: deal_damage
    amount: 2
    targets: { side: enemy }
    raw: "deal 2 to a shared target"
`, "utf-8");

    await expect(compileInto({
      cardsDirectory: tmpDir,
      outputPath: path.join(tmpDir, "cards.json"),
      runValidate: false,
    })).rejects.toThrow("Compiled card data failed");
  });
});

describe("card-compile compileCards (in-memory)", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "card-compile-memory-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeTestCards() {
    await fs.writeFile(path.join(tmpDir, "b.yml"), `type: skill
name: B Skill
cost: 1
deckConstraints: []
effects:
  - type: deal_damage
    amount: 2
    target: { side: enemy }
    raw: "deal 2 to an enemy"
`, "utf-8");
    await fs.writeFile(path.join(tmpDir, "a.yml"), `type: unit
name: A Unit
cost: 2
hp: 5
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
deckConstraints: []
`, "utf-8");
  }

  test("returns the same keyed artifact that compileAll writes, without touching files", async () => {
    await writeTestCards();

    const { output, cards } = await compileCards({ cardsDirectory: tmpDir });
    expect(cards).toHaveLength(2);
    expect(Object.keys(output)).toHaveLength(2);

    const outputPath = path.join(tmpDir, "cards.json");
    await compileInto({ cardsDirectory: tmpDir, outputPath, runValidate: false });
    const written = JSON.parse(await fs.readFile(outputPath, "utf-8"));

    expect(output).toEqual(written);
  });

  test("compiles deterministically with stable name-sorted cardIds", async () => {
    await writeTestCards();

    const first = await compileCards({ cardsDirectory: tmpDir });
    const second = await compileCards({ cardsDirectory: tmpDir });

    expect(first.output).toEqual(second.output);
    expect(first.output["0"].name).toBe("A Unit");
    expect(first.output["1"].name).toBe("B Skill");
    for (const [key, card] of Object.entries(first.output)) {
      expect(String(card.cardId)).toBe(key);
    }
  });

  test("fails on duplicate card names instead of shadowing an artifact entry", async () => {
    await writeTestCards();
    await fs.writeFile(path.join(tmpDir, "a2.yml"), `type: skill
name: A Unit
cost: 1
deckConstraints: []
effects: []
`, "utf-8");

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow("Duplicate card names: A Unit");
  });

  test("fails on an unknown node type before any file is written", async () => {
    await fs.writeFile(path.join(tmpDir, "skill.yml"), `type: skill
name: Test Unknown Type
cost: 1
deckConstraints: []
effects:
  - type: sequence
    steps:
      - type: banana
        raw: "mystery step"
    raw: "mystery"
`, "utf-8");

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow('effects[0].steps[0]: unknown node type "banana"');
  });
});

describe("card-compile artwork resolution", () => {
  let tmpDir;
  let artDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "card-compile-art-"));
    artDir = path.join(tmpDir, "artworks");
    await fs.mkdir(artDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeUnit(name) {
    await fs.writeFile(path.join(tmpDir, `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.yml`), `type: unit
name: ${name}
cost: 2
hp: 5
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
deckConstraints: []
`, "utf-8");
  }

  test("stamps artworkPath only for cards whose slug exists in the artworks directory", async () => {
    await writeUnit("A Unit");
    await writeUnit("B Skill");
    await fs.writeFile(path.join(artDir, "a_unit.png"), "png", "utf-8");

    const { output, cards } = await compileCards({
      cardsDirectory: tmpDir,
      artworksDirectory: artDir,
    });

    const withArt = cards.find((card) => card.name === "A Unit");
    const withoutArt = cards.find((card) => card.name === "B Skill");
    expect(withArt.artworkPath).toBe("/assets/images/artworks/a_unit.png");
    expect(withoutArt).not.toHaveProperty("artworkPath");
    // The stamped field must survive schema validation inside compileCards
    // (a validation failure would have thrown above) and reach the artifact.
    expect(output[String(withArt.cardId)].artworkPath).toBe("/assets/images/artworks/a_unit.png");
  });

  test("checkArtworks reports missing card slugs and orphan files, ignoring raw/ and non-png files", async () => {
    await writeUnit("A Unit");
    await writeUnit("B Skill");
    await fs.writeFile(path.join(artDir, "a_unit.png"), "png", "utf-8");
    await fs.writeFile(path.join(artDir, "orphan.png"), "png", "utf-8");
    await fs.writeFile(path.join(artDir, "README.md"), "docs", "utf-8");
    await fs.mkdir(path.join(artDir, "raw"));
    await fs.writeFile(path.join(artDir, "raw", "source.png"), "png", "utf-8");

    const { cards } = await compileCards({
      cardsDirectory: tmpDir,
      artworksDirectory: artDir,
    });
    const { missing, orphans } = await checkArtworks(cards, artDir);

    expect(missing).toEqual(["b_skill"]);
    expect(orphans).toEqual(["orphan"]);
  });

  test("models a missing artworks directory as no artwork at all", async () => {
    await writeUnit("A Unit");
    const absentDir = path.join(tmpDir, "does-not-exist");

    const { cards } = await compileCards({
      cardsDirectory: tmpDir,
      artworksDirectory: absentDir,
    });
    expect(cards.every((card) => card.artworkPath === undefined)).toBe(true);

    const { missing, orphans } = await checkArtworks(cards, absentDir);
    expect(missing).toEqual(["a_unit"]);
    expect(orphans).toEqual([]);
  });
});

describe("card-compile evolution stage linking", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "card-compile-evolve-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function unitYaml(name, evolveTriggers = []) {
    const entries = evolveTriggers
      .map((trigger) => `  - type: ${trigger}\n    raw: "trigger"`)
      .join("\n");
    return `type: unit
name: ${name}
cost: 1
hp: 3
rank: regular
positions:
  - fisherman
traits: []
attributes: []
affiliations: []
abilities: []
passives: []
deckConstraints: []
evolve:
${entries}
`;
  }

  async function writeChain() {
    await fs.writeFile(path.join(tmpDir, "a.yml"), unitYaml("A Unit", ["deploy"]), "utf-8");
    await fs.writeFile(path.join(tmpDir, "a_ii.yml"), unitYaml("A Unit II", ["deploy"]), "utf-8");
    await fs.writeFile(path.join(tmpDir, "a_iii.yml"), unitYaml("A Unit III", []), "utf-8");
  }

  test("links a 3-card chain: A Unit -> A Unit II -> A Unit III", async () => {
    await writeChain();

    const { cards } = await compileCards({ cardsDirectory: tmpDir });
    const byName = Object.fromEntries(Object.values(cards).map((card) => [card.name, card]));

    expect(byName["A Unit"].evolveInto.cardId).toBe(byName["A Unit II"].cardId);
    expect(byName["A Unit II"].evolvedFrom).toBe(byName["A Unit"].cardId);
    expect(byName["A Unit II"].evolveInto.cardId).toBe(byName["A Unit III"].cardId);
    expect(byName["A Unit III"].evolvedFrom).toBe(byName["A Unit II"].cardId);
    expect(byName["A Unit III"].evolveInto).toBeUndefined();
    expect(byName["A Unit"].evolvedFrom).toBeUndefined();
  });

  test("throws naming the expected stage card when the target is missing", async () => {
    await fs.writeFile(path.join(tmpDir, "a.yml"), unitYaml("A Unit", ["deploy"]), "utf-8");

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow(/Evolution target "A Unit II" for "A Unit" does not exist/);
  });

  test("throws when the stage target exists but is not a unit", async () => {
    await fs.writeFile(path.join(tmpDir, "a.yml"), unitYaml("A Unit", ["deploy"]), "utf-8");
    await fs.writeFile(path.join(tmpDir, "a_ii.yml"), `type: skill
name: A Unit II
cost: 1
deckConstraints: []
effects:
  - type: deal_damage
    amount: 2
    target: { side: enemy }
    raw: "deal 2 to an enemy"
`, "utf-8");

    await expect(compileCards({ cardsDirectory: tmpDir }))
      .rejects.toThrow(/must be a unit/);
  });
});
