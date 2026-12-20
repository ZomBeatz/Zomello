/**
 * Which version's "New in Zomello" note is current ("0.7" covers every 0.7.x, "0.7.1" only that one). Kept apart
 * from the note itself (components/WhatsNew.tsx) so non-UI code, like the update check, can ask without loading it.
 */
export const WHATS_NEW_VERSION = "0.7.10";

/** This version has a note, and it hasn't been seen on this account yet. */
export const whatsNewDue = (seen: string | undefined) =>
  seen !== WHATS_NEW_VERSION && (__APP_VERSION__ === WHATS_NEW_VERSION || __APP_VERSION__.startsWith(`${WHATS_NEW_VERSION}.`));
