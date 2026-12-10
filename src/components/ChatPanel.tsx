import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ban, Flag, MessageSquarePlus, MessagesSquare, MoreHorizontal, Paperclip, Pencil, Reply, SendHorizontal, SmilePlus, SquarePlus, Trash2, X } from "lucide-react";
import { chatApi, isMine, newComment, toggleBlock, tryIt, useSocial, type Message } from "../social";
import { upload } from "../server";
import { addPick, decodeRefs, encodeRefs, namesMe, refCards, refText, type Picks } from "../refs";
import { useStore } from "../store";
import type { Board, ID } from "../types";
import { byOrder, isImage, prettyDate, uid } from "../utils";
import { isPhoneOrTablet, storedSrc } from "../storage";
import { viewFile } from "./fileViewerState";
import { toggleDone } from "../blocked";
import { Markdown } from "./Markdown";
import { CardPicker } from "./pickers";
import { openReport } from "./Social";
import { useRefPicker } from "./RefPicker";
import { ask, AutoTextarea, MenuItem, Popover, ProgressIcon } from "./ui";
import { Face, openProfile } from "./Profile";
import { ChatBell } from "./NotifySettings";
import { format, tr, trx } from "../i18n";

const EMOJI = ["👍", "❤️", "😂", "🎉", "🔥", "👀", "✅", "🙏"];
const dayOf = (ms: number) => new Date(ms).toDateString();

/** A board's chat, beside the board (over it on a phone). */
export function ChatPanel({ board }: { board: Board }) {
  const chat = useSocial((s) => s.chats[board.id]);
  const unread = useSocial((s) => (s.unread[board.id] ?? 0) + s.inbox.filter((i) => !i.seen && i.boardId === board.id && !i.cardId).length);
  const blocked = useSocial((s) => s.blocked);
  const look = useStore((s) => s.data.settings.chatLook ?? "list");
  const [error, setError] = useState("");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const keep = useRef<number | null>(null);
  const canWrite = board.mine?.chat === "write";

  useEffect(() => {
    useSocial.getState().loadChat(board.id).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [board.id]);

  const last = chat?.messages.at(-1)?.id;
  // Stay at the newest message, unless reading further up; keep the place when older ones load above.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keep.current !== null) {
      el.scrollTop = el.scrollHeight - keep.current;
      keep.current = null;
    } else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [chat?.messages, look]);
  useEffect(() => {
    const read = () => atEnd.current && chat && document.visibilityState === "visible" && useSocial.getState().markRead(board.id);
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [last, unread, board.id]);

  return (
    <aside className={`chat-panel look-${look}`} aria-label={tr("Chat")} data-chat-drop={canWrite || undefined}>
      <header className="chat-head">
        <MessagesSquare size={16} />
        <b className="grow ellipsis">{tr("Chat")}</b>
        <select
          className="chat-look"
          aria-label={tr("Chat look")}
          title={tr("Chat look (only for you)")}
          value={look}
          onChange={(e) => useStore.getState().updateSettings({ chatLook: e.target.value as typeof look })}
        >
          <option value="list">{tr("Roomy")}</option>
          <option value="bubbles">{tr("Bubbles")}</option>
          <option value="compact">{tr("Compact")}</option>
        </select>
        <ChatBell boardId={board.id} />
        <button className="icon-btn" title={tr("Close chat")} aria-label={tr("Close chat")} onClick={() => useSocial.setState({ chatOpen: false })}>
          <X size={17} />
        </button>
      </header>
      <div
        className="chat-messages"
        ref={scroller}
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (atEnd.current) useSocial.getState().markRead(board.id);
        }}
      >
        {error && <p className="danger-text small">{error}</p>}
        {chat?.more && (
          <button
            className="btn sm ghost"
            onClick={() => {
              keep.current = scroller.current!.scrollHeight - scroller.current!.scrollTop;
              void tryIt(useSocial.getState().loadChat(board.id, true));
            }}
          >
            {tr("Show older messages")}
          </button>
        )}
        {chat && !chat.messages.length && (
          <p className="muted center chat-empty">
            {tr("Say hi! Type @ to mention someone and # to link a card.")}
          </p>
        )}
        {chat?.messages.map((m, i) => {
          const prev = chat.messages[i - 1];
          const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt);
          const firstNew = m.id > chat.lastRead && (!prev || prev.id <= chat.lastRead) && chat.lastRead > 0 && !isMine(m.userId);
          const joined = !newDay && !firstNew && prev.userId === m.userId && m.createdAt - prev.createdAt < 5 * 60_000 && !m.replyTo;
          return (
            <div key={m.id}>
              {newDay && <div className="chat-line">{format(new Date(m.createdAt), "EEEE, MMM d")}</div>}
              {firstNew && <div className="chat-line new">{tr("New")}</div>}
              <MessageRow m={m} board={board} joined={joined} hidden={blocked.includes(m.userId)} canWrite={canWrite} onReply={() => setReplyTo(m)} replied={m.replyTo ? chat.messages.find((x) => x.id === m.replyTo) : undefined} />
            </div>
          );
        })}
      </div>
      {canWrite ? (
        <Composer key={board.id} board={board} replyTo={replyTo} clearReply={() => setReplyTo(null)} onSent={() => (atEnd.current = true)} />
      ) : (
        <p className="muted small center pad-sm">{tr("You can read this chat, but not write in it.")}</p>
      )}
    </aside>
  );
}

