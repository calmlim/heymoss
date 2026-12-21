import { describe, expect, it } from "vitest";
import {
  computeCacheHitRate,
  computeModelSharePct,
  computeTrendBarHeightPct,
  formatCompactTokens,
  formatExactTokens,
} from "./tokenUsageFormat";

describe("tokenUsageFormat helpers", () => {
  it("formats compact token numbers cleanly across scales", () => {
    expect(formatCompactTokens(0)).toBe("0");
    expect(formatCompactTokens(842)).toBe("842");
    expect(formatCompactTokens(1000)).toBe("1K");
    expect(formatCompactTokens(1450)).toBe("1.5K");
    expect(formatCompactTokens(48_200)).toBe("48.2K");
    expect(formatCompactTokens(125_400)).toBe("125K");
    expect(formatCompactTokens(999_950)).toBe("1M");
    expect(formatCompactTokens(1_250_000)).toBe("1.25M");
    expect(formatCompactTokens(10_000_000)).toBe("10M");
    expect(formatCompactTokens(-5)).toBe("0");
  });

  it("formats exact counts and computes cache hit rate safely", () => {
    expect(formatExactTokens(12480)).toBe("12,480");
    expect(computeCacheHitRate(0, 0)).toBeNull();
    expect(computeCacheHitRate(1000, 0)).toBe(0);
    expect(computeCacheHitRate(1000, 620)).toBe(62);
    expect(computeCacheHitRate(500, 900)).toBe(100);
  });

  it("computes bounded model share and trend bar heights", () => {
    expect(computeModelSharePct(0, 1000)).toBe(0);
    expect(computeModelSharePct(2, 10_000)).toBe(1);
    expect(computeModelSharePct(750, 1000)).toBe(75);
    expect(computeTrendBarHeightPct(0, 5000)).toBe(4);
    expect(computeTrendBarHeightPct(10, 5000)).toBe(14);
    expect(computeTrendBarHeightPct(5000, 5000)).toBe(100);
  });
});
