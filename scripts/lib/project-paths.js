import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Repository locations the card compiler reads from and writes to. Every
 * compiler module resolves paths from here so the shipped artifact locations
 * have a single definition.
 */

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const cardsDirectory = path.join(projectRoot, "data", "cards");
export const cardsOutputPath = path.join(projectRoot, "server", "data", "cards.json");
export const catalogCopyPath = path.join(projectRoot, "server", "data", "compiled", "catalog-copy.json");
export const catalogMentionsPath = path.join(projectRoot, "server", "data", "compiled", "catalog-mentions.json");
export const iconsDir = path.join(projectRoot, "public", "assets", "icons");
export const artworksDir = path.join(projectRoot, "public", "assets", "images", "artworks");
export const validatorPath = path.join(projectRoot, "scripts", "card-validate.js");
export const compiledSchemaPath = path.join(projectRoot, "schemas", "compiled-cards.schema.json");
