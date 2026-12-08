import { createElement, Fragment, type ReactNode } from "react";
import { format as dfFormat, formatDistanceToNow as dfDistance, type Locale } from "date-fns";

/**
 * Languages. Every text is written in English in the code and passed through `tr()`; the English text is
 * the key, so a text with no translation simply shows in English. Placeholders look like `{name}`.
 *
 * A language is a pack: one JSON file of texts. The ones in `locales/` come with Zomello (add a file and
 * it's in the list); people can add their own in Settings > Appearance, kept on that device.
 * `locales/en.json` lists every text (npm run texts).
 *
 * `loadLanguage()` runs before the rest of the app loads (main.tsx), since many texts are set once at start.
 */
export interface LanguagePack {
  /** The language's own name: "Italiano". */
  language: string;
  /** "it", "pt-BR". */
  code: string;
  /** Who translated it. */
  by?: string;
  /** English text → translation ("" = not translated yet). */
  texts: Record<string, string>;
}

const KEY = "zomello-language";
const PACKS_KEY = "zomello-language-packs";

const files = import.meta.glob<LanguagePack>(["./locales/*.json", "!./locales/en.json"], { import: "default" });
const builtIn = new Map(Object.entries(files).map(([path, load]) => [path.replace(/^.*\/|\.json$/g, ""), load]));

/** Month and day names. A language not listed here still works, with English ones. */
const DATES: Record<string, () => Promise<Locale>> = {
  ca: () => import("date-fns/locale/ca").then((m) => m.ca),
  cs: () => import("date-fns/locale/cs").then((m) => m.cs),
  da: () => import("date-fns/locale/da").then((m) => m.da),
  de: () => import("date-fns/locale/de").then((m) => m.de),
  es: () => import("date-fns/locale/es").then((m) => m.es),
  fi: () => import("date-fns/locale/fi").then((m) => m.fi),
  fr: () => import("date-fns/locale/fr").then((m) => m.fr),
  hr: () => import("date-fns/locale/hr").then((m) => m.hr),
  hu: () => import("date-fns/locale/hu").then((m) => m.hu),
  id: () => import("date-fns/locale/id").then((m) => m.id),
  it: () => import("date-fns/locale/it").then((m) => m.it),
  nb: () => import("date-fns/locale/nb").then((m) => m.nb),
  nl: () => import("date-fns/locale/nl").then((m) => m.nl),
  pl: () => import("date-fns/locale/pl").then((m) => m.pl),
  pt: () => import("date-fns/locale/pt").then((m) => m.pt),
  "pt-BR": () => import("date-fns/locale/pt-BR").then((m) => m.ptBR),
  ro: () => import("date-fns/locale/ro").then((m) => m.ro),
  sk: () => import("date-fns/locale/sk").then((m) => m.sk),
  sv: () => import("date-fns/locale/sv").then((m) => m.sv),
  tr: () => import("date-fns/locale/tr").then((m) => m.tr),
  uk: () => import("date-fns/locale/uk").then((m) => m.uk),
  vi: () => import("date-fns/locale/vi").then((m) => m.vi),
};

const base = (code: string) => code.split("-")[0];

// ------------------------------------------------------------------ packs

const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();

/** A plural form's key is the English text plus "|few", "|many"… (see `tr`). */
const FORM = /\|(zero|one|two|few|many|other)$/;

/**
 * Reads a language file, keeping only usable texts. A translation that lost or changed a {placeholder}
 * would show wrong, so it's left out (and counted in `broken`).
 */
