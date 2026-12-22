import { useRef } from "react";

/**
 * A sideways swipe with one finger (phones): calls onLeft or onRight once the finger lifts after moving at least
 * `min` pixels mostly sideways. Up and down is left to scrolling. onMove follows the finger (0 when it's not a
 * sideways swipe), for showing what letting go will do.
 */
export function useSwipe({ onLeft, onRight, onMove, min = 60 }: { onLeft?: () => void; onRight?: () => void; onMove?: (dx: number) => void; min?: number }) {
  const start = useRef<{ x: number; y: number; side: boolean | null } | null>(null);
  const reset = () => {
    start.current = null;
    onMove?.(0);
  };
  return {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return reset();
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, side: null };
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = start.current;
      if (!s || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
      // Decide once, after a little movement: sideways (a swipe) or up and down (scrolling).
      if (s.side === null && Math.hypot(dx, dy) > 10) s.side = Math.abs(dx) > Math.abs(dy) * 1.5;
      if (s.side) onMove?.(dx);
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = start.current;
      reset();
      if (!s?.side) return;
      const dx = e.changedTouches[0].clientX - s.x;
      if (dx <= -min) onLeft?.();
      else if (dx >= min) onRight?.();
    },
    onTouchCancel: reset,
  };
}
