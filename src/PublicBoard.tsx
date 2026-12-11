import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheckSquare, Calendar } from "lucide-react";
import type { Board, Card, Label, List } from "./types";
import { PROGRESS } from "./utils";
import { PriorityBadge } from "./components/ui";
import { LogoMark } from "./components/Logo";
import { tr } from "./i18n";

/**
 * A board's public link on a Zomello Server (/p/<token>): read-only, no account. The server sends only the
 * board's name, look, buckets and open cards (no people, comments, files or history); see sharing.rs.
 */
type View = {
  board: Pick<Board, "title" | "description" | "color" | "icon" | "labels" | "priorities" | "background">;
  lists: Pick<List, "id" | "title" | "order">[];
  cards: (Pick<Card, "id" | "listId" | "title" | "description" | "labelIds" | "priority" | "progress" | "startDate" | "dueDate" | "order"> & {
    checklist: { text: string; done: boolean }[];
  })[];
};

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

function PublicBoard({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/public/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || tr("This link doesn't work any more."));
        setView(j as View);
        document.title = `${(j as View).board.title} · Zomello`;
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [token]);

  if (error)
    return (
      <div className="public-empty">
        <LogoMark size={40} />
        <p>{error}</p>
      </div>
    );
  if (!view) return <div className="public-empty muted">{tr("Loading…")}</div>;

  const { board } = view;
  const label = (id: string): Label | undefined => board.labels?.find((l) => l.id === id);
  const bg = board.background && (board.background.type === "color" || board.background.type === "gradient") ? board.background.value : undefined;
  const card = view.cards.find((c) => c.id === open);
  return (
    <div className="public-board" style={bg ? { background: bg } : undefined}>
      <header className="public-head">
        <span className="public-dot" style={{ background: board.color }} />
        <h1>
          {board.icon ? `${board.icon} ` : ""}
          {board.title}
        </h1>
        <span className="public-tag muted small">{tr("View only")}</span>
        <span className="grow" />
        <span className="public-brand muted small">
          <LogoMark size={18} /> {tr("Made with Zomello")}
        </span>
      </header>
      {board.description && <p className="public-about muted">{board.description.split("\n")[0]}</p>}
      <div className="public-lists">
        {[...view.lists].sort(byOrder).map((l) => {
          const cards = view.cards.filter((c) => c.listId === l.id).sort(byOrder);
          return (
            <section key={l.id} className="public-list">
              <h2>
                {l.title} <span className="muted small">{cards.length}</span>
              </h2>
              {cards.map((c) => {
                const done = c.checklist.filter((i) => i.done).length;
                return (
                  <button key={c.id} className={`public-card ${c.progress === "completed" ? "done" : ""}`} onClick={() => setOpen(c.id)}>
                    {c.labelIds?.length > 0 && (
                      <span className="public-labels">
                        {c.labelIds.map((id) => label(id)).filter(Boolean).map((lb) => (
                          <span key={lb!.id} className="public-label" style={{ background: lb!.color }}>
                            {lb!.name}
                          </span>
                        ))}
                      </span>
                    )}
                    <span className="public-title">{c.title}</span>
                    <span className="public-badges">
                      {c.priority && c.priority !== "medium" && <PriorityBadge priority={c.priority} board={board} />}
                      {c.dueDate && (
                        <span className="badge">
                          <Calendar size={12} /> {new Date(`${c.dueDate}T00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                        </span>
                      )}
                      {c.checklist.length > 0 && (
                        <span className="badge">
                          <CheckSquare size={12} /> {done}/{c.checklist.length}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
      {card && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)} onKeyDown={(e) => e.key === "Escape" && setOpen(null)}>
          <div className="modal public-detail" role="dialog" aria-modal="true" aria-label={card.title}>
            <h3>{card.title}</h3>
            <p className="muted small">
              {PROGRESS.find((p) => p.id === card.progress)?.name}
              {card.dueDate ? ` · ${tr("Due")} ${new Date(`${card.dueDate}T00:00`).toLocaleDateString()}` : ""}
            </p>
            {card.description && <p className="public-desc">{card.description}</p>}
            {card.checklist.length > 0 && (
              <ul className="public-checklist">
                {card.checklist.map((i, n) => (
                  <li key={n} className={i.done ? "done" : ""}>
                    <input type="checkbox" checked={i.done} readOnly tabIndex={-1} /> {i.text}
                  </li>
                ))}
              </ul>
            )}
            <div className="row">
              <span className="grow" />
              <button className="btn" autoFocus onClick={() => setOpen(null)}>
                {tr("Close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function startPublicBoard(token: string) {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <PublicBoard token={token} />
    </StrictMode>,
  );
}