export function readPack(json: string): { pack: LanguagePack; broken: string[] } {
  let p: Partial<LanguagePack> | null;
  try {
    p = JSON.parse(json.replace(/^﻿/, ""));
  } catch {
    throw new Error(tr("That file can't be read. Check it for a missing quote or comma."));
  }
  if (!p || typeof p !== "object" || !p.texts || typeof p.texts !== "object") throw new Error(tr("That isn't a Zomello language file."));
  let code = "";
  try {
    code = Intl.getCanonicalLocales(String(p.code ?? "").trim())[0] ?? "";
  } catch {
    /* not a language code */
  }
  if (!code || code === "en") throw new Error(tr("The file needs its language's code, like \"es\" for Spanish, next to \"code\" at the top."));
  const texts: Record<string, string> = {};
  const broken: string[] = [];
  for (const [en, s] of Object.entries(p.texts)) {
    if (typeof s !== "string" || !s.trim()) continue;
    if (holes(en) === holes(s)) texts[en] = s;
    else broken.push(en);
  }
  const by = typeof p.by === "string" ? p.by.trim().slice(0, 80) : "";
  return { pack: { language: String(p.language || "").trim().slice(0, 60) || nameOf(code), code, ...(by && { by }), texts }, broken };
}

function readAdded(): LanguagePack[] {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(PACKS_KEY) ?? "[]");
    // Checked again like a new file: a damaged one is skipped, never in the way of opening Zomello.
    return (Array.isArray(list) ? list : []).flatMap((p) => {
      try {
        return [readPack(JSON.stringify(p)).pack];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** "it" → "Italiano" */
function nameOf(code: string): string {
  try {
    const n = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
    return n[0].toLocaleUpperCase(code) + n.slice(1);
  } catch {
    return code;
  }
}

export interface LanguageChoice {
  code: string;
  name: string;
  added: boolean;
}
export const languages = (): LanguageChoice[] => [
  { code: "en", name: "English", added: false },
  ...[
    ...[...builtIn.keys()].filter((c) => !added.some((p) => p.code === c)).map((code) => ({ code, name: nameOf(code), added: false })),
    ...added.map((p) => ({ code: p.code, name: p.language, added: true })),
  ].sort((a, b) => a.name.localeCompare(b.name)),
];

/** Adds a pack (or replaces the one for that language) and switches to it. */
export function addPack(pack: LanguagePack) {
  const next = [...added.filter((p) => p.code !== pack.code), pack];
  try {
    localStorage.setItem(PACKS_KEY, JSON.stringify(next));
  } catch {
    throw new Error(tr("There's no room to keep that language on this device."));
  }
  added = next;
  setLanguage(pack.code);
}

export function removePack(code: string) {
  added = added.filter((p) => p.code !== code);
  try {
    localStorage.setItem(PACKS_KEY, JSON.stringify(added));
  } catch {
    /* no storage */
  }
  setLanguage(builtIn.has(code) ? code : "system");
}

/**
 * A file to translate, with every text in Zomello: blank in English, or with what the current language
 * already has (to finish or correct it).
 */
export async function packToTranslate(): Promise<LanguagePack> {
  const all = (await import("./locales/en.json")).default.texts as Record<string, string>;
  const texts: Record<string, string> = {};
  for (const en of Object.keys(all)) texts[en] = dict[en] ?? "";
  for (const k of Object.keys(dict)) if (FORM.test(k) && k.replace(FORM, "") in all) texts[k] = dict[k];
  return { language: current?.language ?? "", code: current?.code ?? "", by: current?.by ?? "", texts };
}

// ------------------------------------------------------------------ the language in use

let lang = "en";
let current: LanguagePack | null = null;
let dict: Record<string, string> = {};
let dates: Locale | undefined;
let forms: Intl.PluralRules | null = null;

/** Language packs added on this device. One for a language that comes with Zomello is used instead of it. */
let added = readAdded();

/** The language picked in Settings ("system" = follow the device). */
export function languageSetting(): string {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (v && languages().some((l) => l.code === v)) return v;
  } catch {
    /* no storage */
  }
  return "system";
}

/** The first of the device's languages Zomello has: exactly ("pt-BR"), else the same language ("pt"). */
export function pickLanguage(wanted: readonly string[], have: string[]): string {
  for (const w of wanted) {
    const found =
      have.find((c) => c.toLowerCase() === w.toLowerCase()) ??
      have.find((c) => c === base(w).toLowerCase()) ??
      have.find((c) => base(c) === base(w).toLowerCase());
    if (found) return found;
  }
  return "en";
}

export function applyPack(pack: LanguagePack | null, locale?: Locale) {
  forms = pack ? new Intl.PluralRules(pack.code) : null;
  current = pack;
  lang = pack?.code ?? "en";
  dict = pack ? Object.assign(Object.create(null), pack.texts) : {};
  dates = locale;
  if (globalThis.document) document.documentElement.lang = lang;
}

/** The language "Same as this device" gives. */
function deviceLanguage(): string {
  const nav = globalThis.navigator;
  return pickLanguage(nav?.languages?.length ? nav.languages : [nav?.language ?? "en"], languages().map((l) => l.code));
}

const getPack = async (code: string) => added.find((p) => p.code === code) ?? (await builtIn.get(code)?.());

/** A text in the device's language, whatever language Zomello is in. */
export async function inDeviceLanguage(en: string): Promise<{ text: string; lang: string }> {
  const code = deviceLanguage();
  const text = code === "en" ? "" : (await getPack(code).catch(() => undefined))?.texts[en];
  return text ? { text, lang: code } : { text: en, lang: "en" };
}

/** Gets the language ready. If that goes wrong, Zomello opens in English. */
export async function loadLanguage(): Promise<void> {
  try {
    const setting = languageSetting();
    const code = setting !== "system" ? setting : deviceLanguage();
    if (code === "en") return;
    const pack = await getPack(code);
    if (!pack) return;
    const locale = await (DATES[code] ?? DATES[base(code)])?.().catch(() => undefined);
    applyPack(pack, locale);
  } catch (e) {
    console.error("Couldn't load the language", e);
  }
}

/** Saves the choice and reloads, so every text switches at once. */
export function setLanguage(v: string) {
  try {
    if (v === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {
    /* no storage */
  }
  location.reload();
}

// ------------------------------------------------------------------ texts

type Vars = Record<string, unknown>;

/** `deviceWord` ("phone", "tablet", "iPad") is a word in a sentence, so it is translated too. */
const value = (k: string, v: unknown) => (k === "deviceWord" && typeof v === "string" ? dict[v] || v : String(v ?? ""));

/**
 * The translation. Languages with more than one plural (Polish: 2 karty, 5 kart) can add them as
 * "{n} cards|few", "{n} cards|many"; the first number in the text decides. Others don't need to.
 */
function lookup(en: string, vars?: Vars, count?: number): string {
  if (forms) {
    const n = count ?? (vars && Object.values(vars).find((v) => typeof v === "number"));
    if (typeof n === "number") {
      const form = dict[`${en}|${forms.select(n)}`];
      if (form) return form;
    }
  }
  return dict[en] || en;
}

/** Translates an English text. `tr("Deleted “{title}”", { title })`. */
export function tr(en: string, vars?: Vars): string {
  const s = lookup(en, vars);
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? value(k, vars[k]) : m));
}

/** "1 card", "3 cards" */
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${lookup(n === 1 ? word : many, undefined, n)}`;

/** Like `tr`, for JSX: the values can be elements. */
export function trx(en: string, vars: Record<string, ReactNode>): ReactNode {
  const s = lookup(en, vars);
  const parts = s.split(/\{(\w+)\}/g);
  if (parts.length === 1) return s;
  return createElement(
    Fragment,
    null,
    ...parts.map((p, i) => (i % 2 ? createElement(Fragment, { key: i }, p in vars ? (p === "deviceWord" ? value(p, vars[p]) : vars[p]) : `{${p}}`) : p)),
  );
}

// ------------------------------------------------------------------ dates

/** Day before month for languages other than English ("4 dic" instead of "Dec 4"). */
function localPattern(p: string): string {
  if (base(lang) === "en") return p;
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
  return dfFormat(date, localPattern(pattern), { locale: dates });
}

/** date-fns `formatDistanceToNow` in the app's language. */
export function formatDistanceToNow(date: Date | number, opts?: { addSuffix?: boolean }): string {
  return dfDistance(date, { ...opts, locale: dates });
}
