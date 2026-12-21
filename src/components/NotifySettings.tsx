import { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Check } from "lucide-react";
import type { ChatNotify, ID, NotifyHow, NotifyKind, NotifyLevel, NotifySettings } from "../types";
import { useStore } from "../store";
import { isServer } from "../server";
import { askToNotify, isDesktopApp, isMobileApp, isPhoneOrTablet, notify, notifyPermission } from "../storage";
import { blockedHelp, noPushReason, PUSH_EVENT, pushActive, pushWay, testPush, turnOffPush, turnOnPush } from "../push";
import { featureOn } from "../features";
import { chatDefault, chatNotify, howNotified, isAdvanced, notifyLevel } from "../notifications";
import { tr } from "../i18n";
import { MenuItem, Popover } from "./ui";

/** Settings > Notifications: Basic (one choice) or Advanced (a choice for each kind, quiet hours, chats). */

export const LEVEL_CHOICES: { id: NotifyLevel; name: string; what: string }[] = [
  { id: "all", name: tr("Everything"), what: tr("Every chat message too, and when cards you follow are done, moved or get a new due date.") },
  { id: "mine", name: tr("What's for you"), what: tr("Cards given to you, mentions and replies, comments on cards you follow, requests and invitations. The rest waits in the inbox.") },
  { id: "reminders", name: tr("Only reminders"), what: tr("Card reminders, the daily summary and focus countdowns. Everything else waits in the inbox.") },
];

type Row = { kind: NotifyKind; name: string; inbox?: boolean } | { group: string } | { digest: true };
/** Advanced: the rows, in groups. Kinds that go in the inbox can also be Inbox only. */
function rows(): Row[] {
  const server = isServer;
  return [
    { group: tr("Tasks") },
    { kind: "reminder", name: tr("Card reminders") },
    { digest: true },
    ...(server
      ? ([
          { kind: "assigned", name: tr("A card is given to you"), inbox: true },
          { kind: "mention", name: tr("You're mentioned in a comment"), inbox: true },
          { kind: "comment", name: tr("Comments on cards you follow"), inbox: true },
          { kind: "changes", name: tr("Cards you follow are done, moved or get a new due date"), inbox: true },
          { kind: "request", name: tr("New requests from a board's form"), inbox: true },
          { group: tr("Messages") },
          { kind: "chatMention", name: tr("Mentions and replies in chats"), inbox: true },
          { kind: "chat", name: tr("Every chat message") },
          { group: tr("People") },
          { kind: "people", name: tr("Invitations, teams and boards shared with your team"), inbox: true },
        ] as Row[])
      : []),
    { group: tr("Other") },
    { kind: "focus", name: tr("A focus countdown ends") },
    ...(isDesktopApp ? ([{ kind: "updates", name: tr("A new version of Zomello") }] as Row[]) : []),
  ];
}

function Choice<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: { id: T; name: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <span className="seg notify-choice" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" disabled={disabled} className={value === o.id ? "active" : ""} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </span>
  );
}

