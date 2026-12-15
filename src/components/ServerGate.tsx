import { useEffect, useState, type ReactNode } from "react";
import { Download, KeyRound, LogIn, ServerCrash, ShieldCheck } from "lucide-react";
import { accountLink, getSession, isServer, join, login, setMe, setup, SIGNED_OUT_EVENT, type SessionUser, needsCode } from "../server";
import { LogoMark } from "./Logo";
import { PhoneBoardsButton } from "./PhoneBoardsButton";
import { saveSignIn } from "../places";
import { tr } from "../i18n";

type Gate = "checking" | "in" | "login" | "setup" | "unreachable";

/** Links that open a sign-in page: a join link, a sign-in link from an admin, or a new server's setup code. */
const linkIn = (kind: "join" | "account" | "setup") => new RegExp(`^#/${kind}/([\\w-]+)$`).exec(location.hash)?.[1];

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Signed in: forget the link in the address, and start the app. */
function entered() {
  if (/^#\/(join|account|setup)\//.test(location.hash)) history.replaceState(null, "", location.pathname);
  saveSignIn();
  location.reload();
}

/** Zomello Server: create the first (admin) account, or sign in, before the app loads. */
export function ServerGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>(isServer ? "checking" : "in");
  const [selfCert, setSelfCert] = useState(false);
  const [codeNeeded, setCodeNeeded] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [haveAccount, setHaveAccount] = useState(false);
  // A sign-in link pasted into a tab that's already open.
  const [, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const check = () =>
    getSession()
      .then((s) => {
        setMe(s.user);
        setUser(s.user);
        setSelfCert(!!s.selfCert);
        setCodeNeeded(!!s.setupCode);
        setGate(s.user ? "in" : s.setupNeeded ? "setup" : "login");
      })
      .catch(() => setGate("unreachable"));

  useEffect(() => {
    if (!isServer) return;
    void check();
    // Signed out elsewhere, password changed, account turned off: back to sign-in.
    const out = () => {
      setMe(null);
      setUser(null);
      setGate("login");
    };
    window.addEventListener(SIGNED_OUT_EVENT, out);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, out);
  }, []);

  if (gate === "checking")
    return (
      <div className="splash">
        <LogoMark size={72} />
      </div>
    );
  if (gate === "unreachable")
    return (
      <div className="pair-screen">
        <ServerCrash size={36} className="muted" />
        <h2>{tr("Can't reach the Zomello Server")}</h2>
        <p className="muted">{tr("Check your connection, or ask whoever runs the server whether it's up.")}</p>
        <button className="btn primary" onClick={() => (setGate("checking"), void check())}>
          {tr("Try again")}
        </button>
        <PhoneBoardsButton />
      </div>
    );
  // A sign-in link from an admin works whether or not someone is signed in on this device.
  const accountToken = linkIn("account");
  if (accountToken && gate !== "setup") return <AccountLinkForm token={accountToken} signedInAs={user} />;
  if (gate === "in") return <>{children}</>;
  const joinToken = linkIn("join");
  if (gate === "login" && joinToken && !haveAccount)
    return <SetupForm token={joinToken} hint={<button type="button" className="btn ghost" onClick={() => setHaveAccount(true)}>{tr("I already have an account")}</button>} />;
  return gate === "setup" ? <SetupForm codeNeeded={codeNeeded} hint={selfCert && <CertHint />} /> : <LoginForm hint={selfCert && <CertHint />} />;
}

/**
 * The server makes its own https certificate: each device installs it once, so the browser trusts the
 * address (and offers to install Zomello as an app).
 */
export function CertHint() {
  const https = `https://${location.host}${location.pathname}`;
  return (
    <details className="cert-hint">
      <summary>{location.protocol === "http:" ? tr("Use a secure connection on this device") : tr("Setting up another phone or tablet?")}</summary>
      <ol className="small">
        <li>
          <a href="/zomello-ca.crt" download>
            <Download size={13} className="inline-icon" />{" "}{tr("Download this server's certificate")}
          </a>
        </li>
        <li>
          <b>{tr("Android:")}</b>{" "}{tr("Settings → Security → More security settings → Install from device storage → CA certificate.")}
          <br />
          <b>{tr("iPhone / iPad:")}</b>{" "}{tr("open the file, install it in Settings → Profile Downloaded, then turn it on in Settings → General → About → Certificate Trust Settings.")}
          <br />
          <b>{tr("Windows / Mac:")}</b>{" "}{tr("open the file and add it to the trusted root certificates (Mac: Keychain Access, set to Always Trust).")}
        </li>
        {location.protocol === "http:" && (
          <li>
            {tr("Then open")}{" "}<a href={https}>{https}</a>.
          </li>
        )}
      </ol>
    </details>
  );
}

function LoginForm({ hint }: { hint?: ReactNode }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Two-step sign-in: after the password, the code from the authenticator app (or a backup code).
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState("");
  return (
    <form
      className="pair-screen"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await login(username, password, askCode ? code : undefined);
          entered();
        } catch (er) {
          if (needsCode(er)) {
            // The first time it's only asking; after that the code was wrong.
            if (askCode) setError(errorText(er));
            setAskCode(true);
            setCode("");
          } else setError(errorText(er));
          setBusy(false);
        }
      }}
    >
      <LogoMark size={56} />
      <h2>{tr("Sign in to Zomello")}</h2>
      <label>
        {tr("Username")}
        <input autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <label>
        {tr("Password")}
        <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {askCode && (
        <label>
          {tr("Code from your authenticator app")}
          <input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="123456"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <span className="muted small">{tr("Lost your phone? Type one of your backup codes instead.")}</span>
        </label>
      )}
      {error && <p className="pair-error">{error}</p>}
      <button className="btn primary" disabled={busy || !username.trim() || !password || (askCode && !code.trim())}>
        <LogIn size={16} /> {busy ? tr("Signing in…") : tr("Sign in")}
      </button>
      <p className="muted small">{tr("No account yet, or forgot your password? Ask whoever runs this Zomello Server for a sign-in link.")}</p>
      {hint}
      <PhoneBoardsButton />
    </form>
  );
}

