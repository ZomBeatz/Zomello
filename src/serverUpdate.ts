import { useStore, saveNow } from "./store";
import { SERVER_BUILD_EVENT, uploading } from "./server";
import { chatDrafts } from "./social";
import { tr } from "./i18n";

/**
 * Zomello Server: when the server is updated, open pages get the new app by themselves. The page carries the build
 * it came from (a <meta>, see the server's files.rs), and the live connection says which one the server has now.
 * Without this a page stays on the old version until it's closed, and the computer app only hides a server's
 * window when you switch to your own boards.
 */
const TRIED = "zomello-refreshed-for";
/** The server can drop out just as the page refreshes, which brings the kept old page back: try again, but not forever. */
const TRIES = 3;

/** How often this tab refreshed for `build` already (kept as "build count"). */
export const triesFor = (kept: string | null, build: string) => (kept?.split(" ")[0] === build ? Number(kept.split(" ")[1]) || 0 : 0);
/** Someone looking at the page and clicking around isn't interrupted. */
const QUIET_MS = 10_000;

/** The server's build is another one than this page's. Servers from before 0.7.16 don't say: then never. */
export const isOtherBuild = (page: string | null | undefined, server: unknown): server is string => typeof server === "string" && !!server && !!page && page !== server;

/** Something on the page would be lost by a refresh: an open window, or text that isn't saved yet. */
export function midEdit(doc: Pick<Document, "querySelector" | "querySelectorAll" | "activeElement"> = document): boolean {
  if (uploading() || [...chatDrafts.values()].some((d) => d.text.trim())) return true;
  if (doc.querySelector(".modal-backdrop, .chat-files")) return true;
  if ([...doc.querySelectorAll("textarea")].some((t) => t.value.trim())) return true;
  const el = doc.activeElement as HTMLInputElement | HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  return el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|range|color)$/.test((el as HTMLInputElement).type) && !!(el as HTMLInputElement).value.trim();
}

async function refresh(build: string) {
  // Everything is on the server first; if that fails, the page stays and tries again later.
  await saveNow();
  sessionStorage.setItem(TRIED, `${build} ${triesFor(sessionStorage.getItem(TRIED), build) + 1}`);
  location.reload();
}

export function installServerUpdates(): () => void {
  const page = document.querySelector<HTMLMetaElement>('meta[name="zomello-build"]')?.content;
  let next: string | null = null;
  let busy = false;
  let lastInput = Date.now();
  const input = () => void (lastInput = Date.now());
  const go = (asked = false) => {
    if (!next || busy || (!asked && midEdit())) return;
    busy = true;
    void refresh(next).catch(() => void (busy = false));
  };
  /** Not in front: refresh now. In front: only once it's been left alone for a moment. */
  const whenQuiet = () => {
    if (document.visibilityState === "hidden" || Date.now() - lastInput > QUIET_MS) go();
  };
  // Switching back to this window (the computer app only hid it): the new version is there right away.
  const cameBack = () => go();
  let timer: ReturnType<typeof setInterval> | undefined;
  const onBuild = (e: Event) => {
    const build = (e as CustomEvent<unknown>).detail;
    // Refreshed for this one a few times and still on the old page (a proxy keeping copies): don't go round in circles.
    if (!isOtherBuild(page, build) || build === next || triesFor(sessionStorage.getItem(TRIED), build) >= TRIES) return;
    next = build;
    timer ??= setInterval(whenQuiet, 5000);
    whenQuiet();
    if (busy) return;
    useStore.getState().toast(tr("This server was updated. Refresh to get the new version."), { key: "server-update", action: { label: tr("Refresh"), run: () => go(true) } });
  };
  window.addEventListener(SERVER_BUILD_EVENT, onBuild);
  window.addEventListener("focus", cameBack);
  document.addEventListener("visibilitychange", cameBack);
  for (const k of ["pointerdown", "keydown", "wheel"]) window.addEventListener(k, input, { passive: true, capture: true });
  return () => {
    clearInterval(timer);
    window.removeEventListener(SERVER_BUILD_EVENT, onBuild);
    window.removeEventListener("focus", cameBack);
    document.removeEventListener("visibilitychange", cameBack);
    for (const k of ["pointerdown", "keydown", "wheel"]) window.removeEventListener(k, input, { capture: true });
  };
}