export function NotificationsPanel() {
  const settings = useStore((s) => s.data.settings);
  const boards = useStore((s) => s.data.boards);
  const { updateSettings } = useStore.getState();
  const n: NotifySettings = settings.notify ?? {};
  const setNotify = (patch: Partial<NotifySettings>) => updateSettings({ notify: { ...settings.notify, ...patch } });
  const r = settings.reminders;
  const setReminders = (patch: Partial<typeof r>) => updateSettings({ reminders: { ...r, ...patch } });
  const advanced = isAdvanced(settings);
  const level = notifyLevel(settings);
  const off = !r.enabled;

  const how = (kind: NotifyKind) => howNotified(settings, kind);
  const setHow = (kind: NotifyKind, v: NotifyHow) => setNotify({ kinds: { ...n.kinds, [kind]: v } });
  const quiet = n.quiet ?? { on: false, from: "22:00", to: "07:00" };
  const chatBoards = isServer && featureOn(settings, "chat") ? Object.values(boards).filter((b) => !b.archived && b.chat && b.mine && b.mine.chat !== "none") : [];

  const digest = (
    <label className="check-row">
      <input type="checkbox" checked={r.digest} disabled={off} onChange={(e) => setReminders({ digest: e.target.checked })} />
      {tr("Daily summary of late and due-today tasks at")}
      <input type="time" aria-label={tr("Daily summary time")} value={r.digestTime} disabled={off || !r.digest} onChange={(e) => e.target.value && setReminders({ digestTime: e.target.value })} />
    </label>
  );

  return (
    <section className="panel" id="set-reminders">
      <h3>
        <Bell size={15} />{" "}{tr("Notifications")}
        <span className="grow" />
        <Choice
          label={tr("How many choices")}
          value={advanced ? "advanced" : "basic"}
          options={[
            { id: "basic", name: tr("Basic") },
            { id: "advanced", name: tr("Advanced") },
          ]}
          onChange={(mode) => setNotify({ mode })}
        />
      </h3>
      <label className="check-row">
        <input
          type="checkbox"
          checked={r.enabled}
          onChange={(e) => {
            setReminders({ enabled: e.target.checked });
            // A browser asks here, from the click (never out of the blue).
            if (e.target.checked) void askToNotify();
          }}
        />
        {isPhoneOrTablet ? tr("Notifications") : tr("Desktop notifications")}
      </label>
      {isServer && <PushRow disabled={off} />}

      {!advanced && (
        <>
          {isServer && (
            <>
              <Choice label={tr("What notifies you")} value={level} options={LEVEL_CHOICES} onChange={(l) => setNotify({ level: l })} />
              <p className="muted small">{LEVEL_CHOICES.find((l) => l.id === level)?.what}</p>
            </>
          )}
          {digest}
        </>
      )}

      {advanced && (
        <div className="notify-table">
          {rows().map((row, i) => {
            if ("group" in row) return <h4 key={i}>{row.group}</h4>;
            if ("digest" in row)
              return (
                <div key={i} className="notify-row">
                  {digest}
                </div>
              );
            const opts: { id: NotifyHow; name: string }[] = row.inbox
              ? [
                  { id: "pop", name: tr("Notify") },
                  { id: "quiet", name: tr("Inbox only") },
                  { id: "off", name: tr("Off") },
                ]
              : [
                  { id: "pop", name: tr("Notify") },
                  { id: "off", name: tr("Off") },
                ];
            const v = how(row.kind);
            return (
              <div key={i} className="notify-row">
                <span className="grow">{row.name}</span>
                <Choice label={row.name} value={v === "quiet" && !row.inbox ? "off" : v} options={opts} onChange={(x) => setHow(row.kind, x)} />
              </div>
            );
          })}
          {chatBoards.length > 0 && (
            <>
              <h4>{tr("Chats")}</h4>
              {chatBoards.map((b) => (
                <div key={b.id} className="notify-row">
                  <span className="grow ellipsis">{b.title}</span>
                  <ChatChoiceSelect boardId={b.id} />
                </div>
              ))}
            </>
          )}
          <h4>{tr("Quiet hours")}</h4>
          <label className="check-row">
            <input type="checkbox" checked={quiet.on} onChange={(e) => setNotify({ quiet: { ...quiet, on: e.target.checked } })} />
            {tr("No notifications from")}
            <input type="time" aria-label={tr("Quiet hours start")} value={quiet.from} disabled={!quiet.on} onChange={(e) => e.target.value && setNotify({ quiet: { ...quiet, from: e.target.value } })} />
            {tr("to")}
            <input type="time" aria-label={tr("Quiet hours end")} value={quiet.to} disabled={!quiet.on} onChange={(e) => e.target.value && setNotify({ quiet: { ...quiet, to: e.target.value } })} />
          </label>
          <p className="muted small">{tr("Card reminders and the daily summary still come. Everything else waits in the inbox or the chat.")}</p>
        </div>
      )}

      <p className="muted small">
        {isMobileApp
          ? tr("Set a reminder on any card (card → Reminder, or press and hold → Remind me). They arrive even when Zomello is closed; the daily summary counts your cards as they were when you last opened Zomello.")
          : tr("Set a reminder on any card (card → Reminder, or right-click → Remind me). Notifications appear while Zomello is running.")}
        {isServer && " "}
        {isServer && tr("News from other people (messages, mentions, cards given to you) shows as a note at the bottom while you're using Zomello.")}
      </p>
      <TestButton />
    </section>
  );
}

