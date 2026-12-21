import type { Announcements, ScreenReaderInstructions, UniqueIdentifier } from "@dnd-kit/core";
import { tr } from "./i18n";

/**
 * What screen readers hear while dragging: names instead of the library's raw ids, and the keys
 * Zomello really uses. `name` turns a draggable's id into its name; `place` names where it would land.
 */
export function dragWords(
  name: (id: UniqueIdentifier) => string,
  place: (id: UniqueIdentifier) => string,
  /** The key that picks it up, or null where only a mouse or finger can drag. */
  pickUp: string | null = tr("Shift+Space"),
): { announcements: Announcements; screenReaderInstructions: ScreenReaderInstructions } {
  const where = (id: UniqueIdentifier | undefined) => (id == null ? "" : place(id));
  return {
    screenReaderInstructions: {
      draggable: pickUp
        ? tr("To pick this up, press {key}. Use the arrow keys to move it, Space to drop it, or Esc to cancel.", { key: pickUp })
        : tr("Drag with a mouse or finger to move it."),
    },
    announcements: {
      onDragStart: ({ active }) => tr("Picked up {name}.", { name: name(active.id) }),
      onDragOver: ({ active, over }) =>
        where(over?.id) ? tr("{name} is over {place}.", { name: name(active.id), place: where(over?.id) }) : tr("{name} is not over a place to drop it.", { name: name(active.id) }),
      onDragEnd: ({ active, over }) =>
        where(over?.id) ? tr("Dropped {name} in {place}.", { name: name(active.id), place: where(over?.id) }) : tr("Dropped {name}.", { name: name(active.id) }),
      onDragCancel: ({ active }) => tr("Stopped moving {name}. It's back where it was.", { name: name(active.id) }),
    },
  };
}
