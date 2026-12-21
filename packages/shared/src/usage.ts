import { z } from "zod";

export const TurnTokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative().default(0),
  totalTokens: z.number().int().nonnegative(),
  providerUsed: z.string().optional(),
  modelUsed: z.string().optional(),
  zeroTokenHit: z.boolean().optional(),
});
export type TurnTokenUsage = z.infer<typeof TurnTokenUsageSchema>;

export const TokenUsageModelEntrySchema = z.object({
  providerId: z.string(),
  model: z.string(),
  requests: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});
export type TokenUsageModelEntry = z.infer<typeof TokenUsageModelEntrySchema>;

export const TokenUsageBucketSchema = z.object({
  requests: z.number().int().nonnegative(),
  zeroTokenHits: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  byModel: z.array(TokenUsageModelEntrySchema).default([]),
});
export type TokenUsageBucket = z.infer<typeof TokenUsageBucketSchema>;

export const TokenUsageDailyPointSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shortLabel: z.string(),
  requests: z.number().int().nonnegative(),
  zeroTokenHits: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});
export type TokenUsageDailyPoint = z.infer<typeof TokenUsageDailyPointSchema>;

export const TokenUsageSummarySchema = z.object({
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weekStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  monthStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  today: TokenUsageBucketSchema,
  thisWeek: TokenUsageBucketSchema,
  thisMonth: TokenUsageBucketSchema,
  allTime: TokenUsageBucketSchema,
  dailyTrend: z.array(TokenUsageDailyPointSchema),
});
export type TokenUsageSummary = z.infer<typeof TokenUsageSummarySchema>;

export function createEmptyTokenUsageBucket(): TokenUsageBucket {
  return {
    requests: 0,
    zeroTokenHits: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    totalTokens: 0,
    byModel: [],
  };
}

export function createEmptyTokenUsageSummary(today = new Date()): TokenUsageSummary {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayDate = fmt(today);
  const dow = today.getDay(); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? 6 : dow - 1;
  const mon = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offsetToMon);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const dailyTrend: TokenUsageDailyPoint[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    dailyTrend.push({
      date: fmt(d),
      shortLabel: `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`,
      requests: 0,
      zeroTokenHits: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      totalTokens: 0,
    });
  }
  return {
    todayDate,
    weekStartDate: fmt(mon),
    monthStartDate: fmt(monthStart),
    today: createEmptyTokenUsageBucket(),
    thisWeek: createEmptyTokenUsageBucket(),
    thisMonth: createEmptyTokenUsageBucket(),
    allTime: createEmptyTokenUsageBucket(),
    dailyTrend,
  };
}
