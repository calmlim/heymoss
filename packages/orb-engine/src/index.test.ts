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
  it("registers all 12 companion themes with Mist Wisp default and safe fallback", () => {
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
    ]);
    expect(registry.create("mist-wisp").chineseName).toBe("云墨小幽灵");
    expect(registry.create("mecha-bot").chineseName).toBe("桌面小机甲");
    expect(registry.create("prism-siri").chineseName).toBe("流体霓虹球");
    expect(registry.create("mochi-face").chineseName).toBe("软萌麻薯团");
    expect(registry.create("nebula-singularity").chineseName).toBe("梦幻星云核");
    expect(registry.create("moss-lens").chineseName).toBe("机械光圈瞳");
    expect(registry.create("pixel-buddy").chineseName).toBe("8-bit 像素宠");
    expect(registry.create("ink-koi").chineseName).toBe("水墨锦鲤丸");
    expect(registry.create("chrome-mercury").chineseName).toBe("液态水银珠");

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
