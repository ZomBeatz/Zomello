import { useEffect, useRef, useState } from "react";
import { Kanban, SquareCheck } from "lucide-react";
import { useStore } from "../store";
import { isServer, me } from "../server";
import { addPick, type Picks } from "../refs";
import type { ID } from "../types";
import { Avatar } from "./ui";
import { tr } from "../i18n";

interface Choice {
  label: string;
  token: string;
  hint?: string;
  icon: React.ReactNode;
}

/** What "@sa" or "#pai" could mean on this board: people, then cards (this board's first) and boards. */
function choices(sign: string, query: string, boardId: ID): Choice[] {
  const { data } = useStore.getState();
  const q = query.toLowerCase();
  const hit = (s: string) => s.toLowerCase().includes(q);
  if (sign === "@") {
    const people = isServer
      ? (data.boards[boardId]?.members ?? []).filter((m) => m.userId !== me?.id).map((m) => ({ name: m.displayName, token: `@[user:${m.userId}]` }))
      : data.settings.people.map((name) => ({ name, token: `@[name:${name.replace(/[\]\n]/g, "")}]` }));
    return people.filter((p) => hit(p.name)).slice(0, 8).map((p) => ({ label: `@${p.name}`, token: p.token, icon: <Avatar name={p.name} size={18} /> }));
  }
  const starts = (t: string) => (t.toLowerCase().startsWith(q) ? 0 : 1);
  const cards = Object.values(data.cards)
    .filter((c) => !c.archived && c.title && hit(c.title) && data.boards[c.boardId])
    .sort((a, b) => Number(b.boardId === boardId) - Number(a.boardId === boardId) || starts(a.title) - starts(b.title) || b.updatedAt - a.updatedAt)
    .slice(0, 7)
    .map((c) => ({ label: `#${c.title}`, token: `#[card:${c.id}]`, hint: data.boards[c.boardId].title, icon: <SquareCheck size={15} /> }));
  const boards = Object.values(data.boards)
    .filter((b) => !b.archived && hit(b.title))
    .slice(0, 3)
    .map((b) => ({ label: `#${b.title}`, token: `#[board:${b.id}]`, hint: tr("Board"), icon: <Kanban size={15} /> }));
  return [...cards, ...boards];
}

/**
 * Typing @ or # in a text box offers people, cards and boards. Give it the box; call `onKey` first from
 * the box's onKeyDown (true = the picker used the key).
 */
export function useRefPicker(box: React.RefObject<HTMLTextAreaElement | null>, value: string, setValue: (v: string) => void, picks: Picks, boardId: ID | undefined) {
  const [at, setAt] = useState<{ start: number; sign: string; query: string } | null>(null);
  const [index, setIndex] = useState(0);
  const dismissed = useRef(-1);

  const look = () => {
    const el = box.current;
    if (!el || !boardId || document.activeElement !== el) return setAt(null);
    const before = el.value.slice(0, el.selectionStart);
    const m = /(?:^|[\s(])([@#])([^\s@#][^@#\n]{0,30})?$/.exec(before);
    const start = m ? before.length - (m[2]?.length ?? 0) - 1 : -1;
    // A name already picked isn't being typed any more; "# " starts a heading.
    if (!m || start === dismissed.current || [...picks.keys()].some((k) => before.slice(start).startsWith(k))) return setAt(null);
    setAt({ start, sign: m[1], query: m[2] ?? "" });
    setIndex(0);
  };
  useEffect(look, [value, boardId]);

  useEffect(() => void (value || (dismissed.current = -1)), [value]);

  const list = at && boardId ? choices(at.sign, at.query, boardId) : [];
  const pick = (c: Choice) => {
    const el = box.current;
    if (!el || !at) return;
    const text = addPick(picks, c.label, c.token);
    const end = el.selectionStart;
    setValue(`${value.slice(0, at.start)}${text} ${value.slice(end)}`);
    setAt(null);
    const pos = at.start + text.length + 1;
    requestAnimationFrame(() => (el.focus(), el.setSelectionRange(pos, pos)));
  };
  const onKey = (e: React.KeyboardEvent): boolean => {
    if (!list.length || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
    else if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") pick(list[Math.min(index, list.length - 1)]);
    else if (e.key === "Escape") {
      dismissed.current = at!.start;
      setAt(null);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    return true;
  };
  const menu = list.length > 0 && (
    <ul className="ref-menu" role="listbox" aria-label={at!.sign === "@" ? tr("People") : tr("Cards and boards")}>
      {list.map((c, i) => (
        <li key={c.token} role="option" aria-selected={i === index} className={i === index ? "active" : ""} onMouseDown={(e) => (e.preventDefault(), pick(c))} onMouseEnter={() => setIndex(i)}>
          {c.icon}
          <span className="grow ellipsis">{c.label.slice(1)}</span>
          {c.hint && <span className="muted small ellipsis">{c.hint}</span>}
        </li>
      ))}
    </ul>
  );
  /** Pasting a card's address (the one in the browser's address bar) links the card. */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): boolean => {
    const text = e.clipboardData.getData("text/plain").trim();
    const id = text.startsWith(location.origin) ? /#\/[^\s]*\/card\/([^/\s]+)$/.exec(text)?.[1] : undefined;
    const card = id ? useStore.getState().data.cards[id] : undefined;
    if (!card || !boardId) return false;
    e.preventDefault();
    const { selectionStart: s, selectionEnd: end } = e.currentTarget;
    setValue(`${value.slice(0, s)}${addPick(picks, `#${card.title}`, `#[card:${card.id}]`)} ${value.slice(end)}`);
    return true;
  };
  return { menu, onKey, onPaste, close: () => setAt(null) };
}
