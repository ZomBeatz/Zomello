import { useRef } from "react";
import { ChevronLeft, PanelLeft } from "lucide-react";
import { useDuo } from "../duo";
import { goBack } from "../routing";
import { tr } from "../i18n";

/**
 * iPhone Duo: Back and the side menu near the bottom right, within reach of a thumb. They sit in the empty column
 * under the clock, so they never cover anything. (Unfolded upright there's no such column, and no buttons.)
 */
export function ThumbButtons({ onMenu }: { onMenu: () => void }) {
  const duo = useDuo();
  // Pressing anywhere outside an open menu closes it already: that was this press's one step back.
  const closedMenu = useRef(false);
  if (duo !== "cover" && duo !== "sideways") return null;
  return (
    <div className="thumb-buttons">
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
      <button className="thumb-menu" aria-label={tr("Menu")} onClick={onMenu}>
        <PanelLeft size={22} />
      </button>
    </div>
  );
}
