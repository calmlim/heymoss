export function formatCompactTokens(raw: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(raw) ? raw : 0));
  if (n < 1000) return String(n);
  if (n < 999_500) {
    if (n >= 100_000) {
      return `${Math.round(n / 1000)}K`;
    }
    const tenths = Math.round(n / 100);
    if (tenths >= 1000) return "100K";
    const whole = Math.floor(tenths / 10);
    const frac = tenths % 10;
    return frac === 0 ? `${whole}K` : `${whole}.${frac}K`;
  }
  if (n < 999_500_000) {
    if (n >= 100_000_000) {
      return `${Math.round(n / 1_000_000)}M`;
    }
    const hundredths = Math.round(n / 10_000);
    const whole = Math.floor(hundredths / 100);
    const frac = String(hundredths % 100).padStart(2, "0").replace(/0+$/, "");
    return frac ? `${whole}.${frac}M` : `${whole}M`;
  }
  const hundredths = Math.round(n / 10_000_000);
  const whole = Math.floor(hundredths / 100);
  const frac = String(hundredths % 100).padStart(2, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}B` : `${whole}B`;
}

export function formatExactTokens(raw: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(raw) ? raw : 0));
  return n.toLocaleString("en-US");
}

export function computeCacheHitRate(
  inputTokens: number,
  cachedInputTokens: number,
): number | null {
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) return null;
  if (!Number.isFinite(cachedInputTokens) || cachedInputTokens <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((cachedInputTokens / inputTokens) * 100)));
}

export function computeModelSharePct(modelTotal: number, bucketTotal: number): number {
  if (!Number.isFinite(modelTotal) || modelTotal <= 0) return 0;
  if (!Number.isFinite(bucketTotal) || bucketTotal <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round((modelTotal / bucketTotal) * 100)));
}

export function computeTrendBarHeightPct(pointTotal: number, maxTotal: number): number {
  if (!Number.isFinite(pointTotal) || pointTotal <= 0) return 4;
  if (!Number.isFinite(maxTotal) || maxTotal <= 0) return 4;
  return Math.min(100, Math.max(14, Math.round((pointTotal / maxTotal) * 100)));
}
