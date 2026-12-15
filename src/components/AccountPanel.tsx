import { useEffect, useState } from "react";
import { CalendarPlus, Copy, KeyRound, LogOut, MonitorSmartphone, UserCog, X } from "lucide-react";
import { useStore } from "../store";
import { calendarLink, changePassword, loadData, logout, me, sessions, updateProfile, type Session } from "../server";
import { copyText } from "../clipboard";
import { BlockedPeople } from "./Social";
import { TwoStepPanel } from "./TwoStepPanel";
import { ProfileEditor } from "./Profile";
import { ask, InlineEdit } from "./ui";
import { formatDistanceToNow, tr } from "../i18n";

/** Zomello Server: your name, password, and signing out. */
export function AccountPanel() {
  const name = useStore((s) => s.data.settings.me);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  return (
    <section className="panel" id="set-account">
      <h3>
        <UserCog size={15} />{" "}{tr("Your account")}
      </h3>
      <div className="field-row">
        <label>{tr("Name")}</label>
        <InlineEdit
          value={name}
          onSave={async (displayName) => {
            try {
              await updateProfile({ displayName });
              // Cards assigned to your old name follow the new one.
              useStore.getState().reloadFromServer(await loadData());
              useStore.getState().toast(tr("Name changed everywhere"));
            } catch (e) {
              useStore.getState().toast(String(e instanceof Error ? e.message : e));
            }
          }}
        />
      </div>
      <ProfileEditor />
      <div className="field-row">
        <label>{tr("Username")}</label>
        <span>
          @{me?.username} {me?.isAdmin && <span className="chip small accent">{tr("Admin")}</span>}
        </span>
      </div>
      <form
        className="password-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next !== again) return setMsg({ text: tr("The new passwords don't match."), error: true });
          try {
            await changePassword(current, next);
            setMsg({ text: tr("Password changed. Your other devices were signed out.") });
            setCurrent("");
            setNext("");
            setAgain("");
          } catch (er) {
            setMsg({ text: String(er instanceof Error ? er.message : er), error: true });
          }
        }}
      >
        <span className="step-title">
          <KeyRound size={14} />{" "}{tr("Change password")}
        </span>
        <input type="password" autoComplete="current-password" placeholder={tr("Current password")} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <input type="password" autoComplete="new-password" placeholder={tr("New password (8+ characters)")} value={next} onChange={(e) => setNext(e.target.value)} />
        <input type="password" autoComplete="new-password" placeholder={tr("New password again")} value={again} onChange={(e) => setAgain(e.target.value)} />
        <button className="btn sm" disabled={!current || next.length < 8 || !again}>
          {tr("Change password")}
        </button>
        {msg && <p className={`small ${msg.error ? "danger-text" : "ok-text"}`}>{msg.text}</p>}
      </form>
      <TwoStepPanel />
      <button
        className="btn sm ghost"
        onClick={async () => {
          await logout().catch(() => {});
          location.hash = "";
          location.reload();
        }}
      >
        <LogOut size={14} />{" "}{tr("Sign out")}
      </button>
      <SignedInDevices />
      <BlockedPeople />
      <CalendarLink />
    </section>
  );
}

/** "Chrome · Windows", "Zomello app · Android": enough to tell your devices apart. */
export function deviceName(agent: string | null): string {
  const a = agent ?? "";
  const os = /Android/i.test(a) ? "Android" : /iPhone/i.test(a) ? "iPhone" : /iPad/i.test(a) ? "iPad" : /CrOS/.test(a) ? "Chromebook" : /Windows/i.test(a) ? "Windows" : /Macintosh|Mac OS X/i.test(a) ? "Mac" : /Linux/i.test(a) ? "Linux" : "";
  const app = /; wv\)|Zomello|Tauri/i.test(a) ? tr("Zomello app") : /Edg\//.test(a) ? "Edge" : /Firefox\//.test(a) ? "Firefox" : /Chrome\//.test(a) ? "Chrome" : /Safari\//.test(a) ? "Safari" : "";
  return [app, os].filter(Boolean).join(" · ") || tr("A device");
}

