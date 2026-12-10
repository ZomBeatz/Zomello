import { EyeOff } from "lucide-react";
import type { Board, CardSection } from "../types";
import { useStore } from "../store";
import { isServer, myLevel } from "../server";
import { SECTIONS } from "./BoardCustomize";
import { tr } from "../i18n";

/** Whether you can change what this board's cards show (not where you can only view or check things off). */
export function useCanShapeCards(board: Board): boolean {
  const person = useStore((s) => s.data.person);
  const level = person ? board.share?.[person] : isServer ? myLevel(board) : undefined;
  return !level || level === "edit";
}

const partName = (part: CardSection) => SECTIONS.find((x) => x.key === part)?.name ?? part;

/** The eye on a part of the card window: hides that part on every card of the board (Customize brings it back). */
export function HidePart({ board, part, className = "" }: { board: Board; part: CardSection; className?: string }) {
  const label = tr("Hide “{part}” on this board's cards", { part: partName(part) });
  return (
    <button
      type="button"
      className={`icon-btn tiny hide-part ${className}`}
      title={label}
      aria-label={label}
      onClick={() => {
        const st = useStore.getState();
        const cur = st.data.boards[board.id];
        if (!cur || cur.hiddenSections.includes(part)) return;
        st.updateBoard(board.id, { hiddenSections: [...cur.hiddenSections, part] });
        st.toast(tr("“{part}” is hidden on this board's cards. Bring it back in Customize.", { part: partName(part) }), { undo: true });
      }}
    >
      <EyeOff size={13} />
    </button>
  );
}

/** Customize board, opened at its list of card parts. */
export function openCardParts(boardId: string) {
  useStore.getState().setOverlay({ customizeBoardId: boardId });
  // Straight to the list, once the window is there.
  let tries = 0;
  const go = () => {
    const el = document.getElementById("customize-card-parts");
    if (el) el.scrollIntoView({ block: "start" });
    else if (tries++ < 20) setTimeout(go, 50);
  };
  setTimeout(go, 0);
}
