import { useState } from "react";
import { LayoutTemplate } from "lucide-react";
import { create } from "zustand";
import type { ID } from "../types";
import { useStore } from "../store";
import { Modal } from "./ui";
import { tr } from "../i18n";

/** Board menu > Save as template…: a name, and what goes in besides the buckets and labels. */
export const useSaveTemplate = create<{ boardId: ID | null }>(() => ({ boardId: null }));
export const openSaveTemplate = (boardId: ID) => useSaveTemplate.setState({ boardId });

export function SaveTemplateHost() {
  const boardId = useSaveTemplate((s) => s.boardId);
  const board = useStore((s) => (boardId ? s.data.boards[boardId] : undefined));
  if (!board) return null;
  return <SaveTemplateDialog key={board.id} boardId={board.id} title={board.title} onClose={() => useSaveTemplate.setState({ boardId: null })} />;
}

function SaveTemplateDialog({ boardId, title, onClose }: { boardId: ID; title: string; onClose: () => void }) {
  const [name, setName] = useState(title);
  const [cards, setCards] = useState(true);
  const [rules, setRules] = useState(true);
  const [look, setLook] = useState(true);
  const save = () => {
    const st = useStore.getState();
    const n = name.trim() || title;
    st.saveBoardTemplate(boardId, n, { cards, rules, look });
    st.toast(tr("Saved “{title}” as a template: + Board > Start from a template.", { title: n }), { undo: true });
    onClose();
  };
  const parts: [string, string, boolean, (on: boolean) => void][] = [
    [tr("Cards"), tr("The open cards: titles, descriptions, labels, priority and checklists (unticked)"), cards, setCards],
    [tr("Bucket rules"), tr("What each bucket does to cards (automations), except who they're assigned to"), rules, setRules],
    [tr("Look"), tr("Background color, what cards show, hidden card sections and priorities"), look, setLook],
  ];
  return (
    <Modal onClose={onClose} width={460} className="save-template">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h3>
          <LayoutTemplate size={18} /> {tr("Save as template")}
        </h3>
        <label className="st-field">
          {tr("Name")}
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
        <div className="st-parts">
          <span>{tr("Include")}</span>
          <p className="muted small">{tr("The buckets and labels always come along. Dates, people, comments, files and finished cards stay behind.")}</p>
          {parts.map(([label, about, on, set]) => (
            <label key={label} className="check-row save-template-part">
              <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
              <span>
                <b>{label}</b>
                <small className="muted">{about}</small>
              </span>
            </label>
          ))}
        </div>
        <div className="st-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="btn primary">
            {tr("Save template")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
