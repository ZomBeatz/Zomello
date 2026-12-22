import { useEffect, useRef, useState, type ReactNode } from "react";
import { tipsFor } from "./tips";
import { installServerUpdates } from "./serverUpdate";
import { installScreens } from "./screens";
import { installDuo } from "./duo";
import { ThumbButtons } from "./components/ThumbButtons";
import { DemoBanner } from "./components/DemoBanner";
import { useViewer } from "./components/fileViewerState";
import { PasteCardsDialog } from "./components/PasteCardsDialog";
import { isDemo } from "./demo";
import { installOpenedFiles } from "./boardFile";
import { goToPlace, missedPlace } from "./places";
import { installPlaceLists } from "./placeLists";
import { installTransfers } from "./transfer";
import { Menu, MoreHorizontal, Plus, Search, Smartphone, X } from "lucide-react";
import { DiscordCard } from "./components/DiscordCard";
import { useStore } from "./store";
import { Sidebar } from "./components/Sidebar";
import { BoardPage } from "./components/BoardPage";
import { HomePage } from "./components/HomePage";
import { MyTasksPage } from "./components/MyTasksPage";
import { MyDayPage } from "./components/MyDayPage";
import { BoardTemplates } from "./components/BoardTemplates";
import { PrivateRestore } from "./components/PrivateRestore";
import { ArchivePage } from "./components/ArchivePage";
import { ShortcutList } from "./components/ShortcutList";
import { SearchPalette } from "./components/SearchPalette";
import { QuickAdd } from "./components/QuickAdd";
import { BoardCustomize } from "./components/BoardCustomize";
import { ConfirmHost, InlineEdit, Modal, Popover } from "./components/ui";
import { topHidden } from "./layout";
import type { TopButton } from "./types";
import { applyStatusBar } from "./statusBar";
import { LinkedSheetHost } from "./components/LinkedSheet";
import { ContextMenuHost } from "./components/ContextMenu";
import { LogoMark } from "./components/Logo";
import { handleShortcut } from "./shortcuts";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { startReminders } from "./reminders";
import { installShareIn } from "./shareIn";
import { installWidget } from "./widget";
import { applyZoom, installZoomControls } from "./zoom";
import { startFocusWatcher } from "./focus";
import { isBoardWindow, isDeviceWindow, isExtraWindow, onOtherWindowData, setWindowTitle } from "./windows";
import { DEVICE_OFFLINE, onDeviceData } from "./deviceWindow";
import type { Ops } from "./server";
import { isRemote } from "./remote";
import { isServer, loadData as serverLoadData, RELOAD_EVENT, subscribe as serverSubscribe } from "./server";
import { useInvites } from "./invites";
import { PEOPLE_EVENT, usePeople } from "./people";
import { keepPhotosHere } from "./photos";
import { ProfileHost } from "./components/Profile";
import { Inbox } from "lucide-react";
import { useSocial } from "./social";
import { startPush } from "./push";
import { SocialHost } from "./components/Social";
import { deviceWord, inTauri, isApplePhoneOrTablet, isDesktopApp, isMobileApp, isPhoneOrTablet, openExternal, setAppIcon } from "./storage";

/** The full guide (ZomBeatz Docs). */
const GUIDE_URL = "https://docs.zombeatzmedia.com/zomello/";
import { installLongPressMenus, useIsPhone } from "./mobile";
import { installFileDropPolicy } from "./fileDrop";
import { installHistorySync } from "./routing";
import { DropOverlay } from "./components/DropOverlay";
import { ConnectionBanner, SecureBanner } from "./components/RemoteGate";
import { watchForBraaains } from "./undead";
import { watchCards, watchChats } from "./hiddenStyles";
import { watchUpdates } from "./updates";
import { useWhatsNew, WhatsNew, whatsNewDue } from "./components/WhatsNew";
import { CardDisplayHost } from "./components/CardDisplay";
import { PeopleAccessHost } from "./components/PeopleAccess";
import { SaveTemplateHost } from "./components/SaveTemplateDialog";
import { AutoAssign } from "./components/AutoAssign";
import { tr, trx } from "./i18n";
import { Lazy, lazyPart, whenIdle } from "./lazyPart";