function MessageRow({ m, board, joined, hidden, canWrite, onReply, replied }: { m: Message; board: Board; joined: boolean; hidden: boolean; canWrite: boolean; onReply: () => void; replied?: Message }) {
  const [editing, setEditing] = useState(false);
  const mine = isMine(m.userId);
  const role = board.roles?.find((r) => board.members?.find((x) => x.userId === m.userId)?.role === `r:${r.id}`);
  if (hidden) return <p className="muted small chat-hidden">{tr("Message from someone you blocked")}</p>;
  const names = (ids: ID[]) => ids.map((id) => board.members?.find((x) => x.userId === id)?.displayName ?? tr("Someone")).join(", ");
  return (
    <div className={`chat-msg ${mine ? "mine" : ""} ${joined ? "joined" : ""} ${!mine && namesMe(m.text) ? "mentions-me" : ""}`}>
      <span className="chat-avatar">{!joined && <Face name={m.author} size={30} />}</span>
      <div className="chat-main">
        {!joined && (
          <div className="chat-by">
            <button className="chat-author" style={role?.color ? { borderBottom: `2px solid ${role.color}` } : undefined} title={role?.name} onClick={(e) => openProfile(m.author, e.currentTarget)}>
              {m.author}
            </button>
            <time className="muted small">{format(new Date(m.createdAt), "p")}</time>
          </div>
        )}
        {m.replyTo && (
          <div className="chat-quote small ellipsis">
            <Reply size={12} /> {replied ? `${replied.author}: ${refText(replied.text).slice(0, 90)}` : tr("an earlier message")}
          </div>
        )}
        {editing ? (
          <EditBox m={m} board={board} done={() => setEditing(false)} />
        ) : (
          <div className="chat-body">
            {m.text && <Markdown text={m.text} />}
            {m.edited && <span className="muted small">{tr("(edited)")}</span>}
          </div>
        )}
        {refCards(m.text).slice(0, 4).map((id) => <LiveCard key={id} id={id} />)}
        {m.files.map((f) =>
          isImage(f.name) ? (
            <button key={f.url} className="chat-image" onClick={() => viewFile(f, m.files)} title={f.name}>
              <img src={storedSrc(f.url)} alt={f.name} loading="lazy" />
            </button>
          ) : (
            <button key={f.url} className="btn sm" onClick={() => viewFile(f, m.files)}>
              <Paperclip size={13} /> {f.name}
            </button>
          ),
        )}
        {m.reactions.length > 0 && (
          <div className="row wrap gap-sm chat-reactions">
            {m.reactions.map((r) => (
              <button key={r.emoji} disabled={!canWrite} className={`chip small ${r.users.some(isMine) ? "accent" : ""}`} title={names(r.users)} aria-label={`${r.emoji} ${names(r.users)}`} onClick={() => void tryIt(chatApi.react(m.id, r.emoji))}>
                {r.emoji} {r.users.length}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="chat-tools">
        {canWrite && (
          <>
            <Popover
              align="right"
              trigger={(_, t) => (
                <button className="icon-btn tiny" title={tr("React")} aria-label={tr("React")} onClick={t}>
                  <SmilePlus size={15} />
                </button>
              )}
            >
              {(close) => (
                <div className="menu emoji-row">
                  {EMOJI.map((e) => (
                    <button key={e} onClick={() => (close(), void tryIt(chatApi.react(m.id, e)))}>
                      {e}
                    </button>
                  ))}
                </div>
              )}
            </Popover>
            <button className="icon-btn tiny" title={tr("Reply")} aria-label={tr("Reply")} onClick={onReply}>
              <Reply size={15} />
            </button>
          </>
        )}
        <Popover
          align="right"
          trigger={(_, t) => (
            <button className="icon-btn tiny" title={tr("More")} aria-label={tr("More")} onClick={t}>
              <MoreHorizontal size={15} />
            </button>
          )}
        >
          {(close) => <MessageMenu m={m} board={board} mine={mine} close={close} edit={canWrite && mine ? () => setEditing(true) : undefined} />}
        </Popover>
      </div>
    </div>
  );
}

function MessageMenu({ m, board, mine, close, edit }: { m: Message; board: Board; mine: boolean; close: () => void; edit?: () => void }) {
  const [picking, setPicking] = useState(false);
  const st = useStore.getState();
  const lists = Object.values(st.data.lists).filter((l) => l.boardId === board.id && !l.archived).sort(byOrder);
  const canAdd = board.mine?.level === "edit" || (board.mine?.level === "custom" && !!board.mine.rules?.create);
  const open = lists.find((l) => {
    const r = board.mine?.rules;
    return board.mine?.level === "edit" || ["work", "lead"].includes(r?.buckets?.[l.id] ?? r?.otherBuckets ?? "see");
  });
  const first = refText(m.text).split("\n")[0].trim();
  const toCard = () => {
    close();
    const title = first.length > 120 ? `${first.slice(0, 117)}…` : first || m.files[0]?.name || tr("From the chat");
    const files = m.files.map((f) => ({ id: uid(), name: f.name, url: f.url, addedAt: Date.now(), stored: true }));
    const id = st.createCard(open!.id, title, { description: refText(m.text).trim() === title ? "" : m.text, attachments: files });
    st.openCard(id);
  };
  if (picking)
    return (
      <CardPicker
        exclude={[]}
        onPick={(id) => {
          close();
          const c = useStore.getState().data.cards[id];
          const text = `> ${m.author}: ${m.text.replace(/\n/g, "\n> ")}`;
          if (c) st.updateCard(id, { comments: [newComment(text), ...c.comments] });
          st.toast(tr("Added to “{title}”", { title: c?.title ?? "" }));
        }}
      />
    );
  return (
    <div className="menu" style={{ width: 210 }}>
      {canAdd && open && <MenuItem icon={<SquarePlus size={14} />} onClick={toCard}>{tr("Turn into a card")}</MenuItem>}
      {m.text && <MenuItem icon={<MessageSquarePlus size={14} />} onClick={() => setPicking(true)}>{tr("Add to a card…")}</MenuItem>}
      {edit && <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), edit())}>{tr("Edit")}</MenuItem>}
      {!mine && (
        <>
          <MenuItem icon={<Flag size={14} />} onClick={() => (close(), openReport({ kind: "message", id: String(m.id), name: m.author }))}>{tr("Report…")}</MenuItem>
          <MenuItem
            icon={<Ban size={14} />}
            onClick={async () => {
              close();
              if (await ask(tr("Block {name}? You won't see their messages and comments, or hear from them. They aren't told.", { name: m.author }), { okText: tr("Block"), danger: true })) void toggleBlock(m.userId);
            }}
          >
            {trx("Block {name}", { name: m.author })}
          </MenuItem>
        </>
      )}
      {(mine || board.mine?.moderate) && (
        <MenuItem
          danger
          icon={<Trash2 size={14} />}
          onClick={async () => {
            close();
            if (await ask(tr("Delete this message for everyone?"), { okText: tr("Delete"), danger: true })) void tryIt(chatApi.remove(m.id));
          }}
        >
          {tr("Delete")}
        </MenuItem>
      )}
    </div>
  );
}

/** A linked card, as it is right now. */
function LiveCard({ id }: { id: ID }) {
  const card = useStore((s) => s.data.cards[id]);
  const list = useStore((s) => (card ? s.data.lists[card.listId]?.title : undefined));
  if (!card) return null;
  return (
    <div className="live-card" style={{ borderLeftColor: useStore.getState().data.boards[card.boardId]?.color }}>
      <button className="check-btn" aria-label={card.progress === "completed" ? tr("Mark not done") : tr("Mark done")} onClick={() => void toggleDone(card)}>
        <ProgressIcon progress={card.progress} />
      </button>
      <button className="live-card-main" onClick={() => useStore.getState().openCard(id)}>
        <span className={`ellipsis ${card.progress === "completed" ? "done" : ""}`}>{card.title}</span>
        <small className="muted ellipsis">{[list, card.dueDate && prettyDate(card.dueDate), card.assignees.join(", ")].filter(Boolean).join(" · ")}</small>
      </button>
    </div>
  );
}

function EditBox({ m, board, done }: { m: Message; board: Board; done: () => void }) {
  const picks = useRef<Picks>(new Map());
  const [text, setText] = useState(() => decodeRefs(m.text, picks.current));
  const box = useRef<HTMLTextAreaElement>(null);
  const refs = useRefPicker(box, text, setText, picks.current, board.id);
  const save = async () => {
    if (text.trim() && (await tryIt(chatApi.edit(m.id, encodeRefs(text, picks.current))))) done();
  };
  return (
    <div className="chat-edit">
      {refs.menu}
      <AutoTextarea
        ref={box}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (refs.onKey(e)) return;
          if (e.key === "Escape") (e.stopPropagation(), done());
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void save());
        }}
      />
      <div className="row gap-sm">
        <button className="btn sm primary" onClick={() => void save()}>{tr("Save")}</button>
        <button className="btn sm ghost" onClick={done}>{tr("Cancel")}</button>
      </div>
    </div>
  );
}