/** "Send a test notification": from the server when this device gets them while Zomello is closed. */
function TestButton() {
  const [sent, setSent] = useState("");
  const run = async () => {
    setSent("");
    if (pushActive()) {
      try {
        await testPush();
        setSent(tr("Sent. It arrives in a moment."));
      } catch (e) {
        setSent(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const p = await askToNotify();
    if (p === "denied") return setSent(blockedHelp());
    if (p === "unsupported") return setSent(tr("This browser can't show notifications."));
    void notify("Zomello", tr("Notifications are working."));
  };
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <button className="btn sm" onClick={() => void run()}>
        {tr("Send a test notification")}
      </button>
      {sent && (
        <span className="muted small" role="status">
          {sent}
        </span>
      )}
    </div>
  );
}

/** This device: notifications while Zomello is closed (on a server). */
function PushRow({ disabled }: { disabled: boolean }) {
  const way = pushWay();
  const [on, setOn] = useState(pushActive);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  useEffect(() => {
    const h = () => setOn(pushActive());
    window.addEventListener(PUSH_EVENT, h);
    return () => window.removeEventListener(PUSH_EVENT, h);
  }, []);
  if (!way) return <p className="muted small">{noPushReason()}</p>;
  const blocked = way === "web" && notifyPermission() === "denied";
  const change = async (want: boolean) => {
    setBusy(true);
    setWhy("");
    if (want) {
      const r = await turnOnPush();
      if (!r.ok) setWhy(r.why);
    } else await turnOffPush();
    setOn(pushActive());
    setBusy(false);
  };
  return (
    <>
      <label className="check-row">
        <input type="checkbox" checked={on} disabled={disabled || busy || (blocked && !on)} onChange={(e) => void change(e.target.checked)} />
        {way === "web" ? tr("Also while Zomello is closed, in this browser") : tr("Also while Zomello is closed, on this device")}
      </label>
      {(why || blocked) && (
        <p className="muted small" role="status">
          {why || blockedHelp()}
        </p>
      )}
    </>
  );
}

/** A chat's own choice, or none (what Settings says). */
export function setChatChoice(boardId: ID, v: ChatNotify | null) {
  const st = useStore.getState();
  const n = st.data.settings.notify ?? {};
  const chats = { ...n.chats };
  if (v) chats[boardId] = v;
  else delete chats[boardId];
  st.updateSettings({ notify: { ...n, chats } });
}

export const CHAT_CHOICES: { id: ChatNotify; name: string }[] = [
  { id: "all", name: tr("Every message") },
  { id: "mentions", name: tr("Mentions and replies") },
  { id: "none", name: tr("Nothing") },
];

function ChatChoiceSelect({ boardId }: { boardId: ID }) {
  const settings = useStore((s) => s.data.settings);
  const own = settings.notify?.chats?.[boardId];
  const usual = CHAT_CHOICES.find((c) => c.id === chatDefault(settings))?.name ?? "";
  return (
    <select aria-label={tr("Chat notifications")} value={own ?? ""} onChange={(e) => setChatChoice(boardId, (e.target.value || null) as ChatNotify | null)}>
      <option value="">{tr("Like above ({choice})", { choice: usual })}</option>
      {CHAT_CHOICES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

/** The bell in a board's chat: what this chat tells you (its own choice, or what Settings > Notifications says). */
export function ChatBell({ boardId }: { boardId: ID }) {
  const settings = useStore((s) => s.data.settings);
  const v = chatNotify(settings, boardId);
  const own = settings.notify?.chats?.[boardId];
  const Icon = v === "all" ? BellRing : v === "none" ? BellOff : Bell;
  const name = (c: ChatNotify) => CHAT_CHOICES.find((x) => x.id === c)?.name ?? "";
  const label = tr("Chat notifications: {choice}", { choice: name(v) });
  const mark = (on: boolean) => (on ? <Check size={14} /> : <span className="menu-check-space" />);
  return (
    <Popover
      align="right"
      trigger={(_, toggle) => (
        <button className="icon-btn" title={label} aria-label={label} onClick={toggle}>
          <Icon size={16} />
        </button>
      )}
    >
      {(close) => (
        <div className="menu" style={{ width: 240 }}>
          <div className="menu-heading">{tr("Notify me about")}</div>
          {CHAT_CHOICES.map((c) => (
            <MenuItem key={c.id} icon={mark(own === c.id)} onClick={() => (setChatChoice(boardId, c.id), close())}>
              {c.name}
            </MenuItem>
          ))}
          <div className="menu-sep" />
          <MenuItem icon={mark(!own)} onClick={() => (setChatChoice(boardId, null), close())}>
            {tr("Like in Settings ({choice})", { choice: name(chatDefault(settings)) })}
          </MenuItem>
          <p className="muted small menu-note">{tr("With Nothing, mentions and replies still wait in the inbox.")}</p>
        </div>
      )}
    </Popover>
  );
}
