import { useRef } from "react";
import { ChevronLeft, PanelLeft, PanelLeftClose } from "lucide-react";
import { useDuo } from "../duo";
import { goBack } from "../routing";
import { UnreadBadge, useTopButtons } from "./topButtons";
import { tr } from "../i18n";

/**
 * iPhone Duo: Back and the side menu near the bottom right, within reach of a thumb. They sit in the empty column
 * under the clock (or beside the camera, with the outside screen held sideways), so they never cover anything. Unfolded upright there's no such column:
 * they float at the bottom center there, in one bar with the top bar's buttons (inbox, search, quick add). The page
 * leaves room at its end to scroll clear of it.
 */
export function ThumbButtons({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const duo = useDuo();
  const topButtons = useTopButtons();
  // Pressing anywhere outside an open menu closes it already: that was this press's one step back.
  const closedMenu = useRef(false);
  if (!duo) return null;
  const bar = duo === "upright";
  return (
    <div className={`thumb-buttons ${bar ? "bar" : ""}`}>
      {bar &&
        topButtons.map((b) => (
          <button key={b.key} className={`thumb-top ${b.key === "inbox" ? "phone-inbox" : ""}`} aria-label={b.label} onClick={b.onClick}>
            {b.icon}
            <UnreadBadge n={b.count} />
          </button>
        ))}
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
      <button className="thumb-menu" aria-label={tr("Menu")} aria-expanded={menuOpen} onClick={onMenu}>
        {menuOpen ? <PanelLeftClose size={22} /> : <PanelLeft size={22} />}
      </button>
    </div>
  );
}
