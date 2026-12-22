import { useRef } from "react";
import { ChevronLeft, PanelLeft, PanelLeftClose } from "lucide-react";
import { useDuo } from "../duo";
import { goBack } from "../routing";
import { tr } from "../i18n";

/**
 * iPhone Duo: Back and the side menu near the bottom right, within reach of a thumb. They sit in the empty column
 * under the clock (or beside the camera, with the outside screen held sideways), so they never cover anything. Unfolded upright there's no such column:
 * only while the menu is open, one button beside it closes it.
 */
export function ThumbButtons({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const duo = useDuo();
  // Pressing anywhere outside an open menu closes it already: that was this press's one step back.
  const closedMenu = useRef(false);
  if (!duo || (duo === "upright" && !menuOpen)) return null;
  return (
    <div className="thumb-buttons">
      {duo !== "upright" && (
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
      )}
      <button className="thumb-menu" aria-label={tr("Menu")} aria-expanded={menuOpen} onClick={onMenu}>
        {menuOpen ? <PanelLeftClose size={22} /> : <PanelLeft size={22} />}
      </button>
    </div>
  );
}
