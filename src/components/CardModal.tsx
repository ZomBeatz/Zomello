import { useShallow } from "zustand/react/shallow";
import { cardNeighbors, stepCard } from "../cardStep";
import { EFFORTS, boardPeople } from "../assign";
import { ShowOnCard } from "./CardDisplay";
import { HidePart, openCardParts, useCanShapeCards } from "./CardParts";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { archiveCard, deleteCard as deleteCardAction } from "../actions";
import {
  Activity as ActivityIcon,
  AlignLeft,
  ArrowLeft,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  ChevronRight,
  Download,
  EyeOff,
  HardDrive,
  Archive,
  Ban,
  BookmarkPlus,
  FileText,
  Flag,
  MessagesSquare,
  ImageIcon,
  Pause,
  Play,
  SlidersHorizontal,
  Hourglass,
  RotateCcw,
  Timer,
  Users,
  Upload,
  ArchiveRestore,
  Copy,
  ExternalLink,
  Link2,
  MessageSquare,
  Plus,
  Tag,
  Trash2,
  X,
  CircleCheck,
  Bot,
} from "lucide-react";
import type { Activity, Attachment, Card, CardSection, FieldDef, ID, LinkType, Priority, Progress, Recurrence, RecurrenceFreq } from "../types";
import { attachToCard, isLocalPath, storeLinkedFile } from "../attachments";
import { useStore } from "../store";
import {
  blockLoopReason, byOrder, subtaskLoopReason, describeRecurrence, fileSize, formatDuration, isImage, LINK_TYPES, parseDuration,
  prettyDate, priorityList, priorityMeta, PROGRESS, progressMeta, timeAgo, todayISO, trackedMs, uid, WEEKDAYS,
} from "../utils";

import { fileUrlToPath, inTauri, isPhoneOrTablet, openExternal, openStored, saveStoredFile, storedSrc } from "../storage";
import { createPortal } from "react-dom";
import { Avatar, ColorPicker, CommitInput, InlineEdit, Modal, Popover, ProgressIcon, useSaveOnUnmount } from "./ui";
import { Face } from "./Profile";
import { CardPicker, LabelPicker } from "./pickers";
import { Markdown, MarkdownEditor, MarkdownField } from "./Markdown";
import { viewFile } from "./fileViewerState";
import { ChecklistSection } from "./Checklist";
import { useNow } from "./useNow";
import { isServer } from "../server";
import { discuss, isMine, newComment, toggleBlock, toggleWatch, useSocial } from "../social";
import { encodeRefs, type Picks } from "../refs";
import { openSprints, sprintName } from "../sprints";
import { FollowButton, openReport } from "./Social";
import { featureOn, sectionShown } from "../features";
import { setProgress, toggleDone } from "../blocked";
import { tr, trx, format } from "../i18n";


export function CardModal({ cardId }: { cardId: ID }) {
  const card = useStore((s) => s.data.cards[cardId]);
  const trail = useStore((s) => s.cardTrail);
  const dir = useStore((s) => s.cardNavDir);
  const close = () => useStore.getState().openCard(null);
  if (!card) return null;
  return (
    <Modal onClose={close} width={920} className="card-modal">
      {trail.length > 0 && <TrailBar cardId={card.id} />}
      <div key={card.id} className={`card-slide ${dir ?? ""}`}>
        <CardDetail card={card} onClose={close} />
      </div>
    </Modal>
  );
}

/** Previous and next card on the board (also J and K), to go through cards without closing this window. */
function CardSteps({ cardId }: { cardId: ID }) {
  // Read once the board under this window has drawn; it doesn't change while the window is open.
  const [n, setN] = useState<ReturnType<typeof cardNeighbors>>(null);
  useEffect(() => setN(cardNeighbors(cardId)), [cardId]);
  if (!n || (!n.prev && !n.next)) return null;
  return (
    <div className="card-steps">
      <button className="icon-btn" disabled={!n.prev} onClick={() => stepCard(-1)} title={tr("Previous card (K)")} aria-label={tr("Previous card")}>
        <ChevronUp size={18} />
      </button>
      <button className="icon-btn" disabled={!n.next} onClick={() => stepCard(1)} title={tr("Next card (J)")} aria-label={tr("Next card")}>
        <ChevronDown size={18} />
      </button>
    </div>
  );
}