// Loaded the first time they're opened, to keep Zomello's first load small.
const SettingsPage = lazyPart(() => import("./components/SettingsPage"), "SettingsPage");
const AdminPage = lazyPart(() => import("./components/AdminPage"), "AdminPage");
const ShareDialog = lazyPart(() => import("./components/ShareDialog"), "ShareDialog");
const ImportDialog = lazyPart(() => import("./components/ImportDialog"), "ImportDialog");
const AiDialog = lazyPart(() => import("./components/AiDialog"), "AiDialog");
const WelcomeGuide = lazyPart(() => import("./components/WelcomeGuide"), "WelcomeGuide");
const FileViewerHost = lazyPart(() => import("./components/FileViewer"), "FileViewerHost");
// Opened all the time: fetched as soon as Zomello has a quiet moment, so the first one opens right away.
const loadCardModal = () => import("./components/CardModal");
const CardModal = lazyPart(loadCardModal, "CardModal");
const loadChat = () => import("./components/ChatPanel");

const DENSITY = { compact: "13px", normal: "14px", comfortable: "15.5px" };

export default function App() {
  const loaded = useStore((s) => s.loaded);
  const loadError = useStore((s) => s.loadError);
  const deviceOffline = useStore((s) => s.deviceOffline);
  const saveError = useStore((s) => s.saveError);
  const route = useStore((s) => s.route);
  const openCardId = useStore((s) => s.openCardId);
  const viewing = useViewer((s) => s.files.length > 0);
  const searchOpen = useStore((s) => s.searchOpen);
  const quickAddOpen = useStore((s) => s.quickAddOpen);
  const helpOpen = useStore((s) => s.helpOpen);
  const welcomeOpen = useStore((s) => s.welcomeOpen);
  const whatsNewOpen = useWhatsNew((s) => s.open);
  const importOpen = useStore((s) => s.importOpen);
  const templatesOpen = useStore((s) => s.templatesOpen);
  const aiDialog = useStore((s) => s.aiDialog);
  const pasteCardsAt = useStore((s) => s.pasteCards);
  const customizeBoard = useStore((s) => (s.customizeBoardId ? s.data.boards[s.customizeBoardId] : undefined));
  const shareBoard = useStore((s) => (s.shareBoardId ? s.data.boards[s.shareBoardId] : undefined));
  const settings = useStore((s) => s.data.settings);
  const boardExists = useStore((s) => route.page !== "board" || !!s.data.boards[route.boardId]);

  useEffect(() => {
    void useStore.getState().load();
  }, []);

  // Android app: the phone's status bar, as chosen in Settings > Appearance (hidden when sideways by default).
  useEffect(() => {
    if (loaded) applyStatusBar(settings.statusBar);
  }, [loaded, settings.statusBar]);

  // Desktop app: turn the tray on if wanted. Started at login without it? Then show the window after all.
  useEffect(() => {
    if (!loaded || !isDesktopApp || isExtraWindow) return;
    void (async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      const bg = useStore.getState().data.settings.runInBackground;
      if (bg) await invoke("set_background_mode", { enabled: true }).catch(() => invoke("show_main_window"));
      else await invoke("show_main_window");
    })();
  }, [loaded]);

  useEffect(() => {
    // Reminders and the focus timer's alarm run in the main window only (no double notifications).
    if (!loaded || isExtraWindow || isRemote) return;
    const a = startReminders();
    const w = installWidget();
    const b = startFocusWatcher();
    // Bucket rules that run on a clock (Tidy up, late cards): check now, then every hour.
    const sweep = () => useStore.getState().sweepRules();
    sweep();
    const h = setInterval(sweep, 3_600_000);
    return () => (a(), b(), w(), clearInterval(h));
  }, [loaded]);
  // Easter egg: a card called "Braaains" (watched in one window only, so it toasts once).
  useEffect(() => (loaded && !isExtraWindow ? watchForBraaains() : undefined), [loaded]);
  useEffect(() => {
    if (!loaded || isExtraWindow) return;
    const a = watchCards(), b = watchChats(), c = watchUpdates();
    return () => (a(), b(), c());
  }, [loaded]);

  // Android: text shared to Zomello from another app opens Quick add (wherever its boards are).
  useEffect(() => {
    if (!loaded || isExtraWindow) return;
    return installShareIn();
  }, [loaded]);

  // Big photos are made smaller when they're attached, unless you said to keep them (Settings > Data).
  useEffect(() => keepPhotosHere(!!settings.keepPhotos), [settings.keepPhotos]);

  // Zomello Server: everyone's pictures, colors and lines.
  useEffect(() => {
    if (!loaded || !isServer) return;
    const people = () => void usePeople.getState().load();
    people();
    window.addEventListener(PEOPLE_EVENT, people);
    return () => window.removeEventListener(PEOPLE_EVENT, people);
  }, [loaded]);

  // Zomello Server: other people's changes, your other tabs, sharing changes and invitations.
  useEffect(() => {
    if (!loaded || !isServer) return;
    const reload = () => void serverLoadData().then((json) => useStore.getState().reloadFromServer(json)).catch(() => {});
    const off = serverSubscribe({
      ops: (ops) => useStore.getState().applyServerOps(ops),
      user: (doc) => useStore.getState().applyServerUserDoc(doc),
      reload,
      invites: () => void useInvites.getState().refresh(),
      social: (connected) => {
        const s = useSocial.getState();
        void s.refresh();
        // Catch up on chat messages missed while offline.
        if (connected) for (const id of Object.keys(s.chats)) void s.loadChat(id).catch(() => {});
      },
      chat: (e) => useSocial.getState().onChat(e),
    });
    const rejected = (e: Event) => {
      reload();
      if ((e as CustomEvent<{ limited?: boolean }>).detail?.limited)
        useStore.getState().toast(tr("Not everything you changed was kept: the board's owner chose what you can do here. They can change that in Share."));
    };
    window.addEventListener(RELOAD_EVENT, rejected);
    return () => {
      off();
      window.removeEventListener(RELOAD_EVENT, rejected);
    };
  }, [loaded]);

  // Zomello Server: the server was updated, so this page gets the new version too.
  useEffect(() => (loaded && isServer ? installServerUpdates() : undefined), [loaded]);

  // Zomello Server: notifications while Zomello is closed (push.ts), and opening what a tapped one is about.
  useEffect(() => {
    if (!loaded || !isServer) return;
    return startPush();
  }, [loaded]);

  // Other windows' saves (board windows ↔ main window).
  useEffect(() => onOtherWindowData((json) => useStore.getState().loaded && useStore.getState().applyRemoteData(json)), []);
  // The focus countdown lives in shared local storage; follow changes made in other windows.
  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key !== "zomello-focus") return;
      try {
        useStore.setState({ focus: e.newValue ? JSON.parse(e.newValue) : null });
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("storage", h);
    return () => window.removeEventListener("storage", h);
  }, []);

  // Board windows are titled after their board.
  const windowTitle = useStore((s) =>
    isBoardWindow && s.route.page === "board" ? tr("{n} · Zomello", { n: s.data.boards[s.route.boardId]?.title ?? tr("Board") }) : "Zomello",
  );
  useEffect(() => {
    if (isBoardWindow) void setWindowTitle(windowTitle);
  }, [windowTitle]);

  useEffect(() => installFileDropPolicy(), []);
  // Phone app: it meant to reopen your computer's boards but couldn't reach them.
  useEffect(() => {
    const missed = loaded ? missedPlace() : null;
    if (!missed) return;
    sessionStorage.removeItem("zomello-place-missed");
    useStore.getState().toast(tr("Couldn't reach your computer, so here are this {deviceWord}'s boards.", { deviceWord }), {
      action: { label: tr("Try again"), run: () => void goToPlace(missed) },
    });
  }, [loaded]);
  useEffect(() => (loaded && !isExtraWindow ? installOpenedFiles() : undefined), [loaded]);
  // This computer's window onto a phone: follow the phone's changes; say so when it goes away.
  useEffect(() => {
    if (!isDeviceWindow) return;
    return onDeviceData((json) => {
      if (json === null) return useStore.setState({ deviceOffline: true });
      useStore.setState({ deviceOffline: false });
      const st = useStore.getState();
      if (st.loaded) st.applyRemoteData(json);
      else location.reload();
    });
  }, []);
  // Phone app: edits made to this phone's boards on your computer arrive here.
  useEffect(() => {
    if (!isMobileApp || !loaded) return;
    let un: (() => void) | undefined;
    let gone = false;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const u = await listen<{ seq: number; ops: Ops }>("zomello://link-ops", (e) => {
        useStore.getState().applyLinkOps(e.payload.ops);
        void import("@tauri-apps/api/core").then(({ invoke }) => invoke("link_ops_ack", { seq: e.payload.seq }));
      });
      if (gone) u();
      else un = u;
    });
    return () => {
      gone = true;
      un?.();
    };
  }, [loaded]);
  // The address bar follows the page and open card (Back button, refresh, bookmarks).
  useEffect(() => (loaded ? installHistorySync() : undefined), [loaded]);
  // Touch screens: press and hold opens the right-click menus.
  useEffect(() => (navigator.maxTouchPoints > 0 ? installLongPressMenus() : undefined), []);
  // iPhone and iPad (also with a keyboard or trackpad): a finger's long press opens our menus, not the system's.
  useEffect(() => void document.documentElement.classList.toggle("apple-touch", isApplePhoneOrTablet), []);
  // Two screens (dual-screen phones, foldables): the board on one, windows and the chat on the other.
  useEffect(() => installScreens(), []);
  useEffect(() => installDuo(), []);

  const phone = useIsPhone();
  const [navOpen, setNavOpen] = useState(false);
  // Phones: the menu closes when you go somewhere, or open a window from it (Help, Search, a card…).
  const overlayOpen = useStore(
    (s) => s.helpOpen || s.welcomeOpen || s.searchOpen || s.quickAddOpen || s.importOpen || s.templatesOpen || !!s.openCardId || !!s.customizeBoardId || !!s.shareBoardId,
  );
  useEffect(() => setNavOpen(false), [route, phone, overlayOpen]);
  // "New board" from another place's section in the phone menu lands here: open the menu.
  useEffect(() => {
    const open = () => setNavOpen(true);
    window.addEventListener("zomello-open-nav", open);
    return () => window.removeEventListener("zomello-open-nav", open);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    return whenIdle(() => {
      void loadCardModal().catch(() => {});
      if (isServer) void loadChat().catch(() => {});
    });
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    const stops = [installPlaceLists(), installTransfers()];
    return () => stops.forEach((stop) => stop());
  }, [loaded]);


  // Theme, accent color and density live on <html> so every component picks them up.
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "system") delete root.dataset.theme;
    else root.dataset.theme = settings.theme;
    if (settings.style === "classic") delete root.dataset.style;
    else root.dataset.style = settings.style;
    if (settings.accent) {
      root.style.setProperty("--accent", settings.accent);
      // White or near-black text on it, whichever reads better.
      root.style.setProperty("--on-accent", textOn(settings.accent));
      // Picked Zomello blue as the accent: the same darker shade under text as the default look.
      root.style.setProperty("--accent-fill", settings.accent.toLowerCase() === "#2580c3" && textOn(settings.accent) === "#fff" ? "#1f72b0" : settings.accent);
    } else {
      root.style.removeProperty("--accent");
      root.style.removeProperty("--on-accent");
      root.style.removeProperty("--accent-fill");
    }
    root.style.fontSize = DENSITY[settings.density];
    // Accessibility switches become data-* attributes the stylesheet keys off.
    for (const [k, v] of Object.entries(settings.a11y)) root.toggleAttribute(`data-${k.toLowerCase()}`, v);
  }, [settings.theme, settings.style, settings.accent, settings.density, settings.a11y]);

  // The app icon belongs to this device, so only its own main page sets it.
  const appIcon = settings.appIcon ?? "classic";
  const iconChanged = useRef(false);
  useEffect(() => {
    if (!loaded || !inTauri || isExtraWindow || isRemote || isServer) return;
    // Computers start with the classic icon anyway.
    if (appIcon === "classic" && !isMobileApp && !iconChanged.current) return;
    iconChanged.current = true;
    void setAppIcon(appIcon);
  }, [loaded, appIcon]);

  useEffect(() => {
    // Zoom is the PC's setting; phones and tablets pinch-zoom on their own.
    void applyZoom(isRemote ? 1 : settings.zoom);
  }, [settings.zoom]);

  useEffect(() => installZoomControls(), []);

  useEffect(() => {
    // Hide the webview's own menu (Reload / Inspect…) except where text can be edited.
    const onCtx = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("input, textarea, [contenteditable]")) e.preventDefault();
    };
    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("contextmenu", onCtx);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("contextmenu", onCtx);
    };
  }, []);

  if (isDeviceWindow && (deviceOffline || loadError === DEVICE_OFFLINE)) return <DeviceOffline />;
  if (loadError)
    return (
      <div className="fatal">
        <h2>{tr("Couldn't read your data file")}</h2>
        <p>{tr("Nothing was overwritten. Fix or move the file, then restart Zomello.")}</p>
        <pre>{loadError}</pre>
      </div>
    );
  if (!loaded)
    return (
      <div className="splash">
        <LogoMark size={72} />
      </div>
    );

  return (
    <div className={`app ${phone ? "phone" : ""} ${navOpen ? "nav-open" : ""}`}>
      <Sidebar />
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} />}
      <ThumbButtons
        menuOpen={phone ? navOpen : !settings.sidebarCollapsed}
        onMenu={() => (phone ? setNavOpen(!navOpen) : useStore.getState().updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed }))}
      />
      <main className="main">
        {phone && <PhoneBar onMenu={() => setNavOpen(true)} />}
        <ConnectionBanner />
        <SecureBanner />
        {isDemo && <DemoBanner />}
        {/* On a phone, a dropped connection is retried automatically (the reconnect pill covers it). */}
        {saveError && !((isRemote || isServer) && /fetch|network|load failed/i.test(saveError)) && (
          <div className="save-error">{trx("Saving failed: {saveError}", { saveError })}</div>
        )}
        <ErrorBoundary resetKey={route} onHome={() => useStore.getState().navigate({ page: "home" })}>
          {route.page === "home" && <HomePage />}
          {route.page === "mytasks" && <MyTasksPage />}
          {route.page === "myday" && <MyDayPage />}
          {route.page === "board" && boardExists && <BoardPage key={route.boardId} boardId={route.boardId} />}
          {route.page === "board" && !boardExists && <HomePage />}
          {route.page === "archive" && <ArchivePage />}
          {route.page === "settings" && <Lazy><SettingsPage /></Lazy>}
          {route.page === "admin" && <Lazy><AdminPage /></Lazy>}
        </ErrorBoundary>
      </main>
      {openCardId && (
        <ErrorBoundary resetKey={openCardId} onHome={() => useStore.getState().openCard(null)}>
          <Lazy>
            <CardModal cardId={openCardId} />
          </Lazy>
        </ErrorBoundary>
      )}
      {searchOpen && <SearchPalette />}
      {quickAddOpen && <QuickAdd />}
      {importOpen && <Lazy><ImportDialog /></Lazy>}
      {templatesOpen && <BoardTemplates />}
      {aiDialog && <Lazy><AiDialog init={aiDialog} /></Lazy>}
      {pasteCardsAt && <PasteCardsDialog {...pasteCardsAt} />}
      {customizeBoard && <BoardCustomize board={customizeBoard} />}
      {shareBoard && <Lazy><ShareDialog board={shareBoard} onClose={() => useStore.getState().setOverlay({ shareBoardId: null })} /></Lazy>}
      {helpOpen && <HelpWindow />}
      {(welcomeOpen || (!settings.onboarded && !isExtraWindow && !isRemote)) && (
        <Lazy><WelcomeGuide onClose={() => useStore.getState().setOverlay({ welcomeOpen: false })} /></Lazy>
      )}
      {(whatsNewOpen || (loaded && settings.onboarded && !welcomeOpen && !isExtraWindow && !isRemote && whatsNewDue(settings.seenWhatsNew))) && <WhatsNew />}
      <DropOverlay />
      {isMobileApp && !isRemote && !isServer && <PrivateRestore />}
      <Toasts />
      {viewing && <Lazy><FileViewerHost /></Lazy>}
      <ContextMenuHost />
      <LinkedSheetHost />
      <CardDisplayHost />
      <PeopleAccessHost />
      <SaveTemplateHost />
      <AutoAssign />
      {isServer && <SocialHost />}
      {isServer && <ProfileHost />}
      <ConfirmHost />
    </div>
  );
}