/** A password and the same again, with the rules shown as you type. */
function NewPassword({ password, again, setPassword, setAgain, autoFocus }: { password: string; again: string; setPassword: (v: string) => void; setAgain: (v: string) => void; autoFocus?: boolean }) {
  return (
    <>
      <label>
        {tr("Password")}
        <input autoFocus={autoFocus} type="password" autoComplete="new-password" placeholder={tr("at least 8 characters")} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label>
        {tr("Password again")}
        <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </label>
    </>
  );
}

/**
 * The first (admin) account (a new server asks for its setup code), or with a join link's `token`, your
 * own account on someone's server.
 */
function SetupForm({ hint, token, codeNeeded }: { hint?: ReactNode; token?: string; codeNeeded?: boolean }) {
  const [code, setCode] = useState(() => linkIn("setup") ?? "");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mismatch = again.length > 0 && again !== password;
  return (
    <form
      className="pair-screen"
      onSubmit={async (e) => {
        e.preventDefault();
        if (password !== again) return setError(tr("The two passwords don't match."));
        setBusy(true);
        setError("");
        try {
          await (token ? join(token, username, name, password) : setup(username, name, password, code));
          entered();
        } catch (er) {
          setError(errorText(er));
          setBusy(false);
        }
      }}
    >
      <LogoMark size={56} />
      <h2>{token ? tr("Join this Zomello Server") : tr("Set up your Zomello Server")}</h2>
      <p className="muted">{token ? tr("Someone shared a join link with you. Make your account to get started.") : tr("Create the first account. It's the admin: it can add people and manage every board.")}</p>
      {codeNeeded && (
        <label>
          {tr("Setup code")}
          <input autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="K7QF-2M9X" value={code} onChange={(e) => setCode(e.target.value)} />
          <span className="muted small">{tr("Only whoever runs the server can make the admin account. The code is in the server's window or log, on the line that starts “First run”.")}</span>
        </label>
      )}
      <label>
        {tr("Your name")}
        <input autoFocus placeholder={tr("How others see you")} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        {tr("Username")}
        <input autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder={tr("for signing in, e.g. sam")} value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <NewPassword password={password} again={again} setPassword={setPassword} setAgain={setAgain} />
      {(error || mismatch) && <p className="pair-error">{error || tr("The two passwords don't match yet.")}</p>}
      <button className="btn primary" disabled={busy || !username.trim() || password.length < 8 || mismatch || (codeNeeded && !code.trim())}>
        <ShieldCheck size={16} /> {busy ? tr("Setting up…") : token ? tr("Create account") : tr("Create admin account")}
      </button>
      {hint}
    </form>
  );
}

/** A sign-in link from an admin: pick your password (a new account, or a forgotten password) and you're in. */
function AccountLinkForm({ token, signedInAs }: { token: string; signedInAs: SessionUser | null }) {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof accountLink.info>> | null>(null);
  const [gone, setGone] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void accountLink.info(token).then(setInfo, (e) => setGone(errorText(e))), [token]);
  const leave = () => (history.replaceState(null, "", location.pathname), location.reload());

  if (gone)
    return (
      <div className="pair-screen">
        <LogoMark size={56} />
        <h2>{tr("This link doesn't work any more")}</h2>
        <p className="muted">{gone}</p>
        <button className="btn primary" onClick={leave}>
          {signedInAs ? tr("Go to my boards") : tr("Go to sign-in")}
        </button>
      </div>
    );
  if (!info)
    return (
      <div className="splash">
        <LogoMark size={72} />
      </div>
    );
  const mismatch = again.length > 0 && again !== password;
  const someoneElse = signedInAs && signedInAs.username !== info.username;
  return (
    <form
      className="pair-screen"
      onSubmit={async (e) => {
        e.preventDefault();
        if (password !== again) return setError(tr("The two passwords don't match."));
        setBusy(true);
        setError("");
        try {
          await accountLink.use(token, password);
          entered();
        } catch (er) {
          setError(errorText(er));
          setBusy(false);
        }
      }}
    >
      <LogoMark size={56} />
      <h2>{info.new ? tr("Welcome to Zomello, {name}", { name: info.displayName }) : tr("Pick a new password, {name}", { name: info.displayName })}</h2>
      <p className="muted">
        {info.new ? tr("Pick a password, and you're in. You'll use your username and this password to sign in on your other devices.") : tr("Your old password stops working, and you're signed out on your other devices.")}
      </p>
      {someoneElse && <p className="pair-error">{tr("{me} is signed in on this device. Going on signs in {name} instead.", { me: signedInAs.displayName, name: info.displayName })}</p>}
      <label>
        {tr("Username")}
        <input autoComplete="username" readOnly value={info.username} />
      </label>
      <NewPassword autoFocus password={password} again={again} setPassword={setPassword} setAgain={setAgain} />
      {(error || mismatch) && <p className="pair-error">{error || tr("The two passwords don't match yet.")}</p>}
      <button className="btn primary" disabled={busy || password.length < 8 || mismatch}>
        <KeyRound size={16} /> {busy ? tr("Saving…") : info.new ? tr("Save my password") : tr("Save new password")}
      </button>
      {signedInAs && (
        <button type="button" className="btn ghost" onClick={leave}>
          {someoneElse ? tr("Go to my boards") : tr("Keep my current password")}
        </button>
      )}
    </form>
  );
}
