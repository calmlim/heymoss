import type { AppLanguage } from "@heymoss/shared";
import {
  SUPPORTED_LOCALES,
  applyDocumentLocale,
  isRtlLocale,
  resolveEffectiveSttLanguage,
  resolveLocale,
  type ResolvedLocale,
  type UiMessages,
} from "./types";
import { EN_US } from "./locales/en";
import { ZH_CN } from "./locales/zhCN";
import { ZH_TW } from "./locales/zhTW";
import { JA_JP } from "./locales/ja";
import { KO_KR } from "./locales/ko";
import { ES_ES } from "./locales/es";
import { FR_FR } from "./locales/fr";
import { DE_DE } from "./locales/de";
import { PT_BR } from "./locales/ptBR";
import { RU_RU } from "./locales/ru";
import { AR_SA } from "./locales/ar";

export {
  SUPPORTED_LOCALES,
  applyDocumentLocale,
  isRtlLocale,
  resolveEffectiveSttLanguage,
  resolveLocale,
  type ResolvedLocale,
  type UiMessages,
};

const LOCALE_MAP: Record<ResolvedLocale, UiMessages> = {
  "en-US": EN_US,
  "zh-CN": ZH_CN,
  "zh-TW": ZH_TW,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
  "es-ES": ES_ES,
  "fr-FR": FR_FR,
  "de-DE": DE_DE,
  "pt-BR": PT_BR,
  "ru-RU": RU_RU,
  "ar-SA": AR_SA,
};

export function getMessages(pref?: AppLanguage | string): UiMessages {
  const locale = resolveLocale(pref);
  return LOCALE_MAP[locale] ?? EN_US;
}
