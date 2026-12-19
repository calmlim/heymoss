import { describe, expect, it } from "vitest";
import type { OrbState } from "@heymoss/shared";
import { createDefaultOrbRegistry, getSharedOrbRegistry } from "./index.js";

function createFiniteCheckingMockContext() {
  let drawOps = 0;
  const checkNums = (args: unknown[], name: string) => {
    for (const a of args) {
      if (typeof a === "number" && !Number.isFinite(a)) {
        throw new Error(`Non-finite numeric argument passed to ctx.${name}: ${a}`);
      }
    }
  };
  const fakeGrad = {
    addColorStop: (offset: number, color: string) => {
      if (!Number.isFinite(offset) || offset < 0 || offset > 1) {
        throw new Error(`Invalid gradient color stop offset: ${offset}`);
      }
      if (color.includes("NaN")) {
        throw new Error(`Gradient color contains NaN: ${color}`);
      }
    },
  };
  return {
    get drawOps() {
      return drawOps;
    },
    ctx: new Proxy(
      {
        imageSmoothingEnabled: true,
        globalCompositeOperation: "source-over",
        globalAlpha: 1,
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineCap: "butt",
        lineJoin: "miter",
        shadowColor: "transparent",
        shadowBlur: 0,
        font: "12px sans-serif",
      } as Record<string, unknown>,
      {
        get(target, prop: string) {
          if (prop in target) return target[prop];
          if (prop === "createRadialGradient" || prop === "createLinearGradient") {
            return (...args: unknown[]) => {
              checkNums(args, prop);
              return fakeGrad;
            };
          }
          return (...args: unknown[]) => {
            checkNums(args, prop);
            if (
              prop === "fill" ||
              prop === "stroke" ||
              prop === "fillRect" ||
              prop === "fillText"
            ) {
              drawOps += 1;
            }
          };
        },
        set(target, prop: string, value: unknown) {
          if (typeof value === "string" && value.includes("NaN")) {
            throw new Error(`NaN string assigned to ctx.${prop}: ${value}`);
          }
          if (typeof value === "number" && !Number.isFinite(value)) {
            throw new Error(`Non-finite number assigned to ctx.${prop}: ${value}`);
          }
          target[prop] = value;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D,
  };
}

function withMockDocument<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const mockTracker = { activeCtx: createFiniteCheckingMockContext() };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== "canvas") {
        return { style: {}, innerHTML: "", appendChild: () => {}, remove: () => {} };
      }
      mockTracker.activeCtx = createFiniteCheckingMockContext();
      return {
        width: 0,
        height: 0,
        style: {},
        getContext: () => mockTracker.activeCtx.ctx,
        remove: () => {},
      };
    },
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  }
}

