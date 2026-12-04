import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const styles = fs.readFileSync(path.join(root, "public/pages/game/styles.css"), "utf-8");

test("the caption list's display rule does not override its hidden state", () => {
  expect(styles).toMatch(/#match-captions\s*\{[^}]*display:\s*flex/);
  expect(styles).toMatch(/#match-captions\[hidden\]\s*\{[^}]*display:\s*none/);
});
