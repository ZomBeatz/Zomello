import { create } from "zustand";
import { isServer, myInvites, type Invite } from "./server";
import { useStore } from "./store";
import { tr } from "./i18n";

let primed = false;

/** Zomello Server: board invitations waiting for you (shown on Home). */
export const useInvites = create<{ invites: Invite[]; refresh: () => Promise<void> }>((set, get) => ({
  invites: [],
  async refresh() {
    if (!isServer) return;
    try {
      const next = await myInvites();
      const known = new Set(get().invites.map((i) => i.id));
      const fresh = next.filter((i) => !known.has(i.id));
      set({ invites: next });
      // A heads-up for invitations that arrive while you're here (Home already lists the waiting ones).
      if (primed) for (const i of fresh) useStore.getState().toast(tr("{from} invited you to “{boardTitle}”. Accept it on Home.", { from: i.from, boardTitle: i.boardTitle }));
      primed = true;
    } catch {
      /* offline: try again on the next update */
    }
  },
}));
