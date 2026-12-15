import { useEffect, useState } from "react";

/**
 * Two screens side by side (a dual-screen phone like the iPhone Duo spanned across both, or a foldable held open):
 * the browser reports each screen as a "viewport segment". When there are two, <html> gets `data-dual`, and
 * styles.css puts the board on the first screen and an open card or the chat on the second, so nothing sits
 * under the hinge.
 *
 * Uses the Viewport Segments API (`window.viewportSegments`) where the device has it. Sizes are re-read
 * whenever the window changes (folding, unfolding, rotating, resizing), so the layout follows while it's open.
 * `?dual` in the address simulates two screens (for testing on a computer).
 */

type Seg = { left: number; right: number; top: number; bottom: number; width: number; height: number };

function segments(): Seg[] {
  if (/[?&]dual\b/.test(location.search) || sessionStorage.getItem("zomello-dual") === "1") {
    sessionStorage.setItem("zomello-dual", "1");
    const w = window.innerWidth;
    const hinge = 20;
    const half = (w - hinge) / 2;
    const h = window.innerHeight;
    return [
      { left: 0, right: half, top: 0, bottom: h, width: half, height: h },
      { left: half + hinge, right: w, top: 0, bottom: h, width: half, height: h },
    ];
  }
  const segs = (window as unknown as { viewportSegments?: DOMRect[] | null }).viewportSegments;
  if (!segs || segs.length < 2) return [];
  return [...segs].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }));
}

/** Which layout: one screen, two side by side, or two stacked (one above the other). */
export type ScreenLayout = "single" | "side" | "stacked";

let current: ScreenLayout = "single";
export const screenLayout = () => current;

function apply() {
  const root = document.documentElement;
  const segs = segments();
  const side = segs.length >= 2 && Math.abs(segs[0].top - segs[1].top) < 4;
  const stacked = segs.length >= 2 && !side;
  current = side ? "side" : stacked ? "stacked" : "single";
  if (side) {
    const [a, b] = [...segs].sort((x, y) => x.left - y.left);
    root.dataset.dual = "side";
    root.style.setProperty("--seg1-width", `${a.width}px`);
    root.style.setProperty("--seg2-left", `${b.left}px`);
    root.style.setProperty("--seg2-width", `${b.width}px`);
    root.style.setProperty("--hinge", `${Math.max(0, b.left - a.right)}px`);
  } else if (stacked) {
    const [a, b] = [...segs].sort((x, y) => x.top - y.top);
    root.dataset.dual = "stacked";
    root.style.setProperty("--seg1-height", `${a.height}px`);
    root.style.setProperty("--seg2-top", `${b.top}px`);
    root.style.setProperty("--seg2-height", `${b.height}px`);
  } else {
    delete root.dataset.dual;
    for (const v of ["--seg1-width", "--seg2-left", "--seg2-width", "--hinge", "--seg1-height", "--seg2-top", "--seg2-height"]) root.style.removeProperty(v);
  }
  window.dispatchEvent(new Event("zomello-screens"));
}

/** Follow the screens for as long as the app is open. */
export function installScreens(): () => void {
  apply();
  let frame = 0;
  const later = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(apply);
  };
  window.addEventListener("resize", later);
  window.addEventListener("orientationchange", later);
  // Spanning or un-spanning can change the segments without changing the window size.
  const queries = ["(horizontal-viewport-segments: 2)", "(vertical-viewport-segments: 2)"].map((q) => matchMedia(q));
  queries.forEach((q) => q.addEventListener?.("change", later));
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", later);
    window.removeEventListener("orientationchange", later);
    queries.forEach((q) => q.removeEventListener?.("change", later));
  };
}

/** The screen layout, kept up to date (React). */
export function useScreenLayout(): { layout: ScreenLayout; firstWidth: number } {
  const read = () => ({ layout: current, firstWidth: parseFloat(document.documentElement.style.getPropertyValue("--seg1-width")) || window.innerWidth });
  const [v, setV] = useState(read);
  useEffect(() => {
    const h = () => setV(read());
    window.addEventListener("zomello-screens", h);
    return () => window.removeEventListener("zomello-screens", h);
  }, []);
  return v;
}
