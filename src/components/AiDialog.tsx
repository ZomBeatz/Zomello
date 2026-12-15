import { useEffect, useMemo, useRef, useState } from "react";

import { AlertTriangle, Bot, ChevronDown, ChevronRight, ClipboardCopy, ClipboardPaste, Download, Wand2, X } from "lucide-react";
import { useStore, type AiDialogState } from "../store";
import type { Card, ID } from "../types";
import { byOrder, matchesFilter, plural } from "../utils";
import { exportFile } from "../storage";
import { AI_TASKS, applyReply, buildPrompt, parseReply, promptNewBoard, summarizeReply, type AiReply, type AiTask } from "../ai";
import { readClipboard } from "../cardClipboard";
import { copyText } from "../clipboard";
import { Modal } from "./ui";
import { tr, trx, format } from "../i18n";

type Scope = "board" | "list" | "filtered" | "cards";

/** Options people set once and expect to stay (kept on this device). */
const OPTIONS_KEY = "zomello-ai-options";
function savedOptions(): { noDates: boolean; onlyLabels: boolean; done: boolean } {
  try {
    return { noDates: false, onlyLabels: false, done: false, ...JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") };
  } catch {
    return { noDates: false, onlyLabels: false, done: false };
  }
}

/**
 * Ask AI: one page, top to bottom. Pick what the AI should do and which cards, copy the text into any
 * assistant, then paste its answer underneath and apply it. Zomello itself never talks to an AI.
 */
export function AiDialog({ init }: { init: AiDialogState }) {
  const close = () => useStore.getState().setOverlay({ aiDialog: null });
  const data = useStore((s) => s.data);
  const boards = useMemo(() => Object.values(data.boards).filter((b) => !b.archived).sort(byOrder), [data.boards]);

  const [task, setTask] = useState<AiTask>(
    init.task ?? (init.mode === "board" || !init.boardId ? "newBoard" : init.cardIds?.length ? "tidy" : init.tab === "export" ? "tidy" : "add"),
  );
  const [boardId, setBoardId] = useState<ID | undefined>(init.boardId ?? boards[0]?.id);
  const lists = useMemo(
    () => Object.values(data.lists).filter((l) => l.boardId === boardId && !l.archived).sort(byOrder),
    [data.lists, boardId],
  );
  const [scope, setScope] = useState<Scope>(init.cardIds?.length ? "cards" : init.listId ? "list" : "board");
  const [listId, setListId] = useState<ID | undefined>(init.listId);
  const effList = lists.some((l) => l.id === listId) ? listId : lists[0]?.id;
  const [request, setRequest] = useState("");
  const [opts, setOpts] = useState(savedOptions);
  const setOpt = (k: keyof typeof opts, v: boolean) => {
    const next = { ...opts, [k]: v };
    setOpts(next);
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(next));
    } catch {
      /* private mode: just for this time */
    }
  };
  const [showText, setShowText] = useState(false);
  const [copied, setCopied] = useState(!!init.reply);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  const newBoard = task === "newBoard";
  const info = AI_TASKS.find((t) => t.id === task)!;
  const filter = boardId ? data.ui[boardId]?.filter : undefined;

  const cards = useMemo((): Card[] => {
    if (!boardId || newBoard) return [];
    const live = new Set(lists.map((l) => l.id));
    let all = Object.values(data.cards).filter((c) => c.boardId === boardId && !c.archived && live.has(c.listId));
    if (scope === "cards") all = all.filter((c) => init.cardIds?.includes(c.id));
    else if (scope === "list") all = all.filter((c) => c.listId === effList);
    else if (scope === "filtered" && filter) all = all.filter((c) => matchesFilter(c, filter, data.cards));
    // Finished cards are left out unless asked for, except when they were picked by hand.
    return opts.done || scope === "cards" ? all : all.filter((c) => c.progress !== "completed");
  }, [data, boardId, lists, scope, effList, filter, init.cardIds, opts.done, newBoard]);

  const scopeName =
    scope === "list"
      ? tr("Bucket: {n}", { n: data.lists[effList ?? ""]?.title ?? "" })
      : scope === "cards"
        ? cards.length === 1
          ? tr("Card: {title}", { title: cards[0].title })
          : plural(cards.length, "card")
        : `${data.boards[boardId ?? ""]?.title ?? ""}${scope === "filtered" ? tr(" (filtered)") : ""}`;

  const prompt = useMemo(() => {
    if (newBoard) return promptNewBoard(request, { noDates: opts.noDates });
    if (!boardId) return "";
    return buildPrompt({
      task,
      boardId,
      cards,
      request,
      scope: scopeName,
      listId: scope === "list" ? effList : lists[0]?.id,
      options: { noDates: opts.noDates, onlyLabels: opts.onlyLabels },
    });
  }, [newBoard, task, boardId, cards, request, scopeName, scope, effList, lists, opts.noDates, opts.onlyLabels]);

  const copy = async () => {
    await copyText(prompt, info.replies ? tr("Copied. Paste it into your AI, then paste its answer below.") : tr("Copied. Paste it into your AI."));
    setCopied(true);
    if (info.replies) requestAnimationFrame(() => replyRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  return (
    <Modal onClose={close} width={760} className="ai-dialog">
      <header className="customize-head">
        <h2>
          <Bot size={20} />{" "}{tr("Ask AI")}
        </h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        <section className="ai-step">
          <h3><span className="ai-num">1</span>{tr("What should the AI do?")}</h3>
          <div className="ai-tasks" role="radiogroup" aria-label={tr("What should the AI do?")}>
            {AI_TASKS.map((t) => (
              <button
                key={t.id}
                role="radio"
                aria-checked={task === t.id}
                className={`ai-task ${task === t.id ? "active" : ""}`}
                disabled={t.id !== "newBoard" && !boards.length}
                onClick={() => setTask(t.id)}
              >
                <b>{t.name}</b>
                <span>{t.hint}</span>
              </button>
            ))}
          </div>
          <textarea
            className="ai-request"
            rows={3}
            aria-label={tr("Tell the AI what you need")}
            placeholder={info.placeholder}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
          />
          {!newBoard && (
            <div className="row gap wrap">
              <label className="field grow">
                <span className="cf-name">{tr("Board")}</span>
                <select
                  value={boardId}
                  onChange={(e) => {
                    setBoardId(e.target.value);
                    if (scope === "cards") setScope("board");
                  }}
                >
                  {boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field grow">
                <span className="cf-name">{tr("Cards to include")}</span>
                <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
                  <option value="board">{tr("The whole board")}</option>
                  <option value="list">{tr("One bucket")}</option>
                  {filter && <option value="filtered">{tr("Cards matching the board's current filter")}</option>}
                  {init.cardIds?.length && boardId === init.boardId ? (
                    <option value="cards">{init.cardIds.length > 1 ? tr("The selected cards") : tr("The selected card")}</option>
                  ) : null}
                </select>
              </label>
              {scope === "list" && (
                <label className="field grow">
                  <span className="cf-name">{tr("Bucket")}</span>
                  <select value={effList} onChange={(e) => setListId(e.target.value)}>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          <div className="row gap wrap ai-options">
            {!newBoard && scope !== "cards" && (
              <label className="check-row">
                <input type="checkbox" checked={opts.done} onChange={(e) => setOpt("done", e.target.checked)} />{" "}{tr("Include finished cards")}
              </label>
            )}
            <label className="check-row">
              <input type="checkbox" checked={opts.noDates} onChange={(e) => setOpt("noDates", e.target.checked)} />{" "}{tr("Don't set dates")}
            </label>
            {!newBoard && (
              <label className="check-row">
                <input type="checkbox" checked={opts.onlyLabels} onChange={(e) => setOpt("onlyLabels", e.target.checked)} />{" "}{tr("Only use this board's labels")}
              </label>
            )}
          </div>
        </section>

        <section className="ai-step">
          <h3><span className="ai-num">2</span>{tr("Copy it into your AI")}</h3>
          <div className="row gap-sm wrap">
            <button className="btn primary" onClick={() => void copy()} disabled={!prompt}>
              <ClipboardCopy size={15} />{" "}{tr("Copy for my AI")}
            </button>
            <button
              className="btn"
              onClick={async () => {
                const path = await exportFile(prompt, `zomello-ai-${format(new Date(), "yyyyMMdd-HHmm")}.md`, (share) =>
                  useStore.getState().toast(tr("The file is ready."), { action: { label: tr("Share"), run: share } }),
                );
                if (path) useStore.getState().toast(tr("Saved {path}", { path }));
              }}
            >
              <Download size={14} />{" "}{tr("Save as file")}
            </button>
            <span className="muted small grow">
              {newBoard
                ? null
                : cards.length === 1
                  ? tr("1 card included.")
                  : tr("{cardsCount} cards included.", { cardsCount: cards.length })}{" "}
              {trx("~{ceil} tokens", { ceil: Math.ceil(prompt.length / 4).toLocaleString() })}
            </span>
            <button className="btn ghost sm" aria-expanded={showText} onClick={() => setShowText(!showText)}>
              {showText ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {tr("See the text")}
            </button>
          </div>
          {showText && <textarea className="ai-text" readOnly value={prompt} spellCheck={false} onFocus={(e) => e.target.select()} />}
          <p className="muted small">{tr("Works with any assistant: ChatGPT, Claude, Gemini, Copilot or one on your own computer.")}</p>
        </section>

        {info.replies && (
          <ReplyStep
            init={init}
            boardId={newBoard ? undefined : boardId}
            defaultList={scope === "list" ? effList : undefined}
            highlight={copied}
            replyRef={replyRef}
            onDone={close}
          />
        )}
        <p className="muted small ai-note">
          {tr("Zomello doesn't connect to any AI. Nothing changes until you press Apply, and Ctrl+Z undoes it.")}
        </p>
      </div>
    </Modal>
  );
}

function ReplyStep({
  init,
  boardId: askedBoard,
  defaultList,
  highlight,
  replyRef,
  onDone,
}: {
  init: AiDialogState;
  boardId?: ID;
  defaultList?: ID;
  highlight: boolean;
  replyRef: React.RefObject<HTMLTextAreaElement | null>;
  onDone: () => void;
}) {
  const data = useStore((s) => s.data);
  const boards = useMemo(() => Object.values(data.boards).filter((b) => !b.archived).sort(byOrder), [data.boards]);
  const [text, setText] = useState(init.reply ?? "");
  const [boardId, setBoardId] = useState<ID | undefined>(askedBoard ?? init.boardId ?? boards[0]?.id);
  useEffect(() => {
    if (askedBoard) setBoardId(askedBoard);
  }, [askedBoard]);
  const lists = useMemo(
    () => Object.values(data.lists).filter((l) => l.boardId === boardId && !l.archived).sort(byOrder),
    [data.lists, boardId],
  );
  const [listId, setListId] = useState<ID | undefined>(defaultList ?? init.listId);
  useEffect(() => {
    if (defaultList) setListId(defaultList);
  }, [defaultList]);
  const effList = lists.some((l) => l.id === listId) ? listId : lists[0]?.id;

  const parsed = useMemo((): { reply?: AiReply; error?: string } => {
    if (!text.trim()) return {};
    try {
      return { reply: parseReply(text) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [text]);
  const sum = parsed.reply && summarizeReply(parsed.reply);
  const needsBoard = !!sum && (sum.cards > 0 || sum.updates > 0);
  // New cards that don't say which bucket they go in.
  const unplaced = parsed.reply?.cards?.some((c) => typeof c === "string" || !c.bucket || !lists.some((l) => l.title.toLowerCase() === String(c.bucket).toLowerCase())) ?? false;

  const pasteFromClipboard = async () => {
    const t = await readClipboard();
    if (t.trim()) setText(t);
    else {
      replyRef.current?.focus();
      useStore.getState().toast(tr("Press Ctrl+V (or press and hold, then Paste) to paste the answer."));
    }
  };

  const apply = () => {
    if (!parsed.reply) return;
    const st = useStore.getState();
    try {
      const res = applyReply(parsed.reply, { boardId: boardId ?? null, listId: effList ?? null });
      const parts = [
        res.created && (res.created === 1 ? tr("1 card added") : tr("{created} cards added", { created: res.created })),
        res.updated && tr("{updated} updated", { updated: res.updated }),
      ].filter(Boolean);
      st.toast(tr("AI reply applied: {n}", { n: parts.join(", ") || tr("nothing to change") }), { undo: true });
      if (res.missing.length)
        st.toast(
          res.missing.length > 1
            ? tr("Couldn't find these cards: {missing}", { missing: res.missing.join(", ") })
            : tr("Couldn't find this card: {missing}", { missing: res.missing.join(", ") }),
        );
      if (res.boardId) st.navigate({ page: "board", boardId: res.boardId });
      else if (boardId) st.navigate({ page: "board", boardId });
      onDone();
    } catch (e) {
      st.toast(String(e instanceof Error ? e.message : e));
    }
  };

  return (
    <section className={`ai-step ${highlight ? "ai-step-next" : ""}`}>
      <h3><span className="ai-num">3</span>{tr("Paste its answer here")}</h3>
      <textarea
        ref={replyRef}
        className="ai-paste"
        rows={6}
        spellCheck={false}
        aria-label={tr("The AI's answer")}
        placeholder={tr("Paste the AI's whole answer. Zomello finds the changes in it. A plain list works too: one card per line.")}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {!text.trim() && (
        <div className="row">
          <button className="btn" onClick={() => void pasteFromClipboard()}>
            <ClipboardPaste size={14} />{" "}{tr("Paste the answer")}
          </button>
        </div>
      )}
      {parsed.error && (
        <p className="danger-text small">
          <AlertTriangle size={13} /> {parsed.error}
        </p>
      )}
      {sum && (
        <div className="ai-preview">
          <b>{tr("This will:")}</b>
          <ul>
            {sum.board && (
              <li>
                {trx("Create a new board “{title}” with {buckets} buckets and {cards} cards", { title: sum.board.title, buckets: sum.board.buckets, cards: sum.board.cards })}
              </li>
            )}
            {sum.cards > 0 && <li>{sum.cards === 1 ? tr("Add 1 card") : tr("Add {cards} cards", { cards: sum.cards })}</li>}
            {sum.updates > 0 && <li>{sum.updates === 1 ? tr("Change 1 card that's already there") : tr("Change {updates} cards that are already there", { updates: sum.updates })}</li>}
            {!sum.board && !sum.cards && !sum.updates && <li>{tr("No cards or changes were found.")}</li>}
          </ul>
          {needsBoard && (
            <div className="row gap wrap">
              {!askedBoard && (
                <label className="field grow">
                  <span className="cf-name">{tr("Board")}</span>
                  <select value={boardId} onChange={(e) => setBoardId(e.target.value)}>
                    {boards.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {sum.cards > 0 && unplaced && (
                <label className="field grow">
                  <span className="cf-name">{tr("Put new cards in")}</span>
                  <select value={effList} onChange={(e) => setListId(e.target.value)}>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          <div className="row end">
            <button className="btn primary" disabled={!sum.board && !sum.cards && !sum.updates} onClick={apply}>
              <Wand2 size={14} />{" "}{tr("Apply")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
