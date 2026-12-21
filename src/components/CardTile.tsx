import { memo } from "react";
import { differenceInCalendarDays } from "date-fns";
import {
  AlignLeft, Ban, PenLine, Calendar, CheckSquare, CornerDownRight, Flag, Hourglass, Image as ImageIcon, Link2, ListTree, MessageSquare, Octagon, Paperclip, Repeat, Timer, ZapOff,
} from "lucide-react";
import type { BadgeKey, BadgeMode, Board, Card, ID } from "../types";
import { useStore } from "../store";
import { useFeature } from "../features";
import { refText } from "../refs";
import { queuePlace } from "../assign";
import {
  agingLevel, checklistStats, describeRecurrence, dueStatus, formatDuration, formatFieldValue, fromISO, isBlocked, isImage,
  parentIndex, plainText, prettyDateTime, priorityMeta, subtaskIds, timeAgo, trackedMs,
} from "../utils";
import { storedSrc } from "../storage";
import { Avatar, PriorityBadge, ProgressIcon } from "./ui";
import { openCardMenu } from "./ContextMenu";
import { clearHoverLinks, hoverLinks, useLinkHover } from "../linkHover";
import { openLinked } from "./LinkedSheet";
import { tickItem, toggleDone } from "../blocked";
import { tr, trx } from "../i18n";

/** Tag shown on a card while a connected card is hovered: how it relates to the hovered card. */
const REL_LABEL = {
  parent: tr("Parent"),
  child: tr("Sub-task"),
  blocker: tr("Blocks it"),
  blocked: tr("Blocked by it"),
  related: tr("Related"),
} as const;

/** Boards made before "Pictures" and "Created by" were options don't have them: off. */
const PICTURES_OFF: Partial<Record<BadgeKey, BadgeMode>> = { images: "off", creator: "off" };

/** The card under the mouse, for hover keyboard shortcuts (see shortcuts.ts). */
export let hoveredCardId: ID | null = null;
/** The card last picked by a click, where a Shift+click range starts. */
let rangeStart: ID | null = null;

/** Cards on screen in reading order (bucket by bucket), so a range follows what you see. */
export const cardsOnScreen = () =>
  [...new Set([...document.querySelectorAll<HTMLElement>(".board-content .card-tile[data-card-id]")].map((el) => el.dataset.cardId!))];

function relativeDue(c: Card): string {
  if (!c.dueDate) return "";
  const d = differenceInCalendarDays(fromISO(c.dueDate), new Date());
  if (c.progress === "completed") return "done";
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return tr("1 day late");
  return d < 0 ? tr("{n} days late", { n: -d }) : tr("in {d} days", { d });
}

