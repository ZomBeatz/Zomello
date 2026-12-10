import { buildBoardFile, openBoardFile } from "./boardFile";
import { call, placesMode, savePlaceList, type PlaceInfo } from "./placeLists";
import { isDeviceWindow } from "./windows";
import { ensureLocalNetwork, goToPhone, goToPlace, LOCAL_NETWORK_HELP, reachable, sendParams, takeSendRequest } from "./places";
import { ownsBoard } from "./server";
import { deviceWord, isMobileApp } from "./storage";
import { saveNow, useStore } from "./store";
import type { ID } from "./types";
import { tr } from "./i18n";

/**
 * Phones and tablets: moving (or copying) a board from one place to another, say from your computer to
 * this phone. The page it's on packs it as a board file (attached files included) and leaves it in the
 * app; the app then opens the other place, whose page unpacks it. Nothing travels anywhere else.
 */

/** Where a board on this page can go: "phone" (from a computer's or server's page) or another place. */
export function destinations(me: string, list: PlaceInfo[]): { key: string; name: string }[] {
  const phone = { key: "phone", name: tr("This {deviceWord}", { deviceWord }) };
  // A computer's or server's page can only send boards back to the phone; the phone can send anywhere.
  if (!isMobileApp) return me === "phone" ? [] : [phone];
  return list.filter((p) => p.origin !== me).map((p) => ({ key: p.origin, name: p.kind === "computer" ? tr("Computer") : p.name }));
}

export async function sendBoard(boardId: ID, to: { key: string; name: string }, move: boolean): Promise<void> {
  const st = useStore.getState();
  const board = st.data.boards[boardId];
  if (!board) return st.toast(tr("That board isn't here anymore."));
  // On a shared server only the owner can take a board away; everyone else sends a copy.
  if (move && !ownsBoard(board)) move = false;
  const key = "send-board";
  st.toast((move ? tr("Moving “{title}” to {name}…", { title: board.title, name: to.name }) : tr("Copying “{title}” to {name}…", { title: board.title, name: to.name })), { key });
  try {
    if (to.key !== "phone") {
      if (!(await ensureLocalNetwork())) throw new Error(LOCAL_NETWORK_HELP);
      if (!(await reachable(to.key))) throw new Error(tr("{name} can't be reached right now. Check that it's on and on the same Wi‑Fi, then try again.", { name: to.name }));
    }
    const { bytes, missing } = await buildBoardFile(st.data, boardId);
    if (missing && move) throw new Error(tr("{n} couldn't be read, so “{title}” wasn't moved. Copy it instead, or remove {n2} first.", { n: missing === 1 ? tr("An attached file") : tr("{missing} attached files", { missing }), title: board.title, n2: missing === 1 ? tr("that file") : tr("those files") }));
    await call("places_send_board", bytes, { headers: { "x-to": to.key } });
    if (move) {
      useStore.getState().deleteBoard(boardId);
      await saveNow();
      await savePlaceList();
    }
    if (to.key === "phone") goToPhone();
    else await goToPlace(to.key);
  } catch (e) {
    useStore.getState().toast((move ? tr("Couldn't move “{title}”: {error}", { title: board.title, error: e instanceof Error ? e.message : e }) : tr("Couldn't copy “{title}”: {error}", { title: board.title, error: e instanceof Error ? e.message : e })), { key });
  }
}

/** A board from another place's part of the menu: open that place, which sends it on to `to`. */
export async function relaySend(from: string, boardId: ID, to: string, move: boolean): Promise<void> {
  try {
    if (from === "phone") goToPhone(undefined, sendParams(boardId, to, move));
    else await goToPlace(from, null, undefined, sendParams(boardId, to, move));
  } catch (e) {
    useStore.getState().toast(String(e instanceof Error ? e.message : e));
  }
}

/** Opened with "send this board to …" (see relaySend): do it. */
export async function handleSendRequest(): Promise<void> {
  const req = takeSendRequest();
  if (!req) return;
  const places = await call<{ me?: string; list: PlaceInfo[] }>("places_read").catch(() => null);
  const name = req.to === "phone" ? tr("This {deviceWord}", { deviceWord }) : (places?.list.find((p) => p.origin === req.to)?.name ?? req.to);
  const kind = places?.list.find((p) => p.origin === req.to)?.kind;
  await sendBoard(req.boardId, { key: req.to, name: kind === "computer" ? tr("Computer") : name }, req.move);
}

/**
 * In the phone app, or a place opened in it: take the boards moved here from another place, and those that
 * arrive while it's open, and do a "send this board to …" it was opened with. (Next to installPlaceLists.)
 */
export function installTransfers(): () => void {
  // Another device's boards, opened through the computer, aren't this place's boards.
  if (!placesMode || isDeviceWindow) return () => {};
  const stop = installBoardArrivals();
  void takeBoards().then(handleSendRequest);
  return stop;
}

/** The phone app's own page: boards your computer sends arrive while it's open. */
function installBoardArrivals(): () => void {
  if (!isMobileApp) return () => {};
  let un: (() => void) | undefined;
  let gone = false;
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const u = await listen("zomello://boards-arrived", () => void takeBoards());
    if (gone) u();
    else un = u;
  });
  return () => {
    gone = true;
    un?.();
  };
}

/** On arriving at a place: add the boards that were sent here (the last one opens). */
export async function takeBoards(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    let bytes: Uint8Array;
    try {
      const raw = await call<ArrayBuffer | number[]>("places_take_board");
      bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw ?? []);
    } catch {
      return; // not in the app, or this page can't take boards
    }
    if (bytes.length === 0) return;
    await openBoardFile(bytes, tr("Arrived:"));
  }
}