/** Unsent text per board, kept while the page is open. */
const drafts = new Map<ID, { text: string; picks: Picks }>();

function Composer({ board, replyTo, clearReply, onSent }: { board: Board; replyTo: Message | null; clearReply: () => void; onSent: () => void }) {
  const picks = useRef<Picks>(drafts.get(board.id)?.picks ?? new Map());
  const [text, setText] = useState(drafts.get(board.id)?.text ?? "");
  const [files, setFiles] = useState<{ url: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const insert = useSocial((s) => s.insert);
  const refs = useRefPicker(box, text, setText, picks.current, board.id);

  useEffect(() => void drafts.set(board.id, { text, picks: picks.current }), [text]);
  useEffect(() => void (replyTo && box.current?.focus()), [replyTo]);
  useEffect(() => {
    if (!insert) return;
    useSocial.setState({ insert: null });
    const label = addPick(picks.current, insert.label, insert.token);
    setText((t) => `${t}${t && !/\s$/.test(t) ? " " : ""}${label} `);
    box.current?.focus();
  }, [insert]);

  const add = async (list: File[]) => {
    setBusy(true);
    for (const f of list.slice(0, 10)) await tryIt(upload(f).then((url) => setFiles((x) => [...x, { url, name: f.name }])));
    setBusy(false);
  };
  const send = async () => {
    if (busy || (!text.trim() && !files.length)) return;
    setBusy(true);
    onSent();
    if (await tryIt(chatApi.send(board.id, { text: encodeRefs(text, picks.current), files, replyTo: replyTo?.id }))) {
      setText("");
      setFiles([]);
      picks.current.clear();
      clearReply();
    }
    setBusy(false);
    box.current?.focus();
  };
  return (
    <div className="chat-composer">
      {refs.menu}
      {replyTo && (
        <div className="chat-quote small">
          <Reply size={12} /> <span className="grow ellipsis">{trx("Replying to {name}", { name: replyTo.author })}</span>
          <button className="icon-btn tiny" aria-label={tr("Cancel")} onClick={clearReply}>
            <X size={12} />
          </button>
        </div>
      )}
      {files.length > 0 && (
        <div className="row wrap gap-sm">
          {files.map((f) => (
            <span key={f.url} className="chip small">
              <Paperclip size={11} /> {f.name}
              <button aria-label={tr("Remove {name}", { name: f.name })} onClick={() => setFiles(files.filter((x) => x !== f))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="chat-input">
        <button className="icon-btn" title={tr("Add a file")} aria-label={tr("Add a file")} onClick={() => fileRef.current?.click()}>
          <Paperclip size={17} />
        </button>
        <AutoTextarea
          ref={box}
          rows={1}
          maxLength={4000}
          placeholder={tr("Message “{title}”", { title: board.title })}
          aria-label={tr("Message")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (refs.onPaste(e)) return;
            const pasted = [...e.clipboardData.files];
            if (pasted.length) (e.preventDefault(), void add(pasted));
          }}
          onKeyDown={(e) => {
            if (refs.onKey(e)) return;
            // On a phone, Enter starts a new line and the button sends.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !isPhoneOrTablet) (e.preventDefault(), void send());
          }}
        />
        <button className="icon-btn accent" title={tr("Send")} aria-label={tr("Send")} disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>
          <SendHorizontal size={18} />
        </button>
      </div>
      <input ref={fileRef} type="file" multiple hidden onChange={(e) => (void add([...(e.target.files ?? [])]), (e.target.value = ""))} />
    </div>
  );
}