export const CardTile = memo(function CardTile({
  card,
  board,
  bucketName,
  dragging,
  dragHelp,
}: {
  card: Card;
  board: Board;
  /** Shown when the board isn't grouped by bucket. */
  bucketName?: string;
  dragging?: boolean;
  /** The id of the "how to drag" text screen readers get, when the card can be dragged. */
  dragHelp?: string;
}) {
  const openCard = useStore((s) => s.openCard);
  // Titles of the unfinished cards this one waits on (newline-joined, so the selector stays cheap to compare).
  const blockers = useStore((s) =>
    card.progress !== "completed" && isBlocked(card, s.data.cards)
      ? card.links
          .filter((l) => l.type === "blockedBy" && s.data.cards[l.cardId] && s.data.cards[l.cardId].progress !== "completed")
          .map((l) => s.data.cards[l.cardId].title)
          .join("\n")
      : "",
  );
  const blocked = !!blockers;
  const linkedTitles = useStore((s) =>
    board.display.badges.links === "full"
      ? card.links
          .map((l) => s.data.cards[l.cardId] && `${l.type === "blocks" ? tr("Blocks") : l.type === "blockedBy" ? tr("Blocked by") : tr("Related")}: ${s.data.cards[l.cardId].title}`)
          .filter(Boolean)
          .join("\n")
      : "",
  );
  // Cards that have this one as a sub-task (newline-joined titles, so the selector stays cheap to compare).
  const parentTitles = useStore((s) => (parentIndex(s.data.cards).get(card.id) ?? []).map((p) => p.title).join("\n"));
  const linkRole = useLinkHover((s) => s.roles[card.id]);
  const selected = useStore((s) => s.selected.includes(card.id));
  const isLinkSource = useLinkHover((s) => s.source === card.id);
  const subIds = subtaskIds(card);
  const subDone = card.checklist.filter((i) => i.cardId && i.done).length;
  const relCount = (t: string) => card.links.filter((l) => l.type === t).length;
  // The bucket can override the board's "Show on cards" settings, and the card can override both.
  const listBadges = useStore((s) => s.data.lists[card.listId]?.badges);
  const mode: Record<BadgeKey, BadgeMode> = { ...PICTURES_OFF, ...board.display.badges, ...listBadges, ...card.badges };
  // Who made it: the card's "created" entry names them on boards more than one person works on.
  const creator = mode.creator === "off" ? undefined : card.activity.find((a) => a.kind === "created")?.by;
  const pictures = mode.images === "off" ? [] : card.attachments.filter((a) => a.stored && isImage(a.name, a.mime) && a.id !== card.coverImage);
  const labels = board.labels.filter((l) => card.labelIds.includes(l.id));
  const pri = priorityMeta(card.priority, board);
  // Auto-assign's queue: only cards with no one, in a bucket with the rule.
  const waitingPlace = useStore((s) => (card.assignees.length === 0 && s.data.lists[card.listId]?.autoAssign ? queuePlace(s.data, card) : 0));
  const cl = checklistStats(card);
  // The bucket can override the board's "hide ticked items on cards".
  const listHide = useStore((s) => s.data.lists[card.listId]?.hideChecked);
  const hideChecked = listHide ?? !!board.display.hideChecked;
  const shownItems = hideChecked ? card.checklist.filter((i) => !i.done) : card.checklist;
  const hiddenDone = card.checklist.length - shownItems.length;
  const maxItems = (board.display.checklistMax ?? 6) || Infinity;
  const due = dueStatus(card);
  const done = card.progress === "completed";
  const running = card.time.some((t) => t.end === null);
  const tracked = trackedMs(card);
  // With Time tracking off, tracked time stays out of sight (a running timer still shows, so it can be stopped).
  const timeOn = useFeature("time") || running;
  const coverImg = card.coverImage ? card.attachments.find((a) => a.id === card.coverImage) : undefined;
  const full = card.coverSize === "full" && (card.cover || coverImg);
  const age = board.display.aging ? agingLevel(card) : 0;
  const shownFields = board.fields.filter((f) => f.showOnCard && card.fields[f.id] != null && card.fields[f.id] !== "" && card.fields[f.id] !== false);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  // Link badges open the Linked sheet (phones can't hover to see what a card is connected to).
  const linkedProps = {
    onPointerDown: stop,
    onClick: (e: React.MouseEvent) => {
      // While picking cards, a tap anywhere on the card picks it.
      if (e.ctrlKey || e.metaKey || e.shiftKey || useStore.getState().selected.length || useStore.getState().selecting) return;
      e.stopPropagation();
      openLinked(card.id);
    },
  };

  return (
    <div
      className={[
        "card-tile",
        dragging && "dragging",
        done && "done",
        board.display.compact && "compact",
        full && "full-cover",
        full && coverImg && "full-image",
        age && `aged-${age}`,
        linkRole && `link-role link-${linkRole}`,
        isLinkSource && "link-source",
        selected && "selected",
        blocked && "is-blocked",
        pri.stripe && "pri-stripe",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ ...(full && !coverImg ? { background: card.cover! } : {}), ...(pri.stripe ? { "--pri": pri.color } : {}) } as React.CSSProperties}
      data-card-id={card.id}
      data-rel-label={linkRole ? REL_LABEL[linkRole] : undefined}
      onClick={(e) => {
        // Ctrl / Shift + click picks cards for bulk actions. Once any card is picked, a plain click (or tap)
        // picks more, so phones can do it too; Esc or a click on empty space ends it.
        const st = useStore.getState();
        if (e.shiftKey && rangeStart && st.selected.includes(rangeStart)) {
          const ids = cardsOnScreen();
          const [a, b] = [ids.indexOf(rangeStart), ids.indexOf(card.id)].sort((x, y) => x - y);
          if (a >= 0) return st.selectCards(ids.slice(a, b + 1));
        }
        if (e.ctrlKey || e.metaKey || e.shiftKey || st.selected.length || st.selecting) {
          st.toggleSelected(card.id);
          rangeStart = card.id;
        } else openCard(card.id);
      }}
      onContextMenu={(e) => openCardMenu(e, card.id)}
      onMouseEnter={() => {
        hoveredCardId = card.id;
        if (mode.links !== "off") hoverLinks(card, useStore.getState().data.cards);
      }}
      onMouseLeave={() => {
        if (hoveredCardId === card.id) hoveredCardId = null;
        clearHoverLinks(card.id);
      }}
      onKeyDown={(e) => e.key === "Enter" && openCard(card.id)}
      tabIndex={0}
      role="group"
      aria-label={card.title}
      aria-describedby={dragHelp}
    >
      {coverImg ? (
        <img className="card-cover-img" src={storedSrc(coverImg.url)} alt="" draggable={false} />
      ) : (
        card.cover && !full && <div className="card-cover" style={{ background: card.cover }} />
      )}
      {labels.length > 0 &&
        (board.display.labelStyle === "bar" ? (
          <div className="card-label-bars">
            {labels.map((l) => (
              <span key={l.id} style={{ background: l.color }} title={l.name} />
            ))}
          </div>
        ) : (
          <div className="card-labels">
            {labels.map((l) => (
              <span key={l.id} className="label-pill" style={{ background: l.color }} title={l.name}>
                {l.name}
              </span>
            ))}
          </div>
        ))}
      <div className="card-title-row">
        <button
          className="progress-toggle"
          title={done ? tr("Mark not complete") : tr("Mark complete")}
          aria-label={`${done ? tr("Mark not complete") : tr("Mark complete")}: ${card.title}`}
          onPointerDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            toggleDone(card);
          }}
        >
          <ProgressIcon progress={card.progress} />
        </button>
        {/* The button that opens the card, for screen readers (a click bubbles up to the tile). A span: a real button can't be dragged everywhere. */}
        <span className="card-title" role="button" tabIndex={-1}>{card.title}</span>
      </div>

      {/* "Details" mode: the actual information, under the title */}
      {mode.description === "full" && card.description && <p className="tile-desc">{plainText(card.description).slice(0, 160)}</p>}
      {shownFields.length > 0 && (
        <div className="tile-fields">
          {shownFields.map((f) => {
            const v = card.fields[f.id];
            const opt = f.type === "select" ? f.options.find((o) => o.id === v) : undefined;
            return (
              <span key={f.id} className="tile-field" style={opt ? { borderColor: opt.color } : undefined}>
                {f.type === "checkbox" ? `✓ ${f.name}` : <><span className="muted">{f.name}:</span> {formatFieldValue(f, v)}</>}
              </span>
            );
          })}
        </div>
      )}
      {mode.checklist === "full" && cl.total > 0 && (shownItems.length > 0 || hiddenDone > 0) && (
        <ul className="tile-checklist">
          {shownItems.slice(0, maxItems).map((i) => (
            <li key={i.id} className={i.done ? "done" : ""}>
              {/* Only the checkbox is a control here; everything else opens the card like the rest of the tile. */}
              <input
                type="checkbox"
                checked={i.done}
                onPointerDown={stop}
                onClick={stop}
                onChange={() => tickItem(card.id, i.id)}
              />
              <span className="grow">{i.cardId && <CornerDownRight size={10} className="muted" />} {i.text}</span>
              <ItemLabelDots boardId={card.boardId} item={i} />
            </li>
          ))}
          {shownItems.length > maxItems && <li className="muted small">{trx("+{n} more", { n: shownItems.length - maxItems })}</li>}
          {hiddenDone > 0 && <li className="muted small tile-done-note">{trx("✓ {hiddenDone} done", { hiddenDone })}</li>}
        </ul>
      )}
      {mode.links === "full" && linkedTitles && (
        <div className="tile-list tile-links" role="button" {...linkedProps}>
          {linkedTitles.split("\n").map((t, i) => (
            <span key={i}>
              <Link2 size={11} /> {t}
            </span>
          ))}
        </div>
      )}
      {mode.attachments === "full" && card.attachments.length > 0 && (
        <div className="tile-list">
          {card.attachments.slice(0, 3).map((a) => (
            <span key={a.id}>
              <Paperclip size={11} /> {a.name}
            </span>
          ))}
          {card.attachments.length > 3 && <span className="muted">{trx("+{n} more", { n: card.attachments.length - 3 })}</span>}
        </div>
      )}
      {mode.images === "full" && pictures.length > 0 && (
        <div className="tile-pictures">
          {pictures.slice(0, 4).map((a) => (
            <img key={a.id} src={storedSrc(a.url)} alt={a.name} draggable={false} loading="lazy" />
          ))}
          {pictures.length > 4 && <span className="muted">+{pictures.length - 4}</span>}
        </div>
      )}
      {mode.notes === "full" && card.comments.length > 0 && (
        <p className="tile-note">
          <MessageSquare size={11} /> {card.comments[0].author && <b>{card.comments[0].author}: </b>}
          {plainText(refText(card.comments[0].text)).slice(0, 110)}
          <span className="muted"> · {timeAgo(card.comments[0].createdAt)}</span>
        </p>
      )}

      <div className="card-badges">
        {blocked && (
          <button className="badge rel blocked" title={tr("Waiting on:\n{blockers}", { blockers })} {...linkedProps}>
            <Ban size={12} />
            <span className="rel-text">{blockers.includes("\n") ? tr("Blocked by {nCount}", { nCount: blockers.split("\n").length }) : tr("Blocked by {blockers}", { blockers })}</span>
          </button>
        )}
        {mode.priority === "full" && <PriorityBadge priority={card.priority} board={board} showLow />}
        {mode.priority === "icon" && (board.priorities?.length || card.priority !== "medium") && (
          <span className="badge icon-only" title={`${pri.name} priority`} style={{ color: pri.color }}>
            {pri.icon && board.priorities?.length ? pri.icon : <Flag size={12} fill="currentColor" />}
          </span>
        )}
        {waitingPlace > 0 && (
          <span className="badge waiting-badge" title={tr("Auto-assign gives it to the next person with room")}>
            <Hourglass size={12} />{" "}{trx("Waiting for someone (#{waitingPlace})", { waitingPlace })}
          </span>
        )}
        {card.effort && card.effort > 1 && (
          <span className="badge subtle" title={tr("Effort")}>
            {trx("{effort} pts", { effort: card.effort })}
          </span>
        )}
        {bucketName && <span className="badge subtle">{bucketName}</span>}
        {card.skipRules && (
          <span className="badge icon-only" title={tr("Skips bucket rules")} aria-label={tr("Skips bucket rules")}>
            <ZapOff size={12} />
          </span>
        )}
        {mode.dates !== "off" && card.dueDate && (
          <span className={`badge due-${due}`}>
            <Calendar size={12} />
            {card.startDate ? tr("{start} to ", { start: prettyDateTime(card.startDate, card.startTime) }) : ""}
            {prettyDateTime(card.dueDate, card.dueTime)}
            {mode.dates === "full" && <span className="rel"> · {relativeDue(card)}</span>}
          </span>
        )}
        {mode.dates === "full" && !card.dueDate && card.startDate && (
          <span className="badge">
            <Calendar size={12} />{" "}{trx("starts {prettyDateTime}", { prettyDateTime: prettyDateTime(card.startDate, card.startTime) })}
          </span>
        )}
        {card.recurrence && (
          <span className="badge" title={describeRecurrence(card.recurrence)}>
            <Repeat size={12} />
            {mode.dates === "full" && describeRecurrence(card.recurrence)}
          </span>
        )}
        {timeOn && mode.time !== "off" && (tracked > 0 || running || (mode.time === "full" && card.estimate)) && (
          <span className={`badge ${running ? "timer-running" : ""}`} title={tr("Time tracked")}>
            <Timer size={12} />
            {formatDuration(tracked)}
            {mode.time === "full" && card.estimate ? ` / ${formatDuration(card.estimate * 60_000)}` : ""}
          </span>
        )}
        {mode.links !== "off" && parentTitles && (
          <button className="badge rel rel-parent" title={tr("Sub-task of:\n{parentTitles}", { parentTitles })} {...linkedProps}>
            <CornerDownRight size={12} />
            <span className="rel-text">{parentTitles.includes("\n") ? tr("Part of {nCount} tasks", { nCount: parentTitles.split("\n").length }) : parentTitles}</span>
          </button>
        )}
        {mode.links !== "off" && subIds.length > 0 && (
          <button className="badge rel rel-child" title={(subIds.length === 1 ? tr("1 sub-task, {subDone} done", { subDone }) : tr("{subIdsCount} sub-tasks, {subDone} done", { subIdsCount: subIds.length, subDone }))} {...linkedProps}>
            <ListTree size={12} />
            {subDone}/{subIds.length}
          </button>
        )}
        {mode.links === "icon" && relCount("blocks") > 0 && (
          <button className="badge rel rel-blocked" title={tr("Blocks other tasks")} {...linkedProps}>
            <Octagon size={12} />
            {trx("Blocks {relCount}", { relCount: relCount("blocks") })}
          </button>
        )}
        {mode.links === "icon" && relCount("relates") > 0 && (
          <button className="badge rel rel-related" title={tr("Related tasks")} {...linkedProps}>
            <Link2 size={12} />
            {relCount("relates")}
          </button>
        )}
        {mode.description === "icon" && card.description && (
          <span className="badge icon-only" title={tr("Has description")}>
            <AlignLeft size={12} />
          </span>
        )}
        {mode.checklist === "icon" && cl.total > 0 && (
          <span className={`badge ${cl.done === cl.total ? "due-done" : ""}`}>
            <CheckSquare size={12} />
            {cl.done}/{cl.total}
          </span>
        )}
        {mode.notes === "icon" && card.comments.length > 0 && (
          <span className="badge">
            <MessageSquare size={12} />
            {card.comments.length}
          </span>
        )}
        {mode.images === "icon" && pictures.length > 0 && (
          <span className="badge" title={tr("Pictures")}>
            <ImageIcon size={12} />
            {pictures.length}
          </span>
        )}
        {mode.attachments === "icon" && card.attachments.length > 0 && (
          <span className="badge">
            <Paperclip size={12} />
            {card.attachments.length}
          </span>
        )}
        {mode.creator !== "off" && creator && (
          <span className={`badge creator ${mode.creator === "full" ? "named" : ""}`} title={tr("Created by {name}", { name: creator })}>
            <PenLine size={12} />
            {mode.creator === "full" ? (
              <>
                <Avatar name={creator} size={16} /> {creator}
              </>
            ) : (
              <Avatar name={creator} size={16} />
            )}
          </span>
        )}
        {mode.assignees !== "off" && card.assignees.length > 0 && (
          <span className={`card-avatars ${mode.assignees === "full" ? "named" : ""}`}>
            {card.assignees.slice(0, mode.assignees === "full" ? 6 : 3).map((a) =>
              mode.assignees === "full" ? (
                <span key={a} className="named-avatar">
                  <Avatar name={a} size={18} /> {a}
                </span>
              ) : (
                <Avatar key={a} name={a} size={22} />
              ),
            )}
          </span>
        )}
      </div>
    </div>
  );
});

/** Small colored dots for a checklist item's labels (a linked item shows its task's labels). */
function ItemLabelDots({ boardId, item }: { boardId: ID; item: Card["checklist"][number] }) {
  const colors = useStore((s) => {
    const linked = item.cardId ? s.data.cards[item.cardId] : undefined;
    const b = s.data.boards[linked ? linked.boardId : boardId];
    const ids = linked ? linked.labelIds : item.labelIds ?? [];
    return b ? b.labels.filter((l) => ids.includes(l.id)).map((l) => `${l.color}\u0001${l.name}`).join("\u0002") : "";
  });
  if (!colors) return null;
  return (
    <span className="item-dots">
      {colors.split("\u0002").map((c) => {
        const [color, name] = c.split("\u0001");
        return <span key={c} style={{ background: color }} title={name} />;
      })}
    </span>
  );
}
