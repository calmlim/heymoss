import { describe, expect, it } from "vitest";
import {
  SUPPORTED_LOCALES,
  getMessages,
  isRtlLocale,
  resolveEffectiveSttLanguage,
  resolveLocale,
} from "./index";

describe("desktop i18n (11 locales + English default + RTL)", () => {
  it("defaults to en-US for missing or unknown language preferences", () => {
    expect(resolveLocale(undefined)).toBe("en-US");
    expect(resolveLocale("")).toBe("en-US");
    expect(resolveLocale("xx-YY")).toBe("en-US");
    expect(getMessages().nav.models).toBe("Models");
  });

  it("loads complete message bundles for all 11 supported locales including ru-RU and ar-SA", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(11);
    for (const { code } of SUPPORTED_LOCALES) {
      const m = getMessages(code);
      expect(resolveLocale(code)).toBe(code);
      expect(m.nav.models.length).toBeGreaterThan(0);
      expect(m.nav.memory.length).toBeGreaterThan(0);
      expect(m.orb.ctxHistory.length).toBeGreaterThan(0);
      expect(m.orb.ctxSettings.length).toBeGreaterThan(0);
      expect(m.memory.title.length).toBeGreaterThan(0);
      expect(m.stage.openHistory.length).toBeGreaterThan(0);
      expect(m.pip.runningDesc.length).toBeGreaterThan(0);
      expect(m.voiceRuntime.recognizing.length).toBeGreaterThan(0);
      expect(m.stage.readAloud.length).toBeGreaterThan(0);
      expect(m.usage.title.length).toBeGreaterThan(0);
      expect(m.usage.today.length).toBeGreaterThan(0);
      expect(m.usage.thisWeek.length).toBeGreaterThan(0);
      expect(m.usage.thisMonth.length).toBeGreaterThan(0);
      expect(m.usage.cacheHitRate(42).length).toBeGreaterThan(0);
      expect(m.usage.zeroTokenSaved(3).length).toBeGreaterThan(0);
    }
    expect(getMessages("ru-RU").nav.models).toBe("Модели");
    expect(getMessages("ar-SA").nav.models).toBe("النماذج");
    expect(getMessages("zh-CN").models.regionDomestic).toBe("中国大陆");
    expect(getMessages("en-US").models.regionDomestic).toBe("China");
  });

  it("marks Arabic as RTL and resolves auto STT language from active UI locale", () => {
    expect(isRtlLocale("ar-SA")).toBe(true);
    expect(isRtlLocale("en-US")).toBe(false);
    expect(isRtlLocale("ru-RU")).toBe(false);
    expect(resolveEffectiveSttLanguage("auto", "ru-RU")).toBe("ru-RU");
    expect(resolveEffectiveSttLanguage("auto", "ar-SA")).toBe("ar-SA");
    expect(resolveEffectiveSttLanguage("auto", undefined)).toBe("en-US");
    expect(resolveEffectiveSttLanguage("ja-JP", "en-US")).toBe("ja-JP");
  });
});
