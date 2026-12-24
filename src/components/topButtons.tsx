import type { ReactNode } from "react";
import { Inbox, Plus, Search } from "lucide-react";
import { isServer } from "../server";
import { useSocial } from "../social";
import { useStore } from "../store";
import { topHidden } from "../layout";
import type { TopButton } from "../types";
import { tr } from "../i18n";

export type TopBarButton = { key: TopButton; label: string; icon: ReactNode; count: number; onClick: () => void };

/** Inbox, search and quick add on phones, without the ones turned off in Settings > Appearance > Top bar. */
export function useTopButtons(): TopBarButton[] {
  const { setSearchOpen, setOverlay } = useStore.getState();
  const unseen = useSocial((s) => s.inbox.filter((i) => !i.seen).length);
  // Select the saved lists themselves: topHidden() can make a new list on each call, which as a store
  // selector would re-render forever.
  const sideHidden = useStore((s) => s.data.settings.sideHidden);
  const topHiddenSaved = useStore((s) => s.data.settings.topHidden);
  const hidden = topHidden({ sideHidden, topHidden: topHiddenSaved });
  return ([
    isServer && !hidden.includes("inbox") && {
      key: "inbox",
      label: tr("Inbox"),
      icon: <Inbox size={19} />,
      count: unseen,
      onClick: () => useSocial.setState({ inboxOpen: true }),
    },
    !hidden.includes("search") && { key: "search", label: tr("Search"), icon: <Search size={19} />, count: 0, onClick: () => setSearchOpen(true) },
    !hidden.includes("quickadd") && { key: "quickadd", label: tr("Quick add"), icon: <Plus size={20} />, count: 0, onClick: () => setOverlay({ quickAddOpen: true }) },
  ] as (TopBarButton | false)[]).filter((b): b is TopBarButton => !!b);
}

/** How many unread, on a button. */
export const UnreadBadge = ({ n }: { n: number }) => (n > 0 ? <span className="unread">{n > 99 ? "99+" : n}</span> : null);
