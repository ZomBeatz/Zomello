import { create } from "zustand";
import { api, isServer, type DirectoryUser } from "./server";
export { PEOPLE_EVENT } from "./server";
import type { ID } from "./types";

/** Someone on this server, with their profile. */
export interface Person extends DirectoryUser {
  /** Their picture (a stored file), if they picked one. */
  avatar: string | null;
  /** The color of their round initials, if they picked one. */
  color: string | null;
  about: string;
}

/** Zomello Server: everyone's name, picture, color and line, by id and by name (names are unique on a server). */
export const usePeople = create<{ byId: Record<ID, Person>; byName: Record<string, Person>; load: () => Promise<void> }>((set) => ({
  byId: {},
  byName: {},
  async load() {
    if (!isServer) return;
    try {
      const list = await api<Person[]>("/api/users");
      set({ byId: Object.fromEntries(list.map((p) => [p.id, p])), byName: Object.fromEntries(list.map((p) => [p.displayName.toLowerCase(), p])) });
    } catch {
      /* offline: the next update tries again */
    }
  },
}));

/** Someone by name (what cards are assigned to and messages are signed with). */
export const personNamed = (name: string): Person | undefined => usePeople.getState().byName[name.toLowerCase()];
