import { Bot, LayoutTemplate, Trash2, X } from "lucide-react";
import { featureOn } from "../features";
import { BOARD_TEMPLATES, type BoardTemplate } from "../boardTemplates";
import { useStore } from "../store";
import { InlineEdit, Modal } from "./ui";
import { tr } from "../i18n";

/** Home > Start from a template: your own templates (board menu > Save as template) and ready-made boards. */
export function BoardTemplates() {
  const mine = useStore((s) => s.data.boardTemplates);
  const close = () => useStore.getState().setOverlay({ templatesOpen: false });
  const use = (t: BoardTemplate) => {
    const st = useStore.getState();
    const taken = Object.values(st.data.boards).map((b) => b.title);
    let title = t.name;
    for (let n = 2; taken.includes(title); n++) title = `${t.name} (${n})`;
    const id = st.createBoard(title, undefined, t.id);
    close();
    st.navigate({ page: "board", boardId: id });
    st.toast(tr("Made “{title}” from a template. Rename it, or change anything you like.", { title }), { undo: true });
  };
  const remove = (t: BoardTemplate) => {
    const st = useStore.getState();
    st.deleteBoardTemplate(t.id);
    st.toast(tr("Deleted the template “{name}”", { name: t.name }), { undo: true });
  };
  /** Opens Ask AI on "Plan a new board". If AI tools are off, this click turns them on (and says how to undo it). */
  const planWithAi = () => {
    const st = useStore.getState();
    const s = st.data.settings;
    if (!featureOn(s, "ai")) {
      st.updateSettings({ features: { ...s.features, ai: true } });
      st.toast(tr("AI tools are on. You can turn them off in Settings > Features."));
    }
    st.setOverlay({ templatesOpen: false, aiDialog: { task: "newBoard" } });
  };
  const buckets = (t: BoardTemplate) => (
    <span className="template-buckets">
      {t.lists.map((l, i) => (
        <span key={i}>{l.name}</span>
      ))}
    </span>
  );
  return (
    <Modal onClose={close} width={760}>
      <header className="customize-head">
        <h2>
          <LayoutTemplate size={18} />{" "}{tr("Start from a template")}
        </h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        {mine.length > 0 && (
          <>
            <h3 className="template-heading">{tr("Your templates")}</h3>
            <div className="template-grid">
              {mine.map((t) => {
                const cards = t.lists.reduce((n, l) => n + l.cards.length, 0);
                return (
                  <div key={t.id} className="template-tile mine" style={{ "--c": t.color } as React.CSSProperties}>
                    <span className="template-name">
                      <span aria-hidden>{t.icon}</span>
                      <InlineEdit className="grow" value={t.name} onSave={(name) => name.trim() && useStore.getState().renameBoardTemplate(t.id, name.trim())} />
                      <button className="icon-btn tiny" title={tr("Delete template")} aria-label={tr("Delete the template {name}", { name: t.name })} onClick={() => remove(t)}>
                        <Trash2 size={13} />
                      </button>
                    </span>
                    <span className="muted small">
                      {t.about || `${t.lists.length === 1 ? tr("1 bucket") : tr("{n} buckets", { n: t.lists.length })}, ${cards === 1 ? tr("1 card") : tr("{n} cards", { n: cards })}`}
                    </span>
                    {buckets(t)}
                    <button className="btn sm" onClick={() => use(t)}>
                      {tr("Make a board")}
                    </button>
                  </div>
                );
              })}
            </div>
            <h3 className="template-heading">{tr("Ready-made")}</h3>
          </>
        )}
        <div className="template-grid">
          <button className="template-tile ai" onClick={planWithAi}>
            <span className="template-name">
              <Bot size={16} /> {tr("Plan it with AI")}
            </span>
            <span className="muted small">{tr("Say what it's for, answer a few questions, and any AI drafts the whole board: buckets, labels and cards. You check it before anything is made.")}</span>
          </button>
          {BOARD_TEMPLATES.map((t) => (
            <button key={t.id} className="template-tile" style={{ "--c": t.color } as React.CSSProperties} onClick={() => use(t)}>
              <span className="template-name">
                <span aria-hidden>{t.icon}</span> {t.name}
              </span>
              <span className="muted small">{t.about}</span>
              {buckets(t)}
            </button>
          ))}
        </div>
        {mine.length === 0 && <p className="muted small template-hint">{tr("To make your own, open a board's menu and choose Save as template.")}</p>}
      </div>
    </Modal>
  );
}
