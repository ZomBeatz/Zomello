import { createElement, Fragment, type ReactNode } from "react";
import { format as dfFormat, formatDistanceToNow as dfDistance, type Locale } from "date-fns";
import { it as itDates } from "date-fns/locale/it";
import it from "./locales/it";

/**
 * Translations. Every UI text is written in English in the code and passed through `tr()`;
 * the English text is the key, so a text with no translation simply shows in English.
 * To add a language: add `locales/<code>.ts` (English → translation) and list it in `LANGUAGES`.
 * Placeholders look like `{name}` and are filled from the second argument.
 */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "it", name: "Italiano" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];
type LangSetting = Lang | "system";

const DICTS: Partial<Record<Lang, Record<string, string>>> = { it };
const DATE_LOCALES: Partial<Record<Lang, Locale>> = { it: itDates };
const KEY = "zomello-language";

function readSetting(): LangSetting {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (v && (v === "system" || LANGUAGES.some((l) => l.code === v))) return v as LangSetting;
  } catch {
    /* no storage */
  }
  return "system";
}

function systemLang(): Lang {
  const prefs = (globalThis.navigator?.languages?.length ? globalThis.navigator.languages : [globalThis.navigator?.language]) ?? [];
  for (const p of prefs) {
    const code = (p ?? "").toLowerCase().split("-")[0];
    if (LANGUAGES.some((l) => l.code === code)) return code as Lang;
  }
  return "en";
}

const setting = readSetting();
const lang: Lang = setting === "system" ? systemLang() : setting;
const dict = DICTS[lang];
try {
  if (globalThis.document) document.documentElement.lang = lang;
} catch {
  /* not in a browser */
}

/** The language picked in Settings ("system" = follow the device). */
export const languageSetting = (): LangSetting => setting;
/** The language the app shows. */
export const currentLang = (): Lang => lang;
/** Locale for date-fns `format`, or undefined for English. */
export const dateLocale = (): Locale | undefined => DATE_LOCALES[lang];
/** Locale tag for `toLocale…String` and `Intl`. */
export const localeTag = (): string => (lang === "en" ? "en-US" : lang);

/** Saves the choice and reloads, so every text switches at once. */
export function setLanguage(v: LangSetting) {
  try {
    if (v === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {
    /* no storage */
  }
  location.reload();
}

type Vars = Record<string, unknown>;

/** `deviceWord` ("phone", "tablet", "iPad") is a word in a sentence, so it is translated too. */
const value = (k: string, v: unknown) => (k === "deviceWord" && typeof v === "string" ? dict?.[v] || v : String(v ?? ""));

/** Translates an English text. `tr("Deleted “{title}”", { title })`. */
export function tr(en: string, vars?: Vars): string {
  const s = dict?.[en] || en;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? value(k, vars[k]) : m));
}

/** Like `tr`, for JSX: the values can be elements. */
export function trx(en: string, vars: Record<string, ReactNode>): ReactNode {
  const s = dict?.[en] || en;
  const parts = s.split(/\{(\w+)\}/g);
  if (parts.length === 1) return s;
  return createElement(
    Fragment,
    null,
    ...parts.map((p, i) => (i % 2 ? createElement(Fragment, { key: i }, p in vars ? (p === "deviceWord" ? value(p, vars[p]) : vars[p]) : `{${p}}`) : p)),
  );
}

/** Day/month order for languages that put the day first ("4 dic" instead of "Dec 4"). */
function localPattern(p: string): string {
  if (lang === "en") return p;
  return p
    .replace(/EEE MMM d/g, "EEE d MMM")
    .replace(/EEE, MMM d/g, "EEE d MMM")
    .replace(/EEEE, MMM d/g, "EEEE d MMM")
    .replace(/MMMM d/g, "d MMMM")
    .replace(/MMM d/g, "d MMM")
    .replace(/^d, yyyy$/, "d MMM yyyy")
    .replace(/d MMM, yyyy/g, "d MMM yyyy");
}

/** date-fns `format` in the app's language. */
export function format(date: Date | number | string, pattern: string): string {
  return dfFormat(date, localPattern(pattern), { locale: dateLocale() });
}

/** date-fns `formatDistanceToNow` in the app's language. */
export function formatDistanceToNow(date: Date | number, opts?: { addSuffix?: boolean }): string {
  return dfDistance(date, { ...opts, locale: dateLocale() });
}
