import { FileUp, MousePointerClick } from "lucide-react";
import { useDrop } from "../fileDrop";
import { useStore } from "../store";
import { tr, trx } from "../i18n";

/** Full-window hint shown while something is dragged in from outside the app. */
export function DropOverlay() {
  const { active, mode, cardId } = useDrop();
  const title = useStore((s) => (cardId ? s.data.cards[cardId]?.title : undefined));
  if (!active || mode === "zone") return null;
  if (mode === "tile")
    return (
      <div className="drop-banner">
        <FileUp size={16} />{" "}{tr("Drop to attach to")}{" "}<b>“{title}”</b>
      </div>
    );
  return (
    <div className={`drop-overlay ${mode}`}>
      <div className="drop-panel">
        {mode === "card" ? (
          <>
            <FileUp size={40} />
            <b>{tr("Drop to attach")}</b>
            <span>{trx("to “{title}”", { title })}</span>
            <small>{tr("Files are copied into Zomello · links are saved as links")}</small>
          </>
        ) : (
          <>
            <MousePointerClick size={36} />
            <b>{tr("Drop onto a card")}</b>
            <span>{tr("Hover the card you want, or open a card first and drop anywhere.")}</span>
          </>
        )}
      </div>
    </div>
  );
}