/**
 * Top bar on phone-sized screens: opens the sidebar drawer, the inbox, search and quick add. Settings >
 * Appearance > Top bar can turn any of those buttons off, or put them in one ⋯ menu.
 */
function PhoneBar({ onMenu }: { onMenu: () => void }) {
  const { setSearchOpen, setOverlay } = useStore.getState();
  const unseen = useSocial((s) => s.inbox.filter((i) => !i.seen).length);
  // Select the saved lists themselves: topHidden() can make a new list on each call, which as a store
  // selector would re-render forever.
  const sideHidden = useStore((s) => s.data.settings.sideHidden);
  const topHiddenSaved = useStore((s) => s.data.settings.topHidden);
  const hidden = topHidden({ sideHidden, topHidden: topHiddenSaved });
  const inOneMenu = useStore((s) => !!s.data.settings.topMenu);
  const board = useStore((s) => (s.route.page === "board" ? s.data.boards[s.route.boardId] : undefined));
  type Button = { key: TopButton; label: string; icon: ReactNode; count: number; onClick: () => void };
  const buttons = ([
    isServer && !hidden.includes("inbox") && {
      key: "inbox",
      label: tr("Inbox"),
      icon: <Inbox size={19} />,
      count: unseen,
      onClick: () => useSocial.setState({ inboxOpen: true }),
    },
    !hidden.includes("search") && { key: "search", label: tr("Search"), icon: <Search size={19} />, count: 0, onClick: () => setSearchOpen(true) },
    !hidden.includes("quickadd") && { key: "quickadd", label: tr("Quick add"), icon: <Plus size={20} />, count: 0, onClick: () => setOverlay({ quickAddOpen: true }) },
  ] as (Button | false)[]).filter((b): b is Button => !!b);
  const badge = (n: number) => n > 0 && <span className="unread">{n > 99 ? "99+" : n}</span>;
  return (
    <header className="phone-bar">
      <button className="icon-btn" onClick={onMenu} aria-label={tr("Menu")}>
        <Menu size={20} />
      </button>
      {board ? (
        // On a board, its name goes here, where there is room for it; tap it to rename. The logo still goes Home.
        <div className="phone-bar-home grow">
          <button onClick={() => useStore.getState().navigate({ page: "home" })} aria-label={tr("Home")}>
            <LogoMark size={26} />
          </button>
          {board.icon && <span className="board-icon">{board.icon}</span>}
          <InlineEdit className="phone-bar-title" value={board.title} onSave={(title) => useStore.getState().updateBoard(board.id, { title })} />
        </div>
      ) : (
        <button className="phone-bar-home grow" onClick={() => useStore.getState().navigate({ page: "home" })} aria-label={tr("Home")}>
          <LogoMark size={26} />
          <span className="phone-bar-title">{tr("Zomello")}</span>
        </button>
      )}
      {inOneMenu && buttons.length > 1 ? (
        <Popover
          align="right"
          trigger={(_, toggle) => (
            <button className="icon-btn phone-inbox" onClick={toggle} aria-label={tr("More")}>
              <MoreHorizontal size={20} />
              {badge(buttons.reduce((n, b) => n + b.count, 0))}
            </button>
          )}
        >
          {(close) => (
            <div className="menu">
              {buttons.map((b) => (
                <button key={b.key} className="menu-item" onClick={() => (close(), b.onClick())}>
                  {b.icon}
                  <span className="grow">{b.label}</span>
                  {badge(b.count)}
                </button>
              ))}
            </div>
          )}
        </Popover>
      ) : (
        buttons.map((b) => (
          <button key={b.key} className={`icon-btn ${b.key === "inbox" ? "phone-inbox" : ""}`} onClick={b.onClick} aria-label={b.label}>
            {b.icon}
            {badge(b.count)}
          </button>
        ))
      )}
    </header>
  );
}

