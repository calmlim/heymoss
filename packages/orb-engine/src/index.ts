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
export { ArcReactorTheme } from "./themes/arcReactor.js";
export { QuantumTesseractTheme } from "./themes/quantumTesseract.js";
export { TeslaPlasmaTheme } from "./themes/teslaPlasma.js";
export { DysonGyroTheme } from "./themes/dysonGyro.js";
export { TaijiBaguaTheme } from "./themes/taijiBagua.js";
export { ArmillarySphereTheme } from "./themes/armillarySphere.js";
export { JadeLotusTheme } from "./themes/jadeLotus.js";
export { JadeBiSealTheme } from "./themes/jadeBiSeal.js";
export { SolarEclipseTheme } from "./themes/solarEclipse.js";
export { AuroraPrismTheme } from "./themes/auroraPrism.js";
export { ArcaneSigilTheme } from "./themes/arcaneSigil.js";
export { RoseCathedralTheme } from "./themes/roseCathedral.js";
export { ArabesqueStarTheme } from "./themes/arabesqueStar.js";
export { MirageCrescentTheme } from "./themes/mirageCrescent.js";
export { ClockworkHeartTheme } from "./themes/clockworkHeart.js";
export { BiolumJellyTheme } from "./themes/biolumJelly.js";
export { DriftJellyTheme } from "./themes/driftJelly.js";
export { MorphoButterflyTheme } from "./themes/morphoButterfly.js";
export { SilkBettaTheme } from "./themes/silkBetta.js";
export { SkyWhaleTheme } from "./themes/skyWhale.js";
export { MoonOwlTheme } from "./themes/moonOwl.js";
export { MechaCatTheme } from "./themes/mechaCat.js";
export { MechaDogTheme } from "./themes/mechaDog.js";
export { AstralDragonTheme } from "./themes/astralDragon.js";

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
import { ArcReactorTheme } from "./themes/arcReactor.js";
import { QuantumTesseractTheme } from "./themes/quantumTesseract.js";
import { TeslaPlasmaTheme } from "./themes/teslaPlasma.js";
import { DysonGyroTheme } from "./themes/dysonGyro.js";
import { TaijiBaguaTheme } from "./themes/taijiBagua.js";
import { ArmillarySphereTheme } from "./themes/armillarySphere.js";
import { JadeLotusTheme } from "./themes/jadeLotus.js";
import { JadeBiSealTheme } from "./themes/jadeBiSeal.js";
import { SolarEclipseTheme } from "./themes/solarEclipse.js";
import { AuroraPrismTheme } from "./themes/auroraPrism.js";
import { ArcaneSigilTheme } from "./themes/arcaneSigil.js";
import { RoseCathedralTheme } from "./themes/roseCathedral.js";
import { ArabesqueStarTheme } from "./themes/arabesqueStar.js";
import { MirageCrescentTheme } from "./themes/mirageCrescent.js";
import { ClockworkHeartTheme } from "./themes/clockworkHeart.js";
import { BiolumJellyTheme } from "./themes/biolumJelly.js";
import { DriftJellyTheme } from "./themes/driftJelly.js";
import { MorphoButterflyTheme } from "./themes/morphoButterfly.js";
import { SilkBettaTheme } from "./themes/silkBetta.js";
import { SkyWhaleTheme } from "./themes/skyWhale.js";
import { MoonOwlTheme } from "./themes/moonOwl.js";
import { MechaCatTheme } from "./themes/mechaCat.js";
import { MechaDogTheme } from "./themes/mechaDog.js";
import { AstralDragonTheme } from "./themes/astralDragon.js";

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

  // Showcase batch 1: Characters, Fluid, Sci-Fi & Zen
  registry.register("mecha-bot", () => new MechaBotTheme());
  registry.register("prism-siri", () => new PrismSiriTheme());
  registry.register("mochi-face", () => new MochiFaceTheme());
  registry.register("nebula-singularity", () => new NebulaSingularityTheme());
  registry.register("moss-lens", () => new MossLensTheme());
  registry.register("pixel-buddy", () => new PixelBuddyTheme());
  registry.register("ink-koi", () => new InkKoiTheme());
  registry.register("chrome-mercury", () => new ChromeMercuryTheme());

  // Showcase batch 2: High-Tech Sci-Fi Collection
  registry.register("arc-reactor", () => new ArcReactorTheme());
  registry.register("quantum-tesseract", () => new QuantumTesseractTheme());
  registry.register("tesla-plasma", () => new TeslaPlasmaTheme());
  registry.register("dyson-gyro", () => new DysonGyroTheme());

  // Showcase batch 2: Modern Eastern Aesthetics Collection
  registry.register("taiji-bagua", () => new TaijiBaguaTheme());
  registry.register("armillary-sphere", () => new ArmillarySphereTheme());
  registry.register("jade-lotus", () => new JadeLotusTheme());
  registry.register("jade-bi-seal", () => new JadeBiSealTheme());

  // Showcase batch 3: Global Culture & Light-FX Collection
  registry.register("solar-eclipse", () => new SolarEclipseTheme());
  registry.register("aurora-prism", () => new AuroraPrismTheme());
  registry.register("arcane-sigil", () => new ArcaneSigilTheme());
  registry.register("rose-cathedral", () => new RoseCathedralTheme());
  registry.register("arabesque-star", () => new ArabesqueStarTheme());
  registry.register("mirage-crescent", () => new MirageCrescentTheme());
  registry.register("clockwork-heart", () => new ClockworkHeartTheme());
  registry.register("biolum-jelly", () => new BiolumJellyTheme());

  // Showcase batch 4: Frameless Minimalist Glowing Spirits (36-theme grand roster)
  registry.register("drift-jelly", () => new DriftJellyTheme());
  registry.register("morpho-butterfly", () => new MorphoButterflyTheme());
  registry.register("silk-betta", () => new SilkBettaTheme());
  registry.register("sky-whale", () => new SkyWhaleTheme());
  registry.register("moon-owl", () => new MoonOwlTheme());
  registry.register("mecha-cat", () => new MechaCatTheme());
  registry.register("mecha-dog", () => new MechaDogTheme());
  registry.register("astral-dragon", () => new AstralDragonTheme());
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
