import type { Card, ID } from "./types";
import { applyReply, exportMarkdown, parseReply, PROGRESS_EN, type AiCard } from "./ai";
import { PRIORITIES, PROGRESS } from "./utils";
import { inTauri } from "./storage";
import { useStore } from "./store";
import { copyText } from "./clipboard";
import { tr } from "./i18n";

/**
 * Copying cards and pasting them into any board, on any device: the copy is readable Markdown (the
 * same as the AI export), and "Paste cards" reads it back with labels, dates, checklists and people.
 * A plain list from anywhere (notes, an email) works too: each line becomes a card.
 */

/**
 * The cards last copied (or cut) in this window. Pasting the same text back here brings the real cards
 * (notes, files, time and all); anywhere else, the text still pastes as new cards.
 */
let held: { ids: ID[]; cut: boolean; text: string } | null = null;
const sameText = (a: string, b: string) => a.replace(/\r\n/g, "\n").trim() === b.replace(/\r\n/g, "\n").trim();

/** Copy cards as text that "Paste cards" (here or on another device) turns back into cards. */
export function copyCards(boardId: ID, cards: Card[], heading: string, cut = false) {
  if (!cards.length) return useStore.getState().toast(tr("No cards to copy"));
  const n = cards.length;
  const text = exportMarkdown(boardId, cards, { heading, notes: false });
  held = { ids: cards.map((c) => c.id), cut, text };
  const keys = inTauri || !("ontouchstart" in window) ? "desktop" : "touch";
  void copyText(
    text,
    cut
      ? n === 1
        ? tr("Cut 1 card. Paste it on any board to move it there.")
        : tr("Cut {n} cards. Paste them on any board to move them there.", { n })
      : keys === "desktop"
        ? n === 1
          ? tr("Copied 1 card. Press Ctrl+V on any board to paste it.")
          : tr("Copied {n} cards. Press Ctrl+V on any board to paste them.", { n })
        : n === 1
          ? tr("Copied 1 card. Use Paste cards in any board to add it.")
          : tr("Copied {n} cards. Use Paste cards in any board to add them.", { n }),
  );
}

/** Ctrl+C / Ctrl+X: the selected cards, else the one under the mouse. Returns false when there's nothing to copy. */
export function copyPicked(hovered: ID | null, cut: boolean): boolean {
  const st = useStore.getState();
  const ids = st.selected.length ? st.selected : hovered ? [hovered] : [];
  const cards = ids.map((id) => st.data.cards[id]).filter((c): c is Card => !!c && !c.archived);
  if (!cards.length) return false;
  const boardId = cards[0].boardId;
  copyCards(boardId, cards, cards.length === 1 ? cards[0].title : st.data.boards[boardId]?.title ?? "", cut);
  return true;
}

/**
 * Paste the held cards into a bucket when `text` is what was copied in this window. Returns how many
 * cards arrived, or null when the text is something else (then it's read as text instead).
 */
export function pasteHeld(text: string, listId: ID): number | null {
  if (!held || !sameText(text, held.text)) return null;
  const st = useStore.getState();
  const ids = held.ids.filter((id) => st.data.cards[id]);
  if (!ids.length) return null;
  const list = st.data.lists[listId];
  if (held.cut) {
    moveCardsTo(ids, list.boardId, listId);
    // A cut pastes once; after that the text pastes as copies.
    held = { ...held, cut: false };
  } else copyCardsTo(ids, list.boardId, listId);
  return ids.length;
}

/** Move cards to a bucket on any board (one undo step). */
export function moveCardsTo(ids: ID[], boardId: ID, listId: ID) {
  const st = useStore.getState();
  for (const id of ids) {
    const c = useStore.getState().data.cards[id];
    if (!c) continue;
    if (c.boardId === boardId) st.moveCardToList(id, listId);
    else st.moveCardToBoard(id, boardId, listId);
  }
}

/** Copy cards into a bucket on any board (one undo step). Copies on another board keep their titles. Returns the copies. */
export function copyCardsTo(ids: ID[], boardId: ID, listId: ID): ID[] {
  const st = useStore.getState();
  const copies: ID[] = [];
  for (const id of ids) {
    const c = useStore.getState().data.cards[id];
    if (!c) continue;
    const copy = st.duplicateCard(id);
    if (c.boardId !== boardId) {
      st.updateCard(copy, { title: c.title });
      st.moveCardToBoard(copy, boardId, listId);
    } else st.moveCardToList(copy, listId);
    copies.push(copy);
  }
  return copies;
}