/** Where you're signed in, so a lost phone or a shared computer can be signed out from here. */
function SignedInDevices() {
  const [list, setList] = useState<Session[] | null>(null);
  // This device first, then the rest by when they were last used.
  const load = () => sessions.list().then((l) => setList([...l].sort((a, b) => Number(b.current) - Number(a.current))), () => setList([]));
  useEffect(() => void load(), []);
  const others = list?.filter((s) => !s.current) ?? [];
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      useStore.getState().toast(done);
    } catch (e) {
      useStore.getState().toast(String(e instanceof Error ? e.message : e));
    }
    await load();
  };
  return (
    <div className="signed-in-devices">
      <h4>
        <MonitorSmartphone size={15} />{" "}{tr("Where you're signed in")}
      </h4>
      <ul className="device-sessions">
        {list?.map((s) => (
          <li key={s.id}>
            <span className="grow">
              <b>{deviceName(s.agent)}</b>{" "}
              <span className="muted small">{s.current ? tr("this device") : tr("last used {ago}", { ago: formatDistanceToNow(s.lastSeen * 1000, { addSuffix: true }) })}</span>
            </span>
            {!s.current && (
              <button className="icon-btn" title={tr("Sign out this device")} aria-label={tr("Sign out this device")} onClick={() => void run(() => sessions.signOut(s.id), tr("Signed out"))}>
                <X size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 1 && (
        <button className="btn sm ghost" onClick={() => void run(() => sessions.signOutOthers(), tr("Signed out everywhere else"))}>
          <LogOut size={14} />{" "}{tr("Sign out everywhere else")}
        </button>
      )}
      <p className="muted small">{tr("Don't recognise one? Sign it out, then change your password.")}</p>
    </div>
  );
}

/** A private link your calendar app subscribes to, so your Zomello dates show there (see feed.rs). */
function CalendarLink() {
  const [on, setOn] = useState<boolean | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    void calendarLink.status().then((s) => setOn(s.on), () => setOn(false));
  }, []);
  const make = async () => {
    if (on && !(await ask(tr("Make a new link? The old one stops working, so calendars using it need the new one."), { okText: tr("Make a new link") }))) return;
    try {
      const { path } = await calendarLink.create();
      setUrl(location.origin + path);
      setOn(true);
    } catch (e) {
      useStore.getState().toast(String(e instanceof Error ? e.message : e));
    }
  };
  const off = async () => {
    if (!(await ask(tr("Turn off your calendar link? Calendars using it stop getting your Zomello dates."), { okText: tr("Turn off"), danger: true }))) return;
    await calendarLink.remove().catch(() => {});
    setUrl(null);
    setOn(false);
  };
  return (
    <div className="calendar-link">
      <h4>
        <CalendarPlus size={15} />{" "}{tr("Your dates in your calendar app")}
      </h4>
      <p className="muted small">
        {tr("A private link that Google Calendar, Outlook or Apple Calendar can subscribe to. It shows the dated cards on every board you can see (not completed ones), with their times, and updates whenever your calendar app checks (often every few hours). Anyone with the link can see those cards, so keep it to yourself.")}
      </p>
      {url ? (
        <>
          <div className="row gap-sm wrap">
            <code className="grow calendar-url">{url}</code>
            <button className="btn sm" onClick={() => void copyText(url, tr("Copied the calendar link"))}>
              <Copy size={14} />{" "}{tr("Copy")}
            </button>
          </div>
          <ul className="small calendar-steps">
            <li>
              <b>{tr("Google Calendar")}</b>{" "}{tr("(on a computer):")}{" "}<b>{tr("Other calendars")}</b>{" "}{tr("+ >")}{" "}<b>{tr("From URL")}</b>{tr(", paste the link.")}
            </li>
            <li>
              <b>{tr("Outlook:")}</b> <b>{tr("Add calendar")}</b>{" "}{tr(">")}{" "}<b>{tr("Subscribe from web")}</b>{tr(", paste the link.")}
            </li>
            <li>
              <b>{tr("Apple Calendar:")}</b> <a href={url.replace(/^https?:/, "webcal:")}>{tr("open it in Calendar")}</a>{tr(", or File > New Calendar Subscription.")}
            </li>
          </ul>
          <p className="muted small">
            {tr("This link is shown once. Google and Outlook fetch it from the internet, so this server must be reachable from outside your home network (for example with your own domain); Apple Calendar on the same network works either way.")}
          </p>
        </>
      ) : (
        on && <p className="small">{tr("You have a calendar link. Lost it? Make a new one (the old one then stops working).")}</p>
      )}
      <div className="row gap-sm wrap">
        <button className="btn sm" onClick={() => void make()} disabled={on === null}>
          {on ? tr("Make a new link") : tr("Make my calendar link")}
        </button>
        {on && (
          <button className="btn sm ghost" onClick={() => void off()}>
            {tr("Turn off")}
          </button>
        )}
      </div>
    </div>
  );
}
