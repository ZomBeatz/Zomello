import { useEffect, useMemo, useRef, useState } from "react";

import { AlertTriangle, Bot, ChevronDown, ChevronRight, ClipboardCopy, ClipboardPaste, Download, Wand2, X } from "lucide-react";
import { useStore, type AiDialogState } from "../store";
import type { Card, ID } from "../types";
import { byOrder, matchesFilter, plural } from "../utils";
import { exportFile } from "../storage";
import { AI_TASKS, applyReply, type BoardBrief, buildPrompt, describeReply, parseReply, pickReply, promptNewBoard, type AiChange, type AiReply, type AiTask } from "../ai";
import { readClipboard } from "../cardClipboard";
import { copyText } from "../clipboard";
import { Modal } from "./ui";
import { tr, trx, format } from "../i18n";

type Scope = "board" | "list" | "filtered" | "cards";

/** Options people set once and expect to stay (kept on this device). "Never set dates" is a setting, so it syncs. */
const OPTIONS_KEY = "zomello-ai-options";
function savedOptions(): { onlyLabels: boolean; done: boolean } {
  try {
    const o = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}");
    return { onlyLabels: !!o.onlyLabels, done: !!o.done };
  } catch {
    return { onlyLabels: false, done: false };
  }
}
/** The last thing asked on each board, to start there next time. */
const TASKS_KEY = "zomello-ai-task";
function lastTask(boardId?: ID): AiTask | undefined {
  try {
    const t = JSON.parse(localStorage.getItem(TASKS_KEY) ?? "{}")[boardId ?? ""];
    return AI_TASKS.some((x) => x.id === t) ? t : undefined;
  } catch {
    return undefined;
  }
}
function rememberTask(boardId: ID | undefined, task: AiTask) {
  if (!boardId || task === "newBoard") return;
  try {
    localStorage.setItem(TASKS_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(TASKS_KEY) ?? "{}"), [boardId]: task }));
  } catch {
    /* private mode */
  }
}
/** Past this many tokens, some free assistants cut the text off. */
const LONG = 30_000;

/**
 * Ask AI: one page, top to bottom. Pick what the AI should do and which cards, copy the text into any
 * assistant, then paste its answer underneath and apply it. Zomello itself never talks to an AI.
 */