describe("@heymoss/orb-engine", () => {
  it("registers all 36 companion themes with Mist Wisp default, categories, and safe fallback", () => {
    const registry = createDefaultOrbRegistry();
    const list = registry.list();
    expect(list.map((t) => t.id)).toEqual([
      "mist-wisp",
      "obsidian-sprite",
      "celadon-spirit",
      "minimal-halo",
      "mecha-bot",
      "prism-siri",
      "mochi-face",
      "nebula-singularity",
      "moss-lens",
      "pixel-buddy",
      "ink-koi",
      "chrome-mercury",
      "arc-reactor",
      "quantum-tesseract",
      "tesla-plasma",
      "dyson-gyro",
      "taiji-bagua",
      "armillary-sphere",
      "jade-lotus",
      "jade-bi-seal",
      "solar-eclipse",
      "aurora-prism",
      "arcane-sigil",
      "rose-cathedral",
      "arabesque-star",
      "mirage-crescent",
      "clockwork-heart",
      "biolum-jelly",
      "drift-jelly",
      "morpho-butterfly",
      "silk-betta",
      "sky-whale",
      "moon-owl",
      "mecha-cat",
      "mecha-dog",
      "astral-dragon",
    ]);
    expect(list.every((t) => Boolean(t.category))).toBe(true);
    expect(list.filter((t) => t.category === "creature")).toHaveLength(8);
    expect(registry.create("arc-reactor").chineseName).toBe("全息方舟核");
    expect(registry.create("quantum-tesseract").chineseName).toBe("量子超立方");
    expect(registry.create("tesla-plasma").chineseName).toBe("离子闪电球");
    expect(registry.create("dyson-gyro").chineseName).toBe("戴森星门仪");
    expect(registry.create("taiji-bagua").chineseName).toBe("太极八卦仪");
    expect(registry.create("armillary-sphere").chineseName).toBe("鎏金浑天仪");
    expect(registry.create("jade-lotus").chineseName).toBe("琉璃玄莲");
    expect(registry.create("jade-bi-seal").chineseName).toBe("丹砂古玉璧");
    expect(registry.create("solar-eclipse").chineseName).toBe("黑洞日蚀");
    expect(registry.create("aurora-prism").chineseName).toBe("极光棱镜");
    expect(registry.create("arcane-sigil").chineseName).toBe("奥术法阵");
    expect(registry.create("rose-cathedral").chineseName).toBe("哥特玫瑰窗");
    expect(registry.create("arabesque-star").chineseName).toBe("波斯星芒");
    expect(registry.create("mirage-crescent").chineseName).toBe("流沙金月");
    expect(registry.create("clockwork-heart").chineseName).toBe("陀飞轮表芯");
    expect(registry.create("biolum-jelly").chineseName).toBe("荧光水母");
    expect(registry.create("drift-jelly").chineseName).toBe("幽光水母");
    expect(registry.create("morpho-butterfly").chineseName).toBe("灵光蝶");
    expect(registry.create("silk-betta").chineseName).toBe("流光斗鱼");
    expect(registry.create("sky-whale").chineseName).toBe("星光鲸");
    expect(registry.create("moon-owl").chineseName).toBe("月光鸮");
    expect(registry.create("mecha-cat").chineseName).toBe("赛博光猫");
    expect(registry.create("mecha-dog").chineseName).toBe("赛博光犬");
    expect(registry.create("astral-dragon").chineseName).toBe("星光小龙");

    // Retired legacy / unknown theme ids safely fall back to mist-wisp
    expect(registry.create("aurora-fluid").id).toBe("mist-wisp");
    expect(registry.create("unknown-skin").id).toBe("mist-wisp");
  });

  it("supports dynamic registration and unregistration on the shared registry", () => {
    const shared = getSharedOrbRegistry();
    expect(shared.has("mecha-bot")).toBe(true);
    expect(shared.has("custom-demo")).toBe(false);
    shared.register("custom-demo", () => shared.create("minimal-halo"));
    expect(shared.has("custom-demo")).toBe(true);
    expect(shared.unregister("custom-demo")).toBe(true);
    expect(shared.has("custom-demo")).toBe(false);
  });

  it("renders every registered theme cleanly with finite coordinates across all 6 states and extreme sizes", () => {
    const registry = createDefaultOrbRegistry();
    const states: OrbState[] = [
      "idle",
      "listening",
      "thinking",
      "acting",
      "waiting_approval",
      "privacy_locked",
    ];

    withMockDocument(() => {
      for (const meta of registry.list()) {
        const plugin = registry.create(meta.id);
        const host = {
          innerHTML: "",
          appendChild: () => {},
        } as unknown as HTMLElement;

        plugin.mount(host, {
          eyeTracking: true,
          audioResonance: true,
        });

        for (const size of [32, 76, 180]) {
          plugin.resize(size, size, 1.5);
          let ts = 1000;
          for (const state of states) {
            for (const idleAsleep of [false, true]) {
              ts += 32;
              plugin.update({
                timestamp: ts,
                state,
                audioAmplitude: state === "listening" ? 0.78 : 0.12,
                bands:
                  state === "listening"
                    ? [0.82, 0.64, 0.52]
                    : [0.1, 0.08, 0.06],
                progress: state === "acting" ? 0.65 : undefined,
                pointerOffset: [0.85, -0.7],
                dragOffset: [-0.45, 0.35],
                idleAsleep,
                eyeTrackingEnabled: true,
                audioResonanceEnabled: true,
                colorScheme: "dark",
              });
            }
          }
        }

        plugin.unmount();
      }
    });
  });
});
