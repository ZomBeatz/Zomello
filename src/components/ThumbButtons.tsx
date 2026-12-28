import { useRef } from "react";
import { ChevronLeft, PanelLeft, PanelLeftClose } from "lucide-react";
import { useDuo } from "../duo";
import { goBack } from "../routing";
import { useStore } from "../store";
import { BoardViewButtons } from "./BoardPage";
import { UnreadBadge, useTopButtons } from "./topButtons";
import { tr } from "../i18n";

/**
 * iPhone Duo: one bar within reach of a thumb, with the board's views, what's in the top bar on other phones (inbox,
 * search, quick add), the side menu and Back. It sits in the empty column under the clock (or beside the camera, with
 * the outside screen held sideways: no room for the views there, they stay at the top), so it never covers anything.
 * Unfolded upright there's no such column: it floats at the bottom center, and the page leaves room at its end to
 * scroll clear of it.
 */
export function ThumbButtons({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const duo = useDuo();
  const topButtons = useTopButtons();
  const board = useStore((s) => (s.route.page === "board" ? s.data.boards[s.route.boardId] : undefined));
  // Pressing anywhere outside an open menu closes it already: that was this press's one step back.
  const closedMenu = useRef(false);
  if (!duo) return null;
  return (
    <div className={`thumb-buttons ${duo === "upright" ? "across" : ""}`}>
      {board && duo !== "cover-turned" && <BoardViewButtons board={board} />}
      {topButtons.map((b) => (
        <button key={b.key} className={`thumb-top ${b.key === "inbox" ? "phone-inbox" : ""}`} aria-label={b.label} onClick={b.onClick}>
          {b.icon}
          <UnreadBadge n={b.count} />
        </button>
      ))}
      <button className="thumb-menu" aria-label={tr("Menu")} aria-expanded={menuOpen} onClick={onMenu}>
        {menuOpen ? <PanelLeftClose size={20} /> : <PanelLeft size={20} />}
      </button>
      <button
        aria-label={tr("Back")}
        onPointerDown={() => (closedMenu.current = !!document.querySelector(".ctx-menu, .popover"))}
        onClick={() => {
          if (!closedMenu.current) goBack();
          closedMenu.current = false;
        }}
      >
        <ChevronLeft size={24} />
      </button>
    </div>
  );
}