function CardDetail({ card, onClose }: { card: Card; onClose: () => void }) {
  const board = useStore((s) => s.data.boards[card.boardId]);
  const usesAutoAssign = useStore((s) => Object.values(s.data.lists).some((l) => l.boardId === card.boardId && l.autoAssign));
  const allLists = useStore((s) => s.data.lists);
  const allBoards = useStore((s) => s.data.boards);
  const people = useStore(useShallow((s) => boardPeople(s.data, card.boardId)));
  const features = useStore((s) => s.data.settings.features);
  const allCards = useStore((s) => s.data.cards);
  const {
    updateCard, duplicateCard, moveCardToBoard, openCard,
    linkCards, unlinkCards,
  } = useStore.getState();
  const [newLinkType, setNewLinkType] = useState<LinkType>("relates");
  /** Cards that have this card as a linked checklist item. */
  const parents = useMemo(
    () => Object.values(allCards).filter((c) => c.checklist.some((i) => i.cardId === card.id)),
    [allCards, card.id],
  );
  const lists = useMemo(
    () => Object.values(allLists).filter((l) => l.boardId === card.boardId && !l.archived).sort(byOrder),
    [allLists, card.boardId],
  );
  const set = (patch: Partial<Card>) => updateCard(card.id, patch);
  const [comment, setComment] = useState("");
  const picks = useRef<Picks>(new Map());
  const watching = useSocial((x) => x.watching.includes(card.id));
  const blocked = useSocial((x) => x.blocked);
  // A note that was typed but not saved yet is kept when the card closes or another card opens.
  useSaveOnUnmount(() => {
    const text = comment.trim();
    const cur = useStore.getState().data.cards[card.id];
    if (text && cur) updateCard(card.id, { comments: [newComment(encodeRefs(text, picks.current)), ...cur.comments] });
  });
  const coverImg = card.coverImage ? card.attachments.find((a) => a.id === card.coverImage) : undefined;

  const attachFiles = (files: FileList | File[]) => attachToCard(card.id, { files: Array.from(files), paths: [], links: [] });

  const toggleIn = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  // Hidden by the board, or by a feature group the card doesn't use yet (Settings > Features).
  const show = (s: CardSection) => !board.hiddenSections.includes(s) && sectionShown({ features }, card, s);
  // The eye on each part hides it on every card of the board (for people who can change the board).
  const canShape = useCanShapeCards(board);
  const hide = (s: CardSection) => (canShape ? <HidePart board={board} part={s} /> : null);

  return (
    <div className="card-detail">
      {coverImg ? (
        <img className="detail-cover image" src={storedSrc(coverImg.url)} alt="" />
      ) : (
        card.cover && <div className="detail-cover" style={{ background: card.cover }} />
      )}
      <button className="icon-btn close" onClick={onClose} title={tr("Close (Esc)")}>
        <X size={18} />
      </button>
      <CardSteps cardId={card.id} />
      {card.archived && (
        <div className="archived-banner">
          <Archive size={14} />{" "}{tr("This card is archived.")}
          <button className="btn sm" onClick={() => set({ archived: false })}>
            <ArchiveRestore size={14} />{" "}{tr("Restore")}
          </button>
        </div>
      )}
      <header className="detail-head">
        <InlineEdit className="detail-title" value={card.title} onSave={(title) => set({ title })} multiline />
        <div className="detail-meta">
          <button
            className={`btn sm complete-btn ${card.progress === "completed" ? "on" : ""}`}
            onClick={() => toggleDone(card)}
            title={card.progress === "completed" ? tr("Mark as not done") : tr("Mark complete")}
          >
            <CircleCheck size={14} /> {card.progress === "completed" ? tr("Completed") : tr("Mark complete")}
          </button>
          {featureOn({ features }, "ai") && (
            <button
              className="btn sm ghost"
              title={tr("Ask AI to break it down, tidy it up or anything else")}
              onClick={() => useStore.getState().setOverlay({ aiDialog: { task: "breakdown", boardId: card.boardId, cardIds: [card.id] } })}
            >
              <Bot size={14} /> {tr("Ask AI")}
            </button>
          )}
          <span className="muted small">
            {tr("in")}{" "}<b>{board.title}</b>{" "}{trx("· created {timeAgo} · updated {timeAgo2}", { timeAgo: timeAgo(card.createdAt), timeAgo2: timeAgo(card.updatedAt) })}
          </span>
        </div>
      </header>

      <div className="detail-grid">
        <div className="detail-main">
          {card.links.some((l) => l.type === "blockedBy" && allCards[l.cardId]?.progress !== "completed") && (
            <div className="blocked-banner">
              <Ban size={14} />{" "}{tr("Blocked: waiting on linked tasks to be completed.")}
            </div>
          )}

          {show("assignees") && (
            <section>
              <h4>
                <Users size={15} />{" "}{tr("Assigned to")}
                <span className="grow" />
                {hide("assignees")}
              </h4>
                <div className="row wrap gap-sm">
                  {card.assignees.map((a) => (
                    <span key={a} className="chip">
                      <Avatar name={a} size={18} /> {a}
                      <button className="icon-btn tiny" title={tr("Unassign")} aria-label={tr("Unassign")} onClick={() => set({ assignees: card.assignees.filter((x) => x !== a) })}>
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                  <Popover
                    trigger={(_, toggle) => (
                      <button className="chip add" onClick={toggle}>
                        <Plus size={13} />{" "}{tr("Assign")}
                      </button>
                    )}
                  >
                    {(closePop) => (
                      <div className="menu">
                        {people.length === 0 && <p className="muted small pad">{tr("Add people in Settings.")}</p>}
                        {people.map((p) => (
                          <label key={p} className="menu-item">
                            <input
                              type="checkbox"
                              checked={card.assignees.includes(p)}
                              onChange={() => set({ assignees: toggleIn(card.assignees, p) })}
                            />
                            <Avatar name={p} size={18} />
                            <span>{p}</span>
                          </label>
                        ))}
                        <button className="menu-item muted" onClick={closePop}>
                          {tr("Done")}
                        </button>
                      </div>
                    )}
                  </Popover>
                </div>
            </section>
          )}

          {/* Labels */}
          {show("labels") && (
          <section>
            <h4>
              <Tag size={15} />{" "}{tr("Labels")}
              <span className="grow" />
              {hide("labels")}
            </h4>
            <div className="row wrap gap-sm">
              {board.labels
                .filter((l) => card.labelIds.includes(l.id))
                .map((l) => (
                  <span key={l.id} className="label-pill lg" style={{ background: l.color }}>
                    {l.name || tr("Unnamed")}
                    <button title={tr("Remove label")} onClick={() => set({ labelIds: card.labelIds.filter((x) => x !== l.id) })}>
                      <X size={11} />
                    </button>
                  </span>
                ))}
              <Popover
                trigger={(_, toggle) => (
                  <button className="label-toggle add" onClick={toggle} aria-label={tr("Add label")} title={card.labelIds.length ? tr("Add label") : undefined}>
                    <Plus size={13} /> {card.labelIds.length ? "" : tr("Add label")}
                  </button>
                )}
              >
                {() => (
                  <LabelPicker
                    board={board}
                    selected={card.labelIds}
                    onToggle={(id, on) => {
                      const cur = useStore.getState().data.cards[card.id].labelIds;
                      set({ labelIds: on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id) });
                    }}
                  />
                )}
              </Popover>
            </div>
          </section>
          )}

          {show("fields") && board.fields.length > 0 && (
            <section>
              <h4>
                <SlidersHorizontal size={15} />{" "}{tr("Fields")}
                <span className="grow" />
                {hide("fields")}
              </h4>
              <CustomFields card={card} />
            </section>
          )}

          {/* Description */}
          {show("description") && (
          <section>
            <h4>
              <AlignLeft size={15} />{" "}{tr("Description")}
              <span className="grow" />
              <ShowOnCard cardId={card.id} kind="description" />
              {hide("description")}
            </h4>
            <MarkdownField
              value={card.description}
              placeholder={tr("Add a more detailed description… (Markdown supported)")}
              onSave={(description) => set({ description })}
            />
          </section>
          )}

          {/* Checklist */}
          {show("checklist") && <ChecklistSection card={card} tools={hide("checklist")} />}

          {/* Linked tasks */}
          {show("links") && (
          <section>
            <h4>
              <Link2 size={15} />{" "}{tr("Linked tasks")}
              <span className="grow" />
              {hide("links")}
            </h4>
            <ul className="linked-list">
              {card.links.map((l) => {
                const c = allCards[l.cardId];
                if (!c) return null;
                return (
                  <li key={l.cardId}>
                    <select
                      className="link-type"
                      value={l.type}
                      onChange={(e) => linkCards(card.id, c.id, e.target.value as LinkType)}
                    >
                      {LINK_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <ProgressIcon progress={c.progress} size={14} />
                    <button className="linked-item grow" onClick={() => openCard(c.id, { via: "link" })}>
                      <span className="ellipsis">{c.title}</span>
                      <span className="muted small ellipsis">
                        <span className="board-dot inline" style={{ background: allBoards[c.boardId]?.color }} />
                        {allBoards[c.boardId]?.title} › {allLists[c.listId]?.title}
                      </span>
                    </button>
                    <button className="icon-btn tiny" title={tr("Remove link")} onClick={() => unlinkCards(card.id, c.id)}>
                      <X size={13} />
                    </button>
                  </li>
                );
              })}
              {parents.map((p) => (
                <li key={`parent-${p.id}`}>
                  <span className="link-type static parent-tag">
                    <CornerDownRight size={12} />{" "}{tr("Sub-task of")}
                  </span>
                  <ProgressIcon progress={p.progress} size={14} />
                  <button className="linked-item grow" onClick={() => openCard(p.id, { via: "parent" })}>
                    <span className="ellipsis">{p.title}</span>
                    <span className="muted small ellipsis">
                      {allBoards[p.boardId]?.title} › {allLists[p.listId]?.title}
                    </span>
                  </button>
                  <button
                    className="icon-btn tiny"
                    title={tr("Stop being a sub-task of this (removes it from that checklist)")}
                    onClick={() => useStore.getState().removeFromParent(p.id, card.id)}
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
            <Popover
              trigger={(_, t) => (
                <button className="btn sm ghost" onClick={t}>
                  <Plus size={14} />{" "}{tr("Link a task")}
                </button>
              )}
            >
              {(close) => (
                <div>
                  <div className="seg link-type-seg">
                    {LINK_TYPES.map((t) => (
                      <button key={t.id} className={newLinkType === t.id ? "active" : ""} onClick={() => setNewLinkType(t.id)}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                  <CardPicker
                    exclude={[card.id, ...card.links.map((l) => l.cardId)]}
                    disabledReason={(id) => blockLoopReason(card.id, id, newLinkType, useStore.getState().data.cards)}
                    onPick={(id) => {
                      linkCards(card.id, id, newLinkType);
                      close();
                    }}
                  />
                </div>
              )}
            </Popover>
            <Popover
              trigger={(_, t) => (
                <button className="btn sm ghost" onClick={t} title={tr("Make this card a sub-task of another card")}>
                  <CornerDownRight size={14} />{" "}{tr("Add to a parent task")}
                </button>
              )}
            >
              {(close) => (
                <div>
                  <span className="menu-heading">{tr("This card becomes a checklist item of…")}</span>
                  <CardPicker
                    exclude={[card.id, ...parents.map((p) => p.id)]}
                    disabledReason={(id) => subtaskLoopReason(id, card.id, useStore.getState().data.cards)}
                    onPick={(id) => {
                      useStore.getState().addToParent(id, card.id);
                      close();
                    }}
                  />
                </div>
              )}
            </Popover>
          </section>
          )}

          {/* Files & links */}
          {show("files") && <AttachmentsSection card={card} onFiles={attachFiles} tools={hide("files")} />}

          {/* Notes / comments */}
          {show("notes") && (
          <section>
            <h4>
              <MessageSquare size={15} />{" "}{tr("Comments")}
              <span className="grow" />
              <ShowOnCard cardId={card.id} kind="notes" />
              {hide("notes")}
            </h4>
            <MarkdownEditor
              placeholder={isPhoneOrTablet ? tr("Write a comment… (it's kept when you close the card)") : tr("Write a comment… (Ctrl+Enter to add; it's also kept if you close the card)")}
              refs={{ picks: picks.current, boardId: card.boardId }}
              value={comment}
              onChange={setComment}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && comment.trim()) {
                  set({ comments: [newComment(encodeRefs(comment.trim(), picks.current)), ...card.comments] });
                  setComment("");
                }
              }}
            />
            {comment.trim() && (
              <button
                className="btn primary sm"
                onClick={() => {
                  set({ comments: [newComment(encodeRefs(comment.trim(), picks.current)), ...card.comments] });
                  setComment("");
                }}
              >
                {tr("Add comment")}
              </button>
            )}
            <ul className="comments">
              {card.comments.map((c) => (
                <li key={c.id}>
                  <div className="row between">
                    <span className="comment-by">
                      {c.author && <Face name={c.author} size={18} />}
                      {c.author && <b className="small">{c.author}</b>}
                      <span className="muted small">{timeAgo(c.createdAt)}</span>
                    </span>
                    <span className="row">
                      {isServer && c.authorId && !isMine(c.authorId) && (
                        <button className="icon-btn tiny" title={tr("Report…")} aria-label={tr("Report…")} onClick={() => openReport({ kind: "comment", id: c.id, cardId: card.id, name: c.author ?? "" })}>
                          <Flag size={13} />
                        </button>
                      )}
                      {(!c.authorId || isMine(c.authorId) || !isServer || board.mine?.level === "edit") && (
                        <button
                          className="icon-btn tiny"
                          title={tr("Delete comment")}
                          aria-label={tr("Delete comment")}
                          onClick={() => set({ comments: card.comments.filter((x) => x.id !== c.id) })}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </span>
                  </div>
                  {c.authorId && blocked.includes(c.authorId) ? (
                    <p className="muted small">
                      {tr("Comment from someone you blocked")}{" "}
                      <button className="link-plain" onClick={() => void toggleBlock(c.authorId!)}>{tr("Unblock")}</button>
                    </p>
                  ) : (
                    <Markdown text={c.text} />
                  )}
                </li>
              ))}
            </ul>
          </section>
          )}

          {show("activity") && <ActivitySection card={card} tools={hide("activity")} />}
        </div>

        <aside className="detail-side">
          {/* What people change most. On narrow screens these sit right under the title (styles.css). */}
          <div className="detail-keys">
          <Field label={tr("Bucket")}>
            <select value={card.listId} onChange={(e) => set({ listId: e.target.value })}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tr("Progress")} hidden={!show("progress")} tools={hide("progress")}>
            <select value={card.progress} onChange={(e) => setProgress(card.id, e.target.value as Progress)}>
              {PROGRESS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tr("Priority")} hidden={!show("priority")} tools={hide("priority")}>
            <select value={card.priority} onChange={(e) => set({ priority: e.target.value as Priority })}>
              {priorityList(board).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.icon ? `${p.icon} ` : ""}{p.name}
                </option>
              ))}
            </select>
          </Field>
          {(usesAutoAssign || card.effort) && (
            <Field label={tr("Effort")} hidden={!show("priority")}>
              <select value={card.effort ?? ""} onChange={(e) => set({ effort: e.target.value ? Number(e.target.value) : undefined })} title={tr("How much work it is, in points. Auto-assign counts it against people's capacity.")}>
                <option value="">{tr("1 point (usual)")}</option>
                {EFFORTS.map((n) => (
                  <option key={n} value={n}>
                    
                    {n === 1 ? tr("1 point") : tr("{n} points", { n })}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {(featureOn({ features }, "sprints") || card.sprintId) && (
            <Field label={tr("Sprint")}>
              <select value={card.sprintId ?? ""} onChange={(e) => set({ sprintId: e.target.value || null })}>
                <option value="">{tr("(none)")}</option>
                {openSprints(board).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
                {card.sprintId && !openSprints(board).some((x) => x.id === card.sprintId) && <option value={card.sprintId}>{sprintName(board, card.sprintId) ?? tr("Finished sprint")}</option>}
              </select>
            </Field>
          )}
          <Field label={tr("Start date")} hidden={!show("startDate")} tools={hide("startDate")}>
            <DateInput
              value={card.startDate}
              time={card.startTime ?? null}
              onChange={(startDate) => set({ startDate, ...(startDate ? {} : { startTime: null }) })}
              onTime={(startTime) => set({ startTime })}
            />
          </Field>
          <Field label={tr("Due date")} hidden={!show("dueDate")} tools={hide("dueDate")}>
            <DateInput
              value={card.dueDate}
              time={card.dueTime ?? null}
              onChange={(dueDate) => set({ dueDate, ...(dueDate ? {} : { dueTime: null }) })}
              onTime={(dueTime) => set({ dueTime })}
            />
          </Field>
          </div>
          <Field label={tr("Reminder")} hidden={!show("reminder")} tools={hide("reminder")}>
            <div className="row gap-sm">
              <input
                type="datetime-local"
                value={card.reminder ?? ""}
                onChange={(e) => set({ reminder: e.target.value || null })}
              />
              {card.reminder && (
                <button className="icon-btn tiny" title={tr("Clear")} onClick={() => set({ reminder: null })}>
                  <X size={13} />
                </button>
              )}
            </div>
          </Field>
          <Field label={tr("Repeat")} hidden={!show("repeat")} tools={hide("repeat")}>
            <RecurrenceEditor card={card} onChange={(recurrence) => set({ recurrence, ...(recurrence && !card.dueDate ? { dueDate: todayISO() } : {}) })} />
          </Field>
          <Field label={tr("Time")} hidden={!show("time")} tools={hide("time")}>
            <TimeTracker card={card} />
          </Field>
          <Field label={tr("Cover")} hidden={!show("cover")} tools={hide("cover")}>
            <CoverEditor card={card} />
          </Field>
          <Field label={tr("Bucket rules")} hidden={!featureOn({ features }, "automation") && !card.skipRules}>
            <div>
              <label className="check-row" title={tr("Moving this card, ticking its checklist and Tidy up won't change it")}>
                <input type="checkbox" checked={!!card.skipRules} onChange={(e) => set({ skipRules: e.target.checked || undefined })} />
                {tr("Skip bucket rules for this card")}
              </label>
            </div>
          </Field>
          <Field label={tr("Move to board")} hidden={!show("moveBoard")} tools={hide("moveBoard")}>
            <select
              value={card.boardId}
              onChange={(e) => {
                const target = e.target.value;
                const firstList = Object.values(allLists)
                  .filter((l) => l.boardId === target && !l.archived)
                  .sort(byOrder)[0];
                if (firstList) moveCardToBoard(card.id, target, firstList.id);
              }}
            >
              {Object.values(allBoards)
                .filter((b) => !b.archived)
                .sort(byOrder)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
            </select>
          </Field>
          {canShape && (
            <button className="btn sm ghost card-parts-link" onClick={() => openCardParts(board.id)}>
              <EyeOff size={13} />{" "}{tr("Show or hide parts of cards")}
            </button>
          )}

          <div className="side-actions">
            {isServer && <FollowButton on={watching} onClick={() => void toggleWatch(card.id)} />}
            {board.chat && board.mine?.chat === "write" && featureOn({ features }, "chat") && (
              <button className="btn" onClick={() => discuss(card.id)}>
                <MessagesSquare size={14} /> {tr("Discuss in chat")}
              </button>
            )}
            <button className="btn" onClick={() => openCard(duplicateCard(card.id))}>
              <Copy size={14} />{" "}{tr("Duplicate")}
            </button>
            <Popover
              trigger={(_, t) => (
                <button className="btn" onClick={t}>
                  <BookmarkPlus size={14} />{" "}{tr("Save as template")}
                </button>
              )}
            >
              {(close) => (
                <form
                  className="menu pad-sm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = new FormData(e.currentTarget).get("name")?.toString().trim();
                    if (!name) return;
                    useStore.getState().saveTemplate(card.id, name);
                    useStore.getState().toast(tr("Saved template \"{name}\"", { name }));
                    close();
                  }}
                >
                  <span className="menu-heading">{tr("Template name")}</span>
                  <input name="name" autoFocus defaultValue={card.title} />
                  <button className="btn primary sm" style={{ marginTop: 8 }} type="submit">
                    {tr("Save template")}
                  </button>
                </form>
              )}
            </Popover>
            {card.archived ? (
              <button className="btn" onClick={() => set({ archived: false })}>
                <ArchiveRestore size={14} />{" "}{tr("Restore")}
              </button>
            ) : (
              <button
                className="btn"
                onClick={() => {
                  onClose();
                  archiveCard(card);
                }}
              >
                <Archive size={14} />{" "}{tr("Archive")}
              </button>
            )}
            <button
              className="btn danger"
              onClick={() => void deleteCardAction(card)}
            >
              <Trash2 size={14} />{" "}{tr("Delete")}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Field({ label, children, hidden, tools }: { label: string; children: React.ReactNode; hidden?: boolean; tools?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const labelId = useId();
  // Screen readers name each box by the label above it ("Due date", "Priority"), unless it has its own name.
  useLayoutEffect(() => {
    box.current?.querySelectorAll("select, input, textarea").forEach((el) => {
      const named = el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") || !!(el as HTMLInputElement).labels?.length;
      if (!named) el.setAttribute("aria-labelledby", labelId);
    });
  });
  if (hidden) return null;
  return (
    <div className="field" ref={box}>
      <label id={labelId}>{label}</label>
      {tools}
      {children}
    </div>
  );
}

/** A date, and (once there's a date) an optional time: no time means all day. */
function DateInput({
  value,
  onChange,
  time,
  onTime,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  time?: string | null;
  onTime?: (t: string | null) => void;
}) {
  return (
    <div className="row gap-sm date-input">
      <input type="date" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} />
      {value && onTime && (
        <input
          type="time"
          value={time ?? ""}
          title={tr("Leave empty for all day")}
          aria-label={tr("Time (leave empty for all day)")}
          onChange={(e) => onTime(e.target.value || null)}
        />
      )}
      {value && (
        <button className="icon-btn tiny" title={tr("Clear")} onClick={() => onChange(null)}>
          <X size={13} />
        </button>
      )}
    </div>
  );
}

const FREQS: { id: RecurrenceFreq; unit: string }[] = [
  { id: "daily", unit: "day" },
  { id: "weekly", unit: "week" },
  { id: "monthly", unit: "month" },
  { id: "yearly", unit: "year" },
];

function RecurrenceEditor({ card, onChange }: { card: Card; onChange: (r: Recurrence | null) => void }) {
  const r = card.recurrence;
  const update = (patch: Partial<Recurrence>) => r && onChange({ ...r, ...patch });
  return (
    <div className="recurrence">
      <select
        value={r?.freq ?? ""}
        onChange={(e) =>
          onChange(e.target.value ? { freq: e.target.value as RecurrenceFreq, interval: r?.interval ?? 1, weekdays: [], until: r?.until ?? null } : null)
        }
      >
        <option value="">{tr("Does not repeat")}</option>
        <option value="daily">{tr("Daily")}</option>
        <option value="weekly">{tr("Weekly")}</option>
        <option value="monthly">{tr("Monthly")}</option>
        <option value="yearly">{tr("Yearly")}</option>
      </select>
      {r && (
        <>
          <div className="row gap-sm">
            <span className="small muted">{tr("Every")}</span>
            <input
              type="number"
              min={1}
              className="interval"
              value={r.interval}
              onChange={(e) => update({ interval: Math.max(1, parseInt(e.target.value, 10) || 1) })}
            />
            <span className="small muted">
              {tr(FREQS.find((f) => f.id === r.freq)!.unit + (r.interval > 1 ? "s" : ""))}
            </span>
          </div>
          {r.freq === "weekly" && (
            <div className="weekdays">
              {WEEKDAYS.map((d, i) => (
                <button
                  key={d}
                  className={r.weekdays.includes(i) ? "on" : ""}
                  onClick={() => update({ weekdays: r.weekdays.includes(i) ? r.weekdays.filter((x) => x !== i) : [...r.weekdays, i] })}
                >
                  {d[0]}
                </button>
              ))}
            </div>
          )}
          <div className="row gap-sm">
            <span className="small muted">{tr("Until")}</span>
            <input type="date" value={r.until ?? ""} onChange={(e) => update({ until: e.target.value || null })} />
          </div>
          <span className="small muted">{trx("{describeRecurrence}. Completing it creates the next one.", { describeRecurrence: describeRecurrence(r) })}</span>
        </>
      )}
    </div>
  );
}

function AttachmentsSection({ card, onFiles, tools }: { card: Card; onFiles: (f: FileList) => Promise<unknown>; tools?: React.ReactNode }) {
  const updateCard = useStore((s) => s.updateCard);
  const [link, setLink] = useState({ name: "", url: "" });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ID | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const images = card.attachments.filter((a) => a.stored && isImage(a.name, a.mime));
  const others = card.attachments.filter((a) => !images.includes(a));
  const remove = (a: Attachment) =>
    updateCard(card.id, {
      attachments: card.attachments.filter((x) => x.id !== a.id),
      ...(card.coverImage === a.id ? { coverImage: null } : {}),
    });
  // Stored files open inside Zomello (with the card's other stored files, to page through).
  const shown = others.filter((a) => a.stored).map((a) => ({ name: a.name, url: a.url, size: a.size, mime: a.mime }));
  const open = (a: Attachment) => (a.stored ? viewFile({ name: a.name, url: a.url, size: a.size, mime: a.mime }, shown) : openExternal(a.url));
  const display = (a: Attachment) => (isLocalPath(a.url) && !a.stored ? fileUrlToPath(a.url) : a.url);

  return (
    <section>
      <h4>
        <Link2 size={15} />{" "}{tr("Files & links")}
        <span className="grow" />
        {images.length > 0 && <ShowOnCard cardId={card.id} kind="images" label={tr("Pictures on card")} />}
        <ShowOnCard cardId={card.id} kind="attachments" />
        <button className="btn sm ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Upload size={13} /> {busy ? tr("Attaching…") : tr("Attach files")}
        </button>
        {tools}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={async (e) => {
            const files = e.target.files;
            if (!files?.length) return;
            setBusy(true);
            await onFiles(files);
            setBusy(false);
            e.target.value = "";
          }}
        />
      </h4>
      {images.length > 0 && (
        <div className="thumbs">
          {images.map((a) => (
            <figure key={a.id} className={card.coverImage === a.id ? "is-cover" : ""}>
              <img src={storedSrc(a.url)} alt={a.name} onClick={() => setPreview(a.id)} title={tr("Preview")} />
              <figcaption>
                <span className="ellipsis" title={a.name}>{a.name}</span>
                <button
                  className="icon-btn tiny"
                  title={card.coverImage === a.id ? tr("Remove as cover") : tr("Use as cover")}
                  onClick={() => updateCard(card.id, { coverImage: card.coverImage === a.id ? null : a.id })}
                >
                  <ImageIcon size={13} />
                </button>
                <button className="icon-btn tiny" title={tr("Remove")} onClick={() => remove(a)}>
                  <X size={13} />
                </button>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      <ul className="attachments">
        {others.map((a) => {
          const local = !a.stored && isLocalPath(a.url);
          return (
            <li key={a.id}>
              <button className="link" onClick={() => open(a)} title={a.stored ? tr("Open file") : display(a)}>
                {a.stored ? <FileText size={13} /> : local ? <HardDrive size={13} /> : <ExternalLink size={13} />}{" "}
                {local || a.name.includes("%") ? decodeURIComponent(a.name) : a.name}
              </button>
              <span className="muted small ellipsis grow">{a.stored ? tr("{fileSize} · stored in Zomello", { fileSize: fileSize(a.size) }) : display(a)}</span>
              {local && inTauri && (
                <button className="btn sm ghost" title={tr("Copy the file into Zomello so it keeps working if the original moves")} onClick={() => storeLinkedFile(card.id, a.id)}>
                  <Download size={12} />{" "}{tr("Copy in")}
                </button>
              )}
              <button className="icon-btn tiny" title={tr("Remove")} onClick={() => remove(a)}>
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="row gap-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const url = link.url.trim();
          if (!url) return;
          const name = link.name.trim() || decodeURIComponent(url.split(/[\\/]/).filter(Boolean).pop() || url);
          updateCard(card.id, { attachments: [...card.attachments, { id: uid(), name, url, addedAt: Date.now() }] });
          setLink({ name: "", url: "" });
        }}
      >
        <input
          className="add-input grow"
          placeholder={tr("Paste a link (https://…) or a file path")} spellCheck={false}
          value={link.url}
          onChange={(e) => setLink({ ...link, url: e.target.value })}
        />
        <input
          className="add-input"
          style={{ width: 140 }}
          placeholder={tr("Name (optional)")}
          value={link.name}
          onChange={(e) => setLink({ ...link, name: e.target.value })}
        />
        <button className="btn sm" type="submit">
          {tr("Add")}
        </button>
      </form>
      {!isPhoneOrTablet && (
        <p className="muted small drop-tip">
          <Upload size={11} />{" "}{tr("Tip: drag files from your file manager anywhere onto this card.")}
        </p>
      )}
      {preview && (
        <Lightbox
          images={images}
          startId={preview}
          coverId={card.coverImage}
          onCover={(id) => updateCard(card.id, { coverImage: card.coverImage === id ? null : id })}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

/** In-app image preview with arrow-key navigation. */
function Lightbox({
  images,
  startId,
  coverId,
  onCover,
  onClose,
}: {
  images: Attachment[];
  startId: ID;
  coverId: ID | null;
  onCover: (id: ID) => void;
  onClose: () => void;
}) {
  const [i, setI] = useState(Math.max(0, images.findIndex((a) => a.id === startId)));
  const [zoomed, setZoomed] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const a = images[i];
  const step = (d: number) => {
    setZoomed(false);
    setI((x) => (x + d + images.length) % images.length);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Escape") {
        e.stopImmediatePropagation(); // close only the preview, not the card
        onClose();
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images.length, onClose]);
  if (!a) return null;
  return createPortal(
    <div className={zoomed ? "lightbox zoomed" : "lightbox"}>
      {/* Tap the picture to see it full size (and scroll around it); swipe sideways for the next one. */}
      <div
        className="lightbox-stage"
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        onTouchStart={(e) => (swipe.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null)}
        onTouchEnd={(e) => {
          const from = swipe.current;
          swipe.current = null;
          if (!from || zoomed || images.length < 2) return;
          const dx = e.changedTouches[0].clientX - from.x;
          const dy = e.changedTouches[0].clientY - from.y;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
        }}
      >
        <img src={storedSrc(a.url)} alt={a.name} onClick={() => setZoomed((z) => !z)} title={zoomed ? tr("Fit to screen") : tr("Full size")} />
      </div>
      <div className="lightbox-bar">
        <span className="ellipsis grow lightbox-name">
          {a.name} <span className="muted">· {fileSize(a.size)}{images.length > 1 ? tr(" · {i} of {total}", { i: i + 1, total: images.length }) : ""}</span>
        </span>
        <button className="btn sm" onClick={() => onCover(a.id)}>
          <ImageIcon size={13} /> {coverId === a.id ? tr("Remove as cover") : tr("Use as cover")}
        </button>
        <button className="btn sm" onClick={() => openStored(a.url)}>
          <ExternalLink size={13} />{" "}{tr("Open in app")}
        </button>
        <button className="btn sm" onClick={() => void saveStoredFile(a.url, a.name)} title={tr("Save a copy on this device")}>
          <Download size={13} />{" "}{tr("Download")}
        </button>
        <button className="icon-btn" onClick={onClose} title={tr("Close (Esc)")}>
          <X size={18} />
        </button>
      </div>
      {images.length > 1 && (
        <>
          <button className="lightbox-nav prev" onClick={() => step(-1)} title={tr("Previous (←)")}>
            <ChevronLeft size={28} />
          </button>
          <button className="lightbox-nav next" onClick={() => step(1)} title={tr("Next (→)")}>
            <ChevronRight size={28} />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}

function ActivitySection({ card, tools }: { card: Card; tools?: React.ReactNode }) {
  const lists = useStore((s) => s.data.lists);
  const boards = useStore((s) => s.data.boards);
  const me = useStore((s) => s.data.settings.me);
  const [all, setAll] = useState(false);
  const items = [...card.activity].reverse();
  const shown = all ? items : items.slice(0, 6);
  const listName = (id?: string | null) => (id && lists[id]?.title) || tr("a deleted bucket");
  const boardName = (id?: string | null) => (id && boards[id]?.title) || tr("a deleted board");
  const date = (v?: string | null) => (v ? prettyDate(v) : "none");

  const describe = (a: Activity): React.ReactNode => {
    switch (a.kind) {
      case "created": return tr("Created this task");
      case "moved": return <>{tr("Moved from")}{" "}<b>{listName(a.from)}</b>{" "}{tr("to")}{" "}<b>{listName(a.to)}</b></>;
      case "board": return <>{tr("Moved from board")}{" "}<b>{boardName(a.from)}</b>{" "}{tr("to")}{" "}<b>{boardName(a.to)}</b></>;
      case "progress":
        return a.to === "completed" ? <>{tr("Marked")}{" "}<b>{tr("complete")}</b></> : <>{tr("Progress set to")}{" "}<b>{progressMeta(a.to as Progress).name}</b></>;
      case "priority": return <>{tr("Priority changed to")}{" "}<b>{priorityMeta(a.to as Priority, boards[card.boardId]).name}</b></>;
      case "due": return a.to ? <>{tr("Due date set to")}{" "}<b>{date(a.to)}</b>{a.from ? <>{" "}{trx("(was {date})", { date: date(a.from) })}</> : null}</> : tr("Removed the due date");
      case "archived": return tr("Archived");
      case "restored": return tr("Restored from the archive");
      case "assigned": return <>{tr("Assigned to")}{" "}<b>{a.to}</b></>;
      case "unassigned": return <>{tr("Unassigned")}{" "}<b>{a.from}</b></>;
      case "renamed": return <>{trx("Renamed from “{from}”", { from: a.from })}</>;
    }
  };

  return (
    <section>
      <h4>
        <ActivityIcon size={15} />{" "}{tr("Activity")}
        <span className="grow" />
        {tools}
      </h4>
      {items.length === 0 ? (
        <p className="muted small">{tr("Changes to this task will be recorded here.")}</p>
      ) : (
        <ul className="activity">
          {shown.map((a, i) => (
            <li key={i}>
              <span className="activity-dot" />
              <span className="grow">
                {describe(a)}
                {a.rule && <span className="muted">{" "}{trx("· bucket rule in {listName}", { listName: listName(a.rule) })}</span>}
                {a.by && a.by !== me && <span className="muted"> · {a.by}</span>}
              </span>
              <span className="muted small" title={format(a.at, "PPpp")}>
                {timeAgo(a.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {items.length > 6 && (
        <button className="btn ghost sm" onClick={() => setAll(!all)}>
          {all ? tr("Show less") : tr("Show all {itemsCount}", { itemsCount: items.length })}
        </button>
      )}
    </section>
  );
}

function TimeTracker({ card }: { card: Card }) {
  const running = card.time.some((t) => t.end === null);
  const now = useNow(1000);
  const total = trackedMs(card, now);
  const focus = useStore((s) => s.focus);
  const focusMinutes = useStore((s) => s.data.settings.focusMinutes);
  const { startTimer, stopTimer, addTime, deleteTimeEntry, updateCard, resetTime, startFocus } = useStore.getState();
  const [manual, setManual] = useState("");
  const [showLog, setShowLog] = useState(false);
  const [custom, setCustom] = useState("");
  const pct = card.estimate ? Math.min(100, (total / (card.estimate * 60_000)) * 100) : 0;
  const focusHere = focus?.cardId === card.id;

  return (
    <div className="time-tracker">
      <div className="row gap-sm">
        <span className={`time-total ${running ? "running" : ""}`} title={tr("Total time tracked on this task")}>
          {formatDuration(total, true)}
        </span>
        {card.estimate ? <span className="muted small">/ {formatDuration(card.estimate * 60_000)}</span> : null}
        <span className="grow" />
        {running ? (
          <button className="btn sm" onClick={stopTimer} title={tr("Pause (the time so far is kept)")}>
            <Pause size={13} />{" "}{tr("Pause")}
          </button>
        ) : (
          <button className="btn sm primary" onClick={() => startTimer(card.id)}>
            <Play size={13} /> {total > 0 ? tr("Resume") : tr("Start")}
          </button>
        )}
      </div>
      {card.estimate ? (
        <div className={`progress-bar ${total > card.estimate * 60_000 ? "over" : ""}`}>
          <span style={{ width: `${pct}%` }} />
        </div>
      ) : null}

      <div className="focus-row">
        <span className="small muted">
          <Hourglass size={12} />{" "}{tr("Focus")}
        </span>
        {focusHere ? (
          <span className="small">{tr("running in the sidebar")}</span>
        ) : (
          <>
            {[10, 15, 25, 30].map((m) => (
              <button key={m} className={`chip-btn ${m === focusMinutes ? "default" : ""}`} onClick={() => startFocus(m, card.id)}>
                {m}m
              </button>
            ))}
            <input
              className="focus-custom"
              placeholder={tr("min")}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                const m = parseDuration(custom);
                if (e.key === "Enter" && m) {
                  startFocus(m, card.id);
                  setCustom("");
                }
              }}
              title={tr("Custom length, e.g. 45 or 1h, then Enter to start")}
            />
          </>
        )}
      </div>

      <form
        className="row gap-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const m = parseDuration(manual);
          if (m) addTime(card.id, m);
          setManual("");
        }}
      >
        <input className="grow" placeholder={tr("Log time: 1h30m, 45m…")} value={manual} onChange={(e) => setManual(e.target.value)} />
      </form>
      <div className="row gap-sm">
        <Timer size={13} className="muted" />
        <span className="small muted">{tr("Estimate")}</span>
        <CommitInput
          className="grow"
          placeholder={tr("e.g. 3h")}
          value={card.estimate ? formatDuration(card.estimate * 60_000).replace(" ", "") : ""}
          onCommit={(v) => updateCard(card.id, { estimate: parseDuration(v) })}
        />
      </div>
      {card.time.length > 0 && (
        <div className="row gap-sm">
          <button className="btn ghost sm" onClick={() => setShowLog(!showLog)}>
            {showLog ? tr("Hide") : tr("Show")}{" "}{trx("log ({timeCount})", { timeCount: card.time.length })}
          </button>
          <span className="grow" />
          <button
            className="btn ghost sm"
            title={tr("Clear all tracked time on this task")}
            onClick={() => {
              if (running) stopTimer();
              resetTime(card.id);
              useStore.getState().toast(tr("Time reset"), { undo: true });
            }}
          >
            <RotateCcw size={12} />{" "}{tr("Reset")}
          </button>
        </div>
      )}
      {showLog && (
        <ul className="time-log">
          {[...card.time].reverse().map((t) => (
            <li key={t.id}>
              <span className="grow small">{format(t.start, "MMM d, HH:mm")}</span>
              <span className="small">{t.end ? formatDuration(t.end - t.start) : "running"}</span>
              <button className="icon-btn tiny" title={tr("Delete this time entry")} aria-label={tr("Delete this time entry")} onClick={() => deleteTimeEntry(card.id, t.id)}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CoverEditor({ card }: { card: Card }) {
  const updateCard = useStore((s) => s.updateCard);
  const images = card.attachments.filter((a) => a.stored && isImage(a.name, a.mime));
  const set = (patch: Partial<Card>) => updateCard(card.id, patch);
  return (
    <div className="cover-editor">
      <ColorPicker value={card.coverImage ? null : card.cover} onChange={(cover) => set({ cover, coverImage: null })} allowNone />
      {images.length > 0 && (
        <div className="cover-thumbs">
          {images.map((a) => (
            <button
              key={a.id}
              className={card.coverImage === a.id ? "sel" : ""}
              onClick={() => set({ coverImage: card.coverImage === a.id ? null : a.id })}
            >
              <img src={storedSrc(a.url)} alt={a.name} />
            </button>
          ))}
        </div>
      )}
      {(card.cover || card.coverImage) && (
        <div className="seg">
          {(["strip", "full"] as const).map((sz) => (
            <button key={sz} className={card.coverSize === sz ? "active" : ""} onClick={() => set({ coverSize: sz })}>
              {sz === "strip" ? tr("Strip") : tr("Full card")}
            </button>
          ))}
        </div>
      )}
      {images.length === 0 && <span className="muted small">{tr("Attach an image to use it as a cover.")}</span>}
    </div>
  );
}

const VIA_TEXT = {
  checklist: tr("Opened from a checklist item in"),
  link: tr("Opened from a linked task in"),
  parent: tr("Opened from a sub-task of"),
} as const;

/** Shown when a card was opened by following a link from another card. */
function TrailBar({ cardId }: { cardId: ID }) {
  const trail = useStore((s) => s.cardTrail);
  const cards = useStore((s) => s.data.cards);
  const cardBack = useStore((s) => s.cardBack);
  const last = trail[trail.length - 1];
  const from = cards[last.cardId];
  return (
    <div className="trail-bar">
      <button className="btn sm trail-back" onClick={() => cardBack()} title={tr("Back (Alt+←)")}>
        <ArrowLeft size={14} />{" "}{tr("Back")}
      </button>
      <div className="trail-text">
        <span className="muted small">{VIA_TEXT[last.via]}</span>
        <nav className="crumbs" aria-label={tr("Cards you came through")}>
          {trail.map((step, i) => (
            <span key={i} className="crumb">
              <button onClick={() => cardBack(i)}>{cards[step.cardId]?.title ?? tr("deleted card")}</button>
              <ChevronRight size={12} />
            </span>
          ))}
          <span className="crumb current" aria-current="page">
            {cards[cardId]?.title}
          </span>
        </nav>
      </div>
      <span className="grow" />
      {from && <span className="muted small hide-narrow">{tr("Alt+← to go back")}</span>}
    </div>
  );
}

function CustomFields({ card }: { card: Card }) {
  const board = useStore((s) => s.data.boards[card.boardId]);
  const updateCard = useStore((s) => s.updateCard);
  const setValue = (f: FieldDef, v: Card["fields"][string]) => updateCard(card.id, { fields: { ...card.fields, [f.id]: v } });
  return (
    <div className="custom-fields">
      {board.fields.map((f) => {
        const v = card.fields[f.id] ?? null;
        return (
          <label key={f.id} className="custom-field">
            <span className="cf-name">{f.name}</span>
            {f.type === "checkbox" ? (
              <input type="checkbox" checked={!!v} onChange={(e) => setValue(f, e.target.checked)} />
            ) : f.type === "select" ? (
              <select
                value={(v as string) ?? ""}
                onChange={(e) => setValue(f, e.target.value || null)}
                style={{ borderColor: f.options.find((o) => o.id === v)?.color }}
              >
                <option value="">{tr("None")}</option>
                {f.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === "date" ? (
              <input type="date" value={(v as string) ?? ""} onChange={(e) => setValue(f, e.target.value || null)} />
            ) : (
              <span className="row gap-sm">
                <CommitInput
                  className="grow"
                  type={f.type === "number" ? "number" : f.type === "url" ? "url" : "text"}
                  value={v == null ? "" : String(v)}
                  placeholder={f.type === "url" ? "https://…" : "—"}
                  spellCheck={false}
                  onCommit={(text) => {
                    const raw = text.trim();
                    const next = raw === "" ? null : f.type === "number" ? Number(raw) : raw;
                    if (next !== v) setValue(f, next);
                  }}
                />
                {f.type === "url" && v && (
                  <button type="button" className="icon-btn tiny" title={tr("Open link")} onClick={() => openExternal(String(v))}>
                    <ExternalLink size={13} />
                  </button>
                )}
              </span>
            )}
          </label>
        );
      })}
      <button className="btn sm ghost" onClick={() => useStore.getState().setOverlay({ customizeBoardId: card.boardId })}>
        <SlidersHorizontal size={13} />{" "}{tr("Manage fields")}
      </button>
    </div>
  );
}
