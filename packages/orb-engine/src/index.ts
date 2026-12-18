export * from "./types.js";
export {
  COMPANION_VARIANTS,
  ExpressiveCompanionTheme,
  type CompanionVariant,
} from "./themes/expressiveCompanion.js";
export { MinimalHaloTheme } from "./themes/minimalHalo.js";
export { MechaBotTheme } from "./themes/mechaBot.js";
export { PrismSiriTheme } from "./themes/prismSiri.js";
export { MochiFaceTheme } from "./themes/mochiFace.js";
export { NebulaSingularityTheme } from "./themes/nebulaSingularity.js";
export { MossLensTheme } from "./themes/mossLens.js";
export { PixelBuddyTheme } from "./themes/pixelBuddy.js";
export { InkKoiTheme } from "./themes/inkKoi.js";
export { ChromeMercuryTheme } from "./themes/chromeMercury.js";

import { OrbThemeRegistry } from "./types.js";
import { ExpressiveCompanionTheme } from "./themes/expressiveCompanion.js";
import { MinimalHaloTheme } from "./themes/minimalHalo.js";
import { MechaBotTheme } from "./themes/mechaBot.js";
import { PrismSiriTheme } from "./themes/prismSiri.js";
import { MochiFaceTheme } from "./themes/mochiFace.js";
import { NebulaSingularityTheme } from "./themes/nebulaSingularity.js";
import { MossLensTheme } from "./themes/mossLens.js";
import { PixelBuddyTheme } from "./themes/pixelBuddy.js";
import { InkKoiTheme } from "./themes/inkKoi.js";
import { ChromeMercuryTheme } from "./themes/chromeMercury.js";

export function createDefaultOrbRegistry(): OrbThemeRegistry {
  const registry = new OrbThemeRegistry();
  // Core built-in organic & minimal forms
  registry.register("mist-wisp", () => new ExpressiveCompanionTheme("mist-wisp"));
  registry.register(
    "obsidian-sprite",
    () => new ExpressiveCompanionTheme("obsidian-sprite"),
  );
  registry.register(
    "celadon-spirit",
    () => new ExpressiveCompanionTheme("celadon-spirit"),
  );
  registry.register("minimal-halo", () => new MinimalHaloTheme());

  // Extended showcase companion themes
  registry.register("mecha-bot", () => new MechaBotTheme());
  registry.register("prism-siri", () => new PrismSiriTheme());
  registry.register("mochi-face", () => new MochiFaceTheme());
  registry.register("nebula-singularity", () => new NebulaSingularityTheme());
  registry.register("moss-lens", () => new MossLensTheme());
  registry.register("pixel-buddy", () => new PixelBuddyTheme());
  registry.register("ink-koi", () => new InkKoiTheme());
  registry.register("chrome-mercury", () => new ChromeMercuryTheme());
  return registry;
}

let sharedOrbRegistry: OrbThemeRegistry | null = null;

/**
 * Process-wide shared registry so built-in themes and future dynamically loaded
 * external theme packs stay synchronized across OrbWindow and Settings previews.
 */
export function getSharedOrbRegistry(): OrbThemeRegistry {
  if (!sharedOrbRegistry) {
    sharedOrbRegistry = createDefaultOrbRegistry();
  }
  return sharedOrbRegistry;
}
