import { describe, expect, it } from "vitest";
import { createDefaultOrbRegistry } from "./index.js";

describe("@heymoss/orb-engine", () => {
  it("registers expressive 3D companion forms with Mist Wisp as default and safe fallback", () => {
    const registry = createDefaultOrbRegistry();
    const list = registry.list();
    expect(list.map((t) => t.id)).toEqual([
      "mist-wisp",
      "obsidian-sprite",
      "celadon-spirit",
      "minimal-halo",
    ]);
    expect(registry.create("mist-wisp").chineseName).toBe("云墨小幽灵");
    expect(registry.create("obsidian-sprite").chineseName).toBe("黑曜灵珠");
    expect(registry.create("celadon-spirit").chineseName).toBe("青瓷琉璃灵");
    expect(registry.create("minimal-halo").rendererType).toBe("canvas2d");
    // Retired legacy theme id safely falls back to mist-wisp
    expect(registry.create("aurora-fluid").id).toBe("mist-wisp");
    expect(registry.create("unknown-skin").id).toBe("mist-wisp");
  });
});
