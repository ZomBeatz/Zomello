import { useStore } from "./store";
import { me } from "./server";
import type { ID } from "./types";
import { tr } from "./i18n";

/**
 * People, cards and boards named in comments and chat. The text keeps `@[user:id]` (or `@[name:Sam]` away
 * from a server), `#[card:id]` and `#[board:id]`; names are filled in from what this person can see, so a
 * link never shows the title of something they can't open.
 */
const REF = /([@#])\[(user|name|card|board):([^\]\n]+)\]/g;
export type RefKind = "user" | "name" | "card" | "board";

/** What a reference reads as, e.g. "@Sam" or "#Buy paint". */
export function refLabel(kind: RefKind, id: string): { text: string; known: boolean } {
  const { data } = useStore.getState();
  if (kind === "name") return { text: `@${id}`, known: true };
  if (kind === "user") {
    for (const b of Object.values(data.boards)) {
      const m = b.members?.find((x) => x.userId === id);
      if (m) return { text: `@${m.displayName}`, known: true };
    }
    return { text: tr("@someone"), known: false };
  }
  const title = kind === "card" ? data.cards[id]?.title : data.boards[id]?.title;
  if (title === undefined) return { text: kind === "card" ? tr("#Private card") : tr("#Private board"), known: false };
  return { text: `#${title || tr("Untitled")}`, known: true };
}

/** Plain text, with names filled in. */
export const refText = (text: string) => text.replace(REF, (_, _s, kind: RefKind, id: string) => refLabel(kind, id).text);

/** The cards mentioned in a text (each once). */
export const refCards = (text: string): ID[] => [...new Set([...text.matchAll(REF)].filter((m) => m[2] === "card").map((m) => m[3]))];

/** Markdown with each reference as a link the Markdown view opens inside Zomello (#zref-card-id). */
export const refMarkdown = (text: string) =>
  text.includes("[") ? text.replace(REF, (_, _s, kind: RefKind, id: string) => `[${refLabel(kind, id).text.replace(/[\\`*_{}[\]()<>#+\-.!|~&]/g, "\\$&")}](#zref-${kind}-${encodeURIComponent(id).replace(/[()]/g, "")})`) : text;

/** The links that name whoever is using Zomello: their account on a server, else their name in Settings > People. */
export function mentionsOfMe(): string[] {
  const name = useStore.getState().data.settings.me;
  return [me && `#zref-user-${encodeURIComponent(me.id)}`, name && `#zref-name-${encodeURIComponent(name).replace(/[()]/g, "")}`].filter((x): x is string => !!x);
}

/** Does a text name whoever is using Zomello? */
export function namesMe(text: string): boolean {
  const name = useStore.getState().data.settings.me;
  return (!!me && text.includes(`@[user:${me.id}]`)) || (!me && !!name && text.includes(`@[name:${name.replace(/[\]\n]/g, "")}]`));
}

/** Open what a #zref- link points at. */
export function openRef(href: string): boolean {
  const m = /^#zref-(card|board|user|name)-(.+)$/.exec(href);
  if (!m) return false;
  const st = useStore.getState();
  const id = decodeURIComponent(m[2]);
  if (m[1] === "card" && st.data.cards[id]) st.openCard(id);
  if (m[1] === "board" && st.data.boards[id]) st.navigate({ page: "board", boardId: id });
  return true;
}

/** While typing, "@Sam" stands for its reference; this remembers which. */
export type Picks = Map<string, string>;

const WORD = /[\p{L}\p{N}_]/u;

/** Where the picked names are in a text, as whole names ("@Sam" isn't in "@Samuel" or "pat@Sam"). */
export function pickedRanges(text: string, picks: Picks): { start: number; end: number; label: string }[] {
  const shown = [...picks.keys()].filter((k) => text.includes(k)).sort((a, b) => b.length - a.length);
  if (!shown.length) return [];
  const any = new RegExp(shown.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  const out: { start: number; end: number; label: string }[] = [];
  for (const m of text.matchAll(any)) {
    const start = m.index, end = start + m[0].length;
    if (!WORD.test(text[start - 1] ?? "") && !WORD.test(text[end] ?? "")) out.push({ start, end, label: m[0] });
  }
  return out;
}

/** What was typed, with each picked name turned into its reference. */
export function encodeRefs(text: string, picks: Picks): string {
  let out = "";
  let at = 0;
  for (const r of pickedRanges(text, picks)) {
    out += text.slice(at, r.start) + picks.get(r.label)!;
    at = r.end;
  }
  return out + text.slice(at);
}

/** The other way around, for editing. */
export function decodeRefs(text: string, picks: Picks): string {
  return text.replace(REF, (token: string, _s, kind: RefKind, id: string) => {
    const l = refLabel(kind, id);
    return l.known ? addPick(picks, l.text, token) : token;
  });
}

/** Remember a pick. Two cards with the same title stay apart: the second reads "#Title (2)". */
export function addPick(picks: Picks, label: string, token: string): string {
  let text = label;
  for (let n = 2; picks.has(text) && picks.get(text) !== token; n++) text = `${label} (${n})`;
  picks.set(text, token);
  return text;
}