/** The clipboard's text, if this device lets us read it (otherwise the person pastes it in). */
export async function readClipboard(): Promise<string> {
  try {
    if (inTauri) {
      const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
      return (await readText()) ?? "";
    }
    return (await navigator.clipboard?.readText()) ?? "";
  } catch {
    return "";
  }
}

const progressByName = new Map(PROGRESS.map((p) => [PROGRESS_EN[p.id].toLowerCase(), p.id]));
const priorityByName = new Map(PRIORITIES.map((p) => [p.id.toLowerCase(), p.id]));

/** Cards copied from Zomello ("### Title" headings with a details line under each). */
function parseCopiedCards(text: string): AiCard[] {
  const cards: AiCard[] = [];
  let card: AiCard | null = null;
  let part: "desc" | "checklist" | "skip" = "desc";
  let desc: string[] = [];
  const finish = () => {
    if (card) card.description = desc.join("\n").trim() || undefined;
    desc = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(/^###\s+(?:\d+\.\s+)?(.+)$/);
    if (head) {
      finish();
      card = { title: head[1].trim() };
      cards.push(card);
      part = "desc";
      continue;
    }
    if (!card) continue;
    if (/^#{1,2}\s/.test(line)) {
      // A bucket heading (or the end of the cards in a work order).
      finish();
      card = null;
      continue;
    }
    const meta = line.match(/^_(.+)_$/);
    if (meta && !card.labels && desc.length === 0) {
      for (const bit of meta[1].split(" · ")) {
        const b = bit.trim();
        const kv = b.match(/^(priority|labels|assigned):\s*(.*)$/i) ?? b.match(/^(start|due|estimate)\s+(.*)$/i);
        const v = kv?.[2].trim() ?? "";
        const key = kv?.[1].toLowerCase();
        if (progressByName.has(b.toLowerCase())) card.progress = progressByName.get(b.toLowerCase());
        else if (key === "priority") card.priority = priorityByName.get(v.toLowerCase());
        else if (key === "start") card.start = v;
        else if (key === "due") card.due = v;
        else if (key === "labels") card.labels = v.split(/,\s*/).filter(Boolean);
        else if (key === "assigned") card.assignees = v.split(/,\s*/).filter(Boolean);
        else if (key === "estimate") card.estimate = v;
      }
      card.labels ??= [];
      continue;
    }
    if (line === "Checklist:") {
      part = "checklist";
      continue;
    }
    if (line === "Notes:" || line.startsWith("Links: ")) {
      part = "skip";
      continue;
    }
    if (part === "checklist") {
      const item = line.match(/^- \[([ xX])\]\s+(.+)$/);
      if (item) (card.checklist ??= []).push({ text: item[2], done: item[1] !== " " });
      continue;
    }
    if (part === "skip") continue;
    const field = line.match(/^- \*\*(.+?):\*\*\s+(.+)$/);
    if (field) {
      // Custom fields come back by name; sub-task and link lines only made sense on the old board.
      if (!/^(Sub-task of|Blocks|Blocked by|Related to)$/.test(field[1])) (card.fields ??= {})[field[1]] = field[2];
      continue;
    }
    desc.push(line);
  }
  finish();
  return cards;
}

/** Cards in pasted text: copied from Zomello, an AI reply, or a plain list. */
export function parsePastedCards(text: string): AiCard[] {
  if (/^###\s/m.test(text)) {
    const copied = parseCopiedCards(text);
    if (copied.length) return copied;
  }
  const reply = parseReply(text);
  if (reply.cards?.length) return reply.cards;
  if (reply.board) return reply.board.buckets.flatMap((b) => b.cards ?? []);
  throw new Error(tr("There are no cards in that text."));
}

/** Add pasted cards to a bucket. Returns how many cards were made. */
export function pasteCards(cards: AiCard[], boardId: ID, listId: ID): number {
  return applyReply({ cards }, { boardId, listId }).created;
}
