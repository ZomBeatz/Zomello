import { useState } from "react";
import { create } from "zustand";
import { EyeOff, Megaphone, Pencil } from "lucide-react";
import { useStore } from "../store";
import { isServer, me, myLevel } from "../server";
import type { Board, ID } from "../types";
import { formatDistanceToNow, tr } from "../i18n";
import { Markdown } from "./Markdown";
import { AutoTextarea } from "./ui";

/**
 * A board's message: a few lines at the top of the board, in every view, that everyone on it sees ("Office closed
 * Friday"). People who may edit the board write it; the server and the computer keep it that way (it's part of
 * the board). Each device can hide it, until someone writes a new one. Not on a board's public link.
 */
export const NOTICE_MAX = 500;
const HIDDEN = "zomello-board-messages-hidden";

/** Messages hidden on this device: the board, and when the hidden message was written. */
function readHidden(): Record<ID, number> {
  try {
    const h = JSON.parse(localStorage.getItem(HIDDEN) ?? "{}");
    return h && typeof h === "object" ? h : {};
  } catch {
    return {};
  }
}
const useNotice = create<{ editing: ID | null; hidden: Record<ID, number> }>(() => ({ editing: null, hidden: readHidden() }));

function setHidden(boardId: ID, at: number | null) {
  const { [boardId]: _, ...rest } = useNotice.getState().hidden;
  const hidden = at === null ? rest : { ...rest, [boardId]: at };
  useNotice.setState({ hidden });
  localStorage.setItem(HIDDEN, JSON.stringify(hidden));
}

/** You may write on this board: yours, or shared with you to edit. */
export function mayEditBoard(board: Board): boolean {
  const person = useStore.getState().data.person;
  const level = person ? board.share?.[person] : isServer ? myLevel(board) : undefined;
  return !level || level === "edit";
}

/** Imported and hand-edited files can hold anything here. */
const noticeOf = (board: Board) => (typeof board.notice?.text === "string" && board.notice.text.trim() ? board.notice : null);

/** Opens the box to write or change it (the board's menus). */
export function editNotice(boardId: ID) {
  useStore.getState().navigate({ page: "board", boardId });
  useNotice.setState({ editing: boardId });
}

/** The board menus' line for it: write, edit, or show it again after hiding it. Nothing for people who can't. */
export function noticeMenu(board: Board): { label: string; run: () => void }[] {
  const notice = noticeOf(board);
  const hidden = !!notice && useNotice.getState().hidden[board.id] === notice.at;
  return [
    ...(hidden
      ? [{ label: tr("Show the board message"), run: () => (setHidden(board.id, null), useStore.getState().navigate({ page: "board", boardId: board.id })) }]
      : []),
    ...(mayEditBoard(board) ? [{ label: notice ? tr("Edit the board message…") : tr("Add a board message…"), run: () => editNotice(board.id) }] : []),
  ];
}

export function BoardNotice({ board }: { board: Board }) {
  const editing = useNotice((s) => s.editing === board.id);
  const hidden = useNotice((s) => s.hidden[board.id]);
  const notice = noticeOf(board);
  const mayEdit = mayEditBoard(board);
  if (editing && mayEdit) return <NoticeEditor key={board.id} board={board} text={notice?.text ?? ""} />;
  if (!notice || hidden === notice.at) return null;
  const by = typeof notice.by === "string" ? notice.by : "";
  const ago = !Number.isNaN(new Date(notice.at).getTime()) ? formatDistanceToNow(notice.at, { addSuffix: true }) : "";
  return (
    <section className="board-notice" aria-label={tr("Board message")}>
      <Megaphone size={16} className="board-notice-icon" aria-hidden="true" />
      <div className="grow board-notice-body">
        <Markdown text={notice.text.slice(0, NOTICE_MAX)} />
        {(by || ago) && <small className="muted">{[by, ago].filter(Boolean).join(" · ")}</small>}
      </div>
      {mayEdit && (
        <button className="icon-btn" title={tr("Edit the board message")} aria-label={tr("Edit the board message")} onClick={() => useNotice.setState({ editing: board.id })}>
          <Pencil size={14} />
        </button>
      )}
      <button
        className="icon-btn"
        title={tr("Hide it on this device")}
        aria-label={tr("Hide it on this device")}
        onClick={() => {
          setHidden(board.id, notice.at);
          useStore.getState().toast(tr("Hidden on this device until there's a new message. The board's ⋯ menu shows it again."), {
            key: "notice",
            action: { label: tr("Show it"), run: () => setHidden(board.id, null) },
          });
        }}
      >
        <EyeOff size={15} />
      </button>
    </section>
  );
}

function NoticeEditor({ board, text: was }: { board: Board; text: string }) {
  const [text, setText] = useState(was);
  const close = () => useNotice.setState({ editing: null });
  const save = (value: string) => {
    const next = value.trim();
    if (next !== was.trim()) {
      const st = useStore.getState();
      const by = isServer && me ? me.displayName : st.data.settings.me || "";
      st.updateBoard(board.id, { notice: next ? { text: next, at: Date.now(), ...(by ? { by } : {}) } : null });
    }
    close();
  };
  return (
    <section className="board-notice editing" aria-label={tr("Board message")}>
      <Megaphone size={16} className="board-notice-icon" aria-hidden="true" />
      <div className="grow board-notice-body">
        <AutoTextarea
          autoFocus
          rows={2}
          maxLength={NOTICE_MAX}
          value={text}
          aria-label={tr("Board message")}
          placeholder={tr("A message for everyone on this board, for example: Office closed on Friday.")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(text);
          }}
        />
        <div className="row gap-sm wrap">
          <button className="btn sm primary" disabled={!text.trim()} onClick={() => save(text)}>
            {tr("Save")}
          </button>
          <button className="btn sm ghost" onClick={close}>
            {tr("Cancel")}
          </button>
          {was && (
            <button className="btn sm ghost danger" onClick={() => save("")}>
              {tr("Remove")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