/** Help: the welcome guide again, the basics at a glance, and every keyboard shortcut. */
function HelpWindow() {
  const close = () => useStore.getState().setOverlay({ helpOpen: false });
  return (
    <Modal onClose={close} width={760} className="help">
      <header className="customize-head">
        <h2>{tr("Help")}</h2>
        <button className="icon-btn" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        <div className="help-start">
          <div>
            <b>{tr("New here, or need a refresher?")}</b>
            <p className="muted small">{tr("A one-minute tour of boards, buckets, cards and the essentials.")}</p>
          </div>
          <button
            className="btn primary"
            onClick={() => {
              close();
              useStore.getState().setOverlay({ welcomeOpen: true });
            }}
          >
            {tr("Show the welcome guide")}
          </button>
        </div>
        <div className="help-start">
          <div>
            <b>{tr("Want to know everything Zomello can do?")}</b>
            <p className="muted small">{tr("The full guide: every feature step by step, with pictures and search.")}</p>
          </div>
          <button className="btn" onClick={() => void openExternal(GUIDE_URL)}>
            {tr("Open the full guide")}
          </button>
        </div>
        <DiscordCard />
        <h3 className="help-h">{tr("Good to know")}</h3>
        <ul className="help-faq">
          <li>
            <b>{tr("Where did my completed card go?")}</b>{" "}{tr("It's tucked under")}{" "}<i>{tr("Show completed")}</i>{" "}{tr("at the bottom of its bucket. Buckets set to complete their cards (like Done) show them instead; change that from the bucket's ⋯ menu.")}
          </li>
          <li>
            <b>{tr("Deleted something by mistake?")}</b>{" "}{tr("Press Ctrl+Z, or Undo on the message that pops up. Archived things are under Archive in the sidebar.")}
          </li>
          <li>
            <b>{tr("Where is my data?")}</b>{" "}
            {isServer
              ? tr("On this Zomello Server, saved as you type. Its admin keeps daily backups.")
              : isRemote
                ? tr("On your computer: this device works on the boards stored there.")
                : inTauri
                  ? tr("In one file on this device, saved as you type, with automatic backups every 30 minutes. Settings → Data shows where, and can export or restore it.")
                  : tr("In this browser.")}
          </li>
          <li>
            <b>{tr("Share a board with someone?")}</b>{" "}
            {isServer ? (
              <>
                {tr("Open the board's ⋯ menu →")}{" "}<i>{tr("Share…")}</i>{" "}{tr("and invite them by username. They accept on their Home page, and you both see changes as they happen. To hand someone a copy instead, use")}{" "}<i>{tr("Save as board file…")}</i>.
              </>
            ) : (
              <>
                {tr("Open the board's ⋯ menu →")}{" "}<i>{tr("Save as board file…")}</i>{" "}{tr("and send them the file. Opening it in their Zomello adds their own copy, attachments included. To work on one board together, live, use a Zomello Server.")}
              </>
            )}
          </li>
          {!isServer && !isRemote && (
            <li>
              <b>{tr("Use a Zomello Server?")}</b>{" "}{tr("Add it under Settings → Zomello Servers. It then shows in the sidebar; sign in with the account its owner made for you.")}
            </li>
          )}
          <li>
            <b>{tr("Use it on a phone or tablet?")}</b>{" "}
            {isServer
              ? tr("Open this same address on the phone. Chrome: ⋮ → Install app; iPhone and iPad: Share → Add to Home Screen.")
              : isDesktopApp
                ? tr("Settings → Phones & tablets walks you through it.")
                : isRemote
                  ? tr("You're on one now. To add it to your home screen: Chrome ⋮ → Install app, or Safari Share → Add to Home Screen.")
                  : tr("Install the Zomello app on it, or use a Zomello Server.")}
          </li>
          <li>
            <b>{tr("Select several cards?")}</b>{" "}{tr("Ctrl+click (or Shift+click) them, then use the bar that appears.")}
          </li>
        </ul>
        <HelpTips />
        {!isPhoneOrTablet && (
          <>
            <h3 className="help-h">{tr("Keyboard shortcuts")}</h3>
            <ShortcutList />
          </>
        )}
      </div>
    </Modal>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const { dismissToast, undo } = useStore.getState();
  if (!toasts.length) return null;
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span className="grow">{t.text}</span>
          {t.action && (
            <button
              className="btn sm"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          {t.undo && (
            <button
              className="btn sm"
              onClick={() => {
                undo();
                dismissToast(t.id);
              }}
            >
              {tr("Undo")}
            </button>
          )}
          <button className="icon-btn tiny" onClick={() => dismissToast(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A phone's window on this computer, while the phone isn't connected. */
function DeviceOffline() {
  return (
    <div className="pair-screen">
      <Smartphone size={36} className="muted" />
      <h2>{tr("That device isn't connected right now")}</h2>
      <p className="muted">
        {tr("Its boards show here while it's on the same Wi‑Fi as your computer, with Zomello open (and, from another phone or tablet, while it shares its boards). They stay on that device, so nothing is lost.")}
      </p>
      {isRemote ? (
        <button className="btn" onClick={() => (location.href = "/")}>
          {tr("Back to your computer's boards")}
        </button>
      ) : (
        <button className="btn" onClick={() => void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close())}>
          {tr("Close this window")}
        </button>
      )}
    </div>
  );
}

/** Every "Did you know?" tip that fits here, with a filter (Home shows one a day). */
function HelpTips() {
  const settings = useStore((s) => s.data.settings);
  const [q, setQ] = useState("");
  const all = tipsFor(settings);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = all.filter((t) => words.every((w) => t.text.toLowerCase().includes(w)));
  const hidden = settings.hiddenIntros?.includes("tips");
  return (
    <>
      <h3 className="help-h">{tr("Tips")}</h3>
      <input className="help-tips-filter" type="search" placeholder={tr("Find a tip…")} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="help-faq help-tips">
        {list.map((t) => (
          <li key={t.id}>
            {t.text}{" "}
            {t.show && (
              <button
                className="btn xs ghost"
                onClick={() => {
                  useStore.getState().setOverlay({ helpOpen: false });
                  t.show!.run();
                }}
              >
                {t.show.label}
              </button>
            )}
          </li>
        ))}
        {!list.length && <li className="muted">{tr("No tip matches that.")}</li>}
      </ul>
      {hidden && (
        <button
          className="btn sm ghost"
          onClick={() => {
            const st = useStore.getState();
            st.updateSettings({ hiddenIntros: (settings.hiddenIntros ?? []).filter((x) => x !== "tips") });
            st.toast(tr("Home shows a tip a day again"));
          }}
        >
          {tr("Show a tip on Home again")}
        </button>
      )}
    </>
  );
}

/** White or near-black, whichever has more contrast on `hex` (WCAG relative luminance). */
function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0601 ? "#fff" : "#0a0c10";
}
