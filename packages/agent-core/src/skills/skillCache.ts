import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  HeyMossSkillSchema,
  type HeyMossSkill,
  type SkillStep,
} from "@heymoss/shared";

export interface SkillStepRunner {
  navigate(url: string): Promise<void>;
  clickSelector(selector: string): Promise<boolean>;
  typeSelector(
    selector: string,
    text: string,
    pressEnter: boolean,
  ): Promise<boolean>;
  runDesktopAction?: (
    action: string,
    params: Record<string, unknown>,
  ) => Promise<{ ok: boolean; output: string }>;
  runBuiltinTool(
    toolName: string,
    params: Record<string, unknown>,
  ): Promise<{ ok: boolean; output: string }>;
}

export type SkillSelfHealHandler = (
  failedStep: Extract<SkillStep, { kind: "browser_click" | "browser_type" }>,
) => Promise<string | null>;

export interface SkillReplayReport {
  skillId: string;
  ok: boolean;
  stepsExecuted: number;
  healedSteps: number;
  tokensSpent: number;
  logs: string[];
  lastOutput?: string;
}

const MAX_AUTO_SKILLS = 30;
const EPHEMERAL_CONTEXT_CUE =
  /(?:刚才|上面|这里|那里|这个|那个|当前页面|屏幕里|点一下|帮我写|总结一下|分析一下|翻译|解释|this button|right here|above|that one|summarize|explain)/i;

function normalizeTriggerForMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:请|帮我|麻烦你?|给我|能不能|可以|please\s+|can you\s+|could you\s+)/i, "")
    .replace(/(?:一下|吧|呀|呢|哦|啊|吗|please)$/i, "")
    .replace(/[\s,，。！？!?、.:：;；"'`~·]+/g, " ")
    .trim();
}

function stepContainsSecret(step: SkillStep): boolean {
  const serialized = JSON.stringify(step);
  return /(?:\bsk-[a-zA-Z0-9_-]{16,}|\bgh[pousr]_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(
    serialized,
  );
}

/**
 * Deterministic Skill Caching & Self-Healing Replay Engine.
 * Replays recurring desktop/browser workflows at 0 LLM tokens, invoking a
 * localized single-step self-heal callback ONLY when a UI selector breaks.
 */
export class SkillCacheEngine {
  private readonly skills = new Map<string, HeyMossSkill>();
  private readonly singleStepSeen = new Set<string>();

  constructor(private readonly storagePath?: string) {
    this.loadFromDisk();
  }

  private resolvePath(): string {
    return (
      this.storagePath ?? path.join(os.homedir(), ".heymoss", "skills.json")
    );
  }

  private shouldPersistToDisk(): boolean {
    if (this.storagePath) return true;
    return !process.env["VITEST"];
  }

  private loadFromDisk(): void {
    if (!this.shouldPersistToDisk()) return;
    const file = this.resolvePath();
    if (!fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf-8")) as unknown[];
      if (Array.isArray(raw)) {
        for (const item of raw) {
          const parsed = HeyMossSkillSchema.safeParse(item);
          if (parsed.success) {
            this.skills.set(parsed.data.id, parsed.data);
          }
        }
      }
    } catch {
      // Ignore corrupt cache gracefully
    }
  }

  private persistToDisk(): void {
    if (!this.shouldPersistToDisk()) return;
    const file = this.resolvePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify(Array.from(this.skills.values()), null, 2),
      "utf-8",
    );
  }

  list(): HeyMossSkill[] {
    return Array.from(this.skills.values()).sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  get(id: string): HeyMossSkill | undefined {
    return this.skills.get(id);
  }

  save(skill: HeyMossSkill): HeyMossSkill {
    const validated = HeyMossSkillSchema.parse(skill);
    this.skills.set(validated.id, validated);
    this.persistToDisk();
    return validated;
  }

  delete(id: string): boolean {
    const removed = this.skills.delete(id);
    if (removed) this.persistToDisk();
    return removed;
  }

  match(userText: string): HeyMossSkill | null {
    const rawLower = userText.trim().toLowerCase();
    const normInput = normalizeTriggerForMatch(userText);
    if (!rawLower) return null;

    let bestManual: { skill: HeyMossSkill; len: number } | null = null;
    for (const skill of this.skills.values()) {
      for (const phrase of skill.triggerPhrases) {
        const pLower = phrase.trim().toLowerCase();
        const pNorm = normalizeTriggerForMatch(phrase);
        if (pLower.length < 2) continue;

        if (skill.source === "auto") {
          // Auto-learned skills require strict normalized match so they never hijack
          // unrelated future commands with a short substring overlap.
          if (pNorm.length >= 4 && (normInput === pNorm || rawLower === pLower)) {
            return skill;
          }
        } else if (rawLower.includes(pLower) || (pNorm.length >= 2 && normInput.includes(pNorm))) {
          if (!bestManual || pLower.length > bestManual.len) {
            bestManual = { skill, len: pLower.length };
          }
        }
      }
    }
    return bestManual?.skill ?? null;
  }

  /**
   * Automatically distills a completed deterministic desktop/shell/browser workflow into
   * a reusable 0-token skill cache entry. Skips ephemeral context-bound commands,
   * destructive tools, and any step containing secret material.
   */
  recordFromCompletedTurn(
    userText: string,
    steps: SkillStep[],
  ): HeyMossSkill | null {
    const trimmed = userText.trim();
    const normTrigger = normalizeTriggerForMatch(trimmed);
    if (
      normTrigger.length < 4 ||
      normTrigger.length > 48 ||
      EPHEMERAL_CONTEXT_CUE.test(trimmed) ||
      steps.length === 0 ||
      steps.length > 6
    ) {
      return null;
    }

    const safeSteps: SkillStep[] = [];
    for (const step of steps) {
      if (stepContainsSecret(step)) return null;
      if (step.kind === "builtin_tool") {
        if (
          step.toolName !== "shell.exec" &&
          step.toolName !== "fs.list_dir" &&
          step.toolName !== "fs.read_file"
        ) {
          return null;
        }
      }
      safeSteps.push(step);
    }

    // Multi-step deterministic workflows (>=2 steps) distill immediately on first success;
    // single-step actions promote after the user repeats the same intent twice so one-off
    // ad-hoc searches never pollute the skill cache.
    const alreadyExists = Array.from(this.skills.values()).some(
      (existing) =>
        existing.source === "auto" &&
        existing.triggerPhrases.some(
          (p) => normalizeTriggerForMatch(p) === normTrigger,
        ),
    );
    if (safeSteps.length < 2 && !alreadyExists) {
      if (!this.singleStepSeen.has(normTrigger)) {
        this.singleStepSeen.add(normTrigger);
        if (this.singleStepSeen.size > 120) {
          const oldestKey = this.singleStepSeen.values().next().value;
          if (oldestKey) this.singleStepSeen.delete(oldestKey);
        }
        return null;
      }
      this.singleStepSeen.delete(normTrigger);
    }

    const now = Date.now();
    // Update existing auto skill if same normalized phrase already recorded
    for (const existing of this.skills.values()) {
      if (
        existing.source === "auto" &&
        existing.triggerPhrases.some(
          (p) => normalizeTriggerForMatch(p) === normTrigger,
        )
      ) {
        const updated: HeyMossSkill = {
          ...existing,
          steps: safeSteps,
          updatedAt: now,
        };
        this.skills.set(updated.id, updated);
        this.persistToDisk();
        return updated;
      }
    }

    const stepSummary = safeSteps
      .map((s) =>
        s.kind === "desktop_action"
          ? `desktop.${s.action}`
          : s.kind === "builtin_tool"
            ? s.toolName
            : s.kind,
      )
      .join(" → ");
    const skill: HeyMossSkill = HeyMossSkillSchema.parse({
      id: `auto-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed.slice(0, 32),
      triggerPhrases: Array.from(new Set([trimmed, normTrigger])).filter(
        (s) => s.length >= 4,
      ),
      description: `Auto-cached workflow: ${stepSummary}`.slice(0, 140),
      steps: safeSteps,
      source: "auto",
      createdAt: now,
      updatedAt: now,
      replayCount: 0,
    });
    this.skills.set(skill.id, skill);

    // Cap auto-learned skills without evicting user-created manual skills
    const autoSkills = Array.from(this.skills.values())
      .filter((s) => s.source === "auto")
      .sort((a, b) => a.updatedAt - b.updatedAt);
    while (autoSkills.length > MAX_AUTO_SKILLS) {
      const oldest = autoSkills.shift();
      if (oldest) this.skills.delete(oldest.id);
    }

    this.persistToDisk();
    return skill;
  }

  async replay(
    skillId: string,
    runner: SkillStepRunner,
    selfHeal?: SkillSelfHealHandler,
  ): Promise<SkillReplayReport> {
    const skill = this.skills.get(skillId);
    if (!skill) {
      return {
        skillId,
        ok: false,
        stepsExecuted: 0,
        healedSteps: 0,
        tokensSpent: 0,
        logs: [`Skill not found: ${skillId}`],
      };
    }

    const logs: string[] = [];
    let stepsExecuted = 0;
    let healedSteps = 0;
    let mutatedSkill = false;
    let lastOutput: string | undefined;
    const updatedSteps: SkillStep[] = [...skill.steps];

    for (let i = 0; i < updatedSteps.length; i++) {
      const step = updatedSteps[i]!;
      if (step.kind === "browser_navigate") {
        await runner.navigate(step.url);
        logs.push(`Step ${i + 1}: navigated -> ${step.url}`);
        stepsExecuted += 1;
      } else if (step.kind === "browser_click") {
        let clicked = await runner.clickSelector(step.selector);
        if (!clicked && selfHeal) {
          const healedSelector = await selfHeal(step);
          if (healedSelector) {
            clicked = await runner.clickSelector(healedSelector);
            if (clicked) {
              updatedSteps[i] = { ...step, selector: healedSelector };
              healedSteps += 1;
              mutatedSkill = true;
              logs.push(
                `Step ${i + 1}: self-healed selector "${step.selector}" -> "${healedSelector}"`,
              );
            }
          }
        }
        if (!clicked) {
          logs.push(`Step ${i + 1}: failed clicking selector "${step.selector}"`);
          return {
            skillId,
            ok: false,
            stepsExecuted,
            healedSteps,
            tokensSpent: 0,
            logs,
          };
        }
        logs.push(`Step ${i + 1}: clicked ${updatedSteps[i]!.kind === "browser_click" ? (updatedSteps[i] as { selector: string }).selector : step.selector}`);
        stepsExecuted += 1;
      } else if (step.kind === "browser_type") {
        let typed = await runner.typeSelector(
          step.selector,
          step.text,
          step.pressEnter,
        );
        if (!typed && selfHeal) {
          const healedSelector = await selfHeal(step);
          if (healedSelector) {
            typed = await runner.typeSelector(
              healedSelector,
              step.text,
              step.pressEnter,
            );
            if (typed) {
              updatedSteps[i] = { ...step, selector: healedSelector };
              healedSteps += 1;
              mutatedSkill = true;
              logs.push(
                `Step ${i + 1}: self-healed input "${step.selector}" -> "${healedSelector}"`,
              );
            }
          }
        }
        if (!typed) {
          logs.push(`Step ${i + 1}: failed typing into "${step.selector}"`);
          return {
            skillId,
            ok: false,
            stepsExecuted,
            healedSteps,
            tokensSpent: 0,
            logs,
          };
        }
        logs.push(`Step ${i + 1}: typed text into input`);
        stepsExecuted += 1;
      } else if (step.kind === "desktop_action") {
        if (!runner.runDesktopAction) {
          logs.push(
            `Step ${i + 1}: desktop.${step.action} skipped (host desktop bridge unavailable)`,
          );
          return {
            skillId,
            ok: false,
            stepsExecuted,
            healedSteps,
            tokensSpent: 0,
            logs,
          };
        }
        const res = await runner.runDesktopAction(step.action, step.params);
        if (!res.ok) {
          logs.push(
            `Step ${i + 1}: desktop.${step.action} blocked/failed: ${res.output}`,
          );
          return {
            skillId,
            ok: false,
            stepsExecuted,
            healedSteps,
            tokensSpent: 0,
            logs,
          };
        }
        if (res.output.trim()) lastOutput = res.output;
        logs.push(`Step ${i + 1}: desktop.${step.action} ok`);
        stepsExecuted += 1;
      } else if (step.kind === "builtin_tool") {
        const res = await runner.runBuiltinTool(step.toolName, step.params);
        if (!res.ok) {
          logs.push(`Step ${i + 1}: tool ${step.toolName} blocked/failed: ${res.output}`);
          return {
            skillId,
            ok: false,
            stepsExecuted,
            healedSteps,
            tokensSpent: 0,
            logs,
          };
        }
        if (res.output.trim()) lastOutput = res.output;
        logs.push(`Step ${i + 1}: tool ${step.toolName} ok`);
        stepsExecuted += 1;
      }
    }

    const refreshed: HeyMossSkill = {
      ...skill,
      steps: updatedSteps,
      replayCount: skill.replayCount + 1,
      updatedAt: mutatedSkill ? Date.now() : skill.updatedAt,
    };
    this.skills.set(skill.id, refreshed);
    this.persistToDisk();

    return {
      skillId,
      ok: true,
      stepsExecuted,
      healedSteps,
      tokensSpent: 0,
      logs,
      ...(lastOutput ? { lastOutput } : {}),
    };
  }
}
