import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Kanban, SquareCheck } from "lucide-react";
import { useStore } from "../store";
import { isServer, me } from "../server";
import { addPick, pickedRanges, type Picks } from "../refs";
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
  const pills = usePills(box, value, picks, !!boardId);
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

  // Where the cursor goes once the picked name is in the text.
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (caret.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  const list = at && boardId ? choices(at.sign, at.query, boardId) : [];
  const pick = (c: Choice) => {
    if (!box.current || !at) return;
    const text = addPick(picks, c.label, c.token);
    // What was typed ("@sa") becomes the name.
    const end = at.start + 1 + at.query.length;
    setValue(`${value.slice(0, at.start)}${text} ${value.slice(end).replace(/^ /, "")}`);
    setAt(null);
    caret.current = at.start + text.length + 1;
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
  const menu = (
    <>
      {pills}
      {list.length > 0 && (
        <ul className="ref-menu" role="listbox" aria-label={at!.sign === "@" ? tr("People") : tr("Cards and boards")}>
          {list.map((c, i) => (
            <li key={c.token} role="option" aria-selected={i === index} className={i === index ? "active" : ""} onMouseDown={(e) => (e.preventDefault(), pick(c))} onMouseEnter={() => setIndex(i)}>
              {c.icon}
              <span className="grow ellipsis">{c.label.slice(1)}</span>
              {c.hint && <span className="muted small ellipsis">{c.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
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

/** What the layer copies from the text box, so its words land in the same places. */
const SAME = [
  "font-family", "font-size", "font-weight", "font-style", "font-variant", "font-stretch", "font-feature-settings", "line-height", "letter-spacing", "word-spacing",
  "text-transform", "text-indent", "tab-size", "text-align", "direction", "white-space", "overflow-wrap", "word-break", "box-sizing",
  "padding-top", "padding-left", "padding-bottom", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
];

/**
 * Picked people, cards and boards read as one bubble each while typing, like in the sent message. A text box
 * can't color part of its text, so a see-through layer on top draws the bubbles. Each one is kept whole:
 * Backspace or Delete next to it removes all of it, and the cursor doesn't stop inside it.
 */
function usePills(box: React.RefObject<HTMLTextAreaElement | null>, value: string, picks: Picks, on: boolean) {
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef(picks);
  latest.current = picks;
  const ranges = on ? pickedRanges(value, picks) : [];

  // Over the text box, the same size, scrolled the same. This measures and copies styles, so it runs when the box
  // appears or changes size, not on every key press (that made typing lag on phones).
  const place = () => {
    const el = box.current;
    const lay = layer.current;
    const parent = lay?.offsetParent as HTMLElement | null;
    if (!el || !lay || !parent) return;
    let x = 0;
    let y = 0;
    for (let n: HTMLElement | null = el; n && n !== parent; n = n.offsetParent as HTMLElement | null) {
      x += n.offsetLeft;
      y += n.offsetTop;
      const up = n.offsetParent as HTMLElement | null;
      if (up && up !== parent) (x += up.clientLeft), (y += up.clientTop);
    }
    const cs = getComputedStyle(el);
    for (const k of SAME) lay.style.setProperty(k, cs.getPropertyValue(k));
    // Room for the text box's scrollbar, when it has one.
    const bar = el.offsetWidth - el.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    Object.assign(lay.style, { left: `${x}px`, top: `${y}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`, paddingRight: `${parseFloat(cs.paddingRight) + bar}px` });
    lay.scrollTop = el.scrollTop;
  };
  const placeNow = useRef(place);
  placeNow.current = place;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(place, [on]);
  // Each key press: only keep the bubbles scrolled with the text.
  useLayoutEffect(() => {
    if (layer.current && box.current) layer.current.scrollTop = box.current.scrollTop;
  });

  useEffect(() => {
    const el = box.current;
    if (!el || !on) return;
    const sync = () => placeNow.current();
    const seen = new ResizeObserver(sync);
    seen.observe(el);
    if (el.parentElement) seen.observe(el.parentElement);
    let dir = 0;
    const key = (e: KeyboardEvent) => void (dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0);
    const point = () => void (dir = 0);
    // While a phone keyboard is in the middle of a word, leave the cursor alone (moving it then makes Android
    // keyboards stutter or lose letters).
    let composing = false;
    const compStart = () => void (composing = true);
    const compEnd = () => void (composing = false);
    // The cursor landed inside a bubble: to the end it was heading for (a click: the nearer end).
    const snap = () => {
      if (composing || document.activeElement !== el || el.selectionStart !== el.selectionEnd) return;
      const p = el.selectionStart;
      const r = pickedRanges(el.value, latest.current).find((x) => x.start < p && p < x.end);
      if (!r) return;
      const to = dir > 0 ? r.end : dir < 0 ? r.start : p - r.start < r.end - p ? r.start : r.end;
      el.setSelectionRange(to, to);
    };
    // Deleting next to a bubble deletes the whole bubble (one step to undo).
    const before = (e: InputEvent) => {
      const back = e.inputType === "deleteContentBackward" || e.inputType === "deleteWordBackward";
      const forward = e.inputType === "deleteContentForward" || e.inputType === "deleteWordForward";
      if ((!back && !forward) || e.isComposing || composing || el.selectionStart !== el.selectionEnd) return;
      const p = el.selectionStart;
      const r = pickedRanges(el.value, latest.current).find((x) => (back ? x.end === p : x.start === p));
      if (!r) return;
      e.preventDefault();
      el.setSelectionRange(r.start, r.end);
      if (!document.execCommand("delete")) {
        el.setRangeText("", r.start, r.end, "end");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    el.addEventListener("scroll", sync);
    el.addEventListener("keydown", key);
    el.addEventListener("pointerdown", point);
    el.addEventListener("keyup", snap);
    el.addEventListener("pointerup", snap);
    el.addEventListener("selectionchange", snap);
    document.addEventListener("selectionchange", snap);
    el.addEventListener("beforeinput", before);
    el.addEventListener("compositionstart", compStart);
    el.addEventListener("compositionend", compEnd);
    return () => {
      el.removeEventListener("compositionstart", compStart);
      el.removeEventListener("compositionend", compEnd);
      seen.disconnect();
      el.removeEventListener("scroll", sync);
      el.removeEventListener("keydown", key);
      el.removeEventListener("pointerdown", point);
      el.removeEventListener("keyup", snap);
      el.removeEventListener("pointerup", snap);
      el.removeEventListener("selectionchange", snap);
      document.removeEventListener("selectionchange", snap);
      el.removeEventListener("beforeinput", before);
    };
  }, [on]);

  if (!on) return null;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const r of ranges) {
    parts.push(value.slice(at, r.start), <mark key={r.start} className="ref-pill">{r.label}</mark>);
    at = r.end;
  }
  // A last empty line still counts.
  parts.push(`${value.slice(at)}\u200b`);
  return (
    <div ref={layer} className="ref-layer" aria-hidden>
      {parts}
    </div>
  );
}