export function AiDialog({ init }: { init: AiDialogState }) {
  const close = () => useStore.getState().setOverlay({ aiDialog: null });
  const data = useStore((s) => s.data);
  const boards = useMemo(() => Object.values(data.boards).filter((b) => !b.archived).sort(byOrder), [data.boards]);

  const [task, setTask] = useState<AiTask>(
    init.reply || init.cardIds?.length || init.task === "newBoard" || init.mode === "board" || !init.boardId
      ? (init.task ?? (init.mode === "board" || !init.boardId ? "newBoard" : "tidy"))
      : (lastTask(init.boardId) ?? init.task ?? "add"),
  );
  const noDates = useStore((s) => !!s.data.settings.aiNoDates);
  const [boardId, setBoardId] = useState<ID | undefined>(init.boardId ?? boards[0]?.id);
  const lists = useMemo(
    () => Object.values(data.lists).filter((l) => l.boardId === boardId && !l.archived).sort(byOrder),
    [data.lists, boardId],
  );
  const [scope, setScope] = useState<Scope>(init.cardIds?.length ? "cards" : init.listId ? "list" : "board");
  const [listId, setListId] = useState<ID | undefined>(init.listId);
  const effList = lists.some((l) => l.id === listId) ? listId : lists[0]?.id;
  const [request, setRequest] = useState(init.request ?? "");
  const [brief, setBrief] = useState<BoardBrief>({});
  const setB = (p: Partial<BoardBrief>) => setBrief((b) => ({ ...b, ...p }));
  const [opts, setOpts] = useState(savedOptions);
  const options = { noDates, onlyLabels: opts.onlyLabels };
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
    if (newBoard) return promptNewBoard(request, { noDates }, brief);
    if (!boardId) return "";
    return buildPrompt({
      task,
      boardId,
      cards,
      request,
      scope: scopeName,
      listId: scope === "list" ? effList : lists[0]?.id,
      options,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newBoard, task, boardId, cards, request, scopeName, scope, effList, lists, noDates, opts.onlyLabels, brief]);
  const tokens = Math.ceil(prompt.length / 4);

  const copy = async () => {
    rememberTask(boardId, task);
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
          {newBoard && <BoardBriefForm request={request} setRequest={setRequest} brief={brief} set={setB} />}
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
            <label className="check-row" title={tr("Stays on until you turn it off. Dates in an AI's answer are left out.")}>
              <input type="checkbox" checked={noDates} onChange={(e) => useStore.getState().updateSettings({ aiNoDates: e.target.checked || undefined })} />{" "}
              {tr("Never let the AI set dates")}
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
              {trx("~{ceil} tokens", { ceil: tokens.toLocaleString() })}
            </span>
            <button className="btn ghost sm" aria-expanded={showText} onClick={() => setShowText(!showText)}>
              {showText ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {tr("See the text")}
            </button>
          </div>
          {tokens > LONG && (
            <p className="warn-text small">
              <AlertTriangle size={13} />{" "}
              {tr("That's a lot of text: some free assistants cut it off. Pick one bucket, or leave out finished cards.")}
            </p>
          )}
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

const GROUPS: [AiChange["group"], () => string][] = [
  ["newBoard", () => tr("New board")],
  ["board", () => tr("The board")],
  ["new", () => tr("New cards")],
  ["cards", () => tr("Changes to cards")],
  ["problem", () => tr("Skipped")],
];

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
  const changes = useMemo(() => (parsed.reply ? describeReply(parsed.reply, boardId ?? null) : []), [parsed.reply, boardId, data]);
  // Everything is ticked to begin with; untick what shouldn't happen.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  useEffect(() => setSkipped(new Set()), [parsed.reply]);
  const chosen = changes.filter((c) => c.group !== "problem" && !skipped.has(c.key));
  const toggle = (key: string) => setSkipped((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  const needsBoard = changes.some((c) => c.group !== "newBoard");
  // New cards that don't say which bucket they go in.
  const bucketNames = useMemo(() => {
    const bc = parsed.reply?.boardChanges;
    return new Set(
      [...lists.map((l) => l.title), ...(bc?.addBuckets ?? []), ...(bc?.renameBuckets ?? []).map((r) => r.to)].filter(Boolean).map((n) => String(n).trim().toLowerCase()),
    );
  }, [lists, parsed.reply]);
  const unplaced = (parsed.reply?.cards ?? []).some((c, i) => !skipped.has(`c:${i}`) && (typeof c === "string" || !c.bucket || !bucketNames.has(String(c.bucket).trim().toLowerCase())));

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
      const res = applyReply(pickReply(parsed.reply, new Set(chosen.map((c) => c.key))), { boardId: boardId ?? null, listId: effList ?? null });
      st.toast(chosen.length === 1 ? tr("Applied 1 change") : tr("Applied {n} changes", { n: chosen.length }), { undo: true });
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
      {parsed.reply && (
        <div className="ai-preview">
          <b>{tr("This will:")}</b>
          {!changes.length && <p className="muted small">{tr("No cards or changes were found.")}</p>}
          {GROUPS.map(([group, title]) => {
            const items = changes.filter((c) => c.group === group);
            if (!items.length) return null;
            return (
              <div key={group} className="ai-group">
                <div className="cf-name">{title()}</div>
                {items.map((c) =>
                  c.group === "problem" ? (
                    <p key={c.key} className="warn-text small">
                      <AlertTriangle size={13} /> {c.text}
                    </p>
                  ) : (
                    <label key={c.key} className="check-row ai-change">
                      <input type="checkbox" checked={!skipped.has(c.key)} onChange={() => toggle(c.key)} /> <span>{c.text}</span>
                    </label>
                  ),
                )}
              </div>
            );
          })}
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
              {unplaced && (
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
          <div className="row end gap">
            {changes.length > 1 && (
              <span className="muted small grow">
                {tr("{n} of {total} ticked", { n: chosen.length, total: changes.filter((c) => c.group !== "problem").length })}
              </span>
            )}
            <button className="btn primary" disabled={!chosen.length} onClick={apply}>
              <Wand2 size={14} />{" "}{chosen.length === 1 ? tr("Apply 1 change") : tr("Apply {n} changes", { n: chosen.length })}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Ideas to start from, for people who don't know what to type. */
const BOARD_IDEAS = () => [
  tr("Move to a new home"),
  tr("Launch a website"),
  tr("Plan a wedding"),
  tr("A semester of classes"),
  tr("Get fit in 12 weeks"),
  tr("Plan a trip abroad"),
];

/** Plan a new board: a few questions that write the request, so nobody has to know how to prompt an AI. */
function BoardBriefForm({ request, setRequest, brief, set }: { request: string; setRequest: (s: string) => void; brief: BoardBrief; set: (p: Partial<BoardBrief>) => void }) {
  return (
    <div className="ai-brief">
      {!request.trim() && (
        <div className="row gap-sm wrap ai-ideas">
          <span className="muted small">{tr("Ideas:")}</span>
          {BOARD_IDEAS().map((idea) => (
            <button key={idea} className="chip-btn" onClick={() => setRequest(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      <div className="ai-brief-grid">
        <label className="field">
          <span className="cf-name">{tr("Buckets")}</span>
          <select value={brief.buckets ?? "auto"} onChange={(e) => set({ buckets: e.target.value as BoardBrief["buckets"] })}>
            <option value="auto">{tr("Let the AI choose")}</option>
            <option value="stages">{tr("Stages: To do, Doing, Done")}</option>
            <option value="phases">{tr("Phases or weeks, in order")}</option>
            <option value="areas">{tr("Areas or topics")}</option>
            <option value="people">{tr("One per person")}</option>
          </select>
        </label>
        <label className="field">
          <span className="cf-name">{tr("How much detail")}</span>
          <select value={brief.detail ?? "auto"} onChange={(e) => set({ detail: e.target.value as BoardBrief["detail"] })}>
            <option value="auto">{tr("Let the AI choose")}</option>
            <option value="short">{tr("Just a short list")}</option>
            <option value="checklists">{tr("Cards with checklists")}</option>
            <option value="full">{tr("Lots: notes, checklists, estimates")}</option>
          </select>
        </label>
        <label className="field">
          <span className="cf-name">{tr("Who it's for")}</span>
          <select value={brief.who ?? "auto"} onChange={(e) => set({ who: e.target.value as BoardBrief["who"] })}>
            <option value="auto">{tr("Not saying")}</option>
            <option value="me">{tr("Just me")}</option>
            <option value="team">{tr("A team")}</option>
            <option value="group">{tr("Family or friends")}</option>
          </select>
        </label>
        <label className="field">
          <span className="cf-name">{tr("When (optional)")}</span>
          <input value={brief.when ?? ""} placeholder={tr("e.g. by March, or over 6 weeks")} onChange={(e) => set({ when: e.target.value })} />
        </label>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={!brief.noLabels} onChange={(e) => set({ noLabels: !e.target.checked })} />{" "}{tr("Add labels")}
      </label>
    </div>
  );
}
