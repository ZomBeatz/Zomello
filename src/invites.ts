import { create } from "zustand";
import { answerInvite, isServer, loadData, myInvites, type Invite } from "./server";
import { useStore } from "./store";
import { tr } from "./i18n";

/** Zomello Server: board invitations waiting for you (on Home and in the inbox, which also tells you about new ones). */
export const useInvites = create<{ invites: Invite[]; refresh: () => Promise<void> }>((set) => ({
  invites: [],
  async refresh() {
    if (!isServer) return;
    try {
      set({ invites: await myInvites() });
    } catch {
      /* offline: try again on the next update */
    }
  },
}));

/** Accept or decline an invitation; an accepted board opens. */
export async function answerInvitation(i: Pick<Invite, "id" | "boardId" | "boardTitle">, answer: "accept" | "decline") {
  const st = useStore.getState();
  try {
    await answerInvite(i.id, answer);
    await useInvites.getState().refresh();
    if (answer === "accept") {
      st.reloadFromServer(await loadData());
      st.toast(tr("“{title}” is on your boards now", { title: i.boardTitle }));
      if (useStore.getState().data.boards[i.boardId]) st.navigate({ page: "board", boardId: i.boardId });
    }
  } catch (e) {
    st.toast(String(e instanceof Error ? e.message : e));
  }
}
