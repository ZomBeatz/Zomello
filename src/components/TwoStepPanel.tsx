import { useEffect, useState } from "react";
import { Copy, ShieldCheck } from "lucide-react";
import { renderSVG } from "uqr";
import { twoStep } from "../server";
import { copyText } from "../clipboard";
import { useStore } from "../store";
import { tr } from "../i18n";

type Step = { kind: "idle" } | { kind: "password"; for: "on" | "off" | "backup" } | { kind: "scan"; secret: string; uri: string } | { kind: "codes"; codes: string[] };

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Zomello Server: two-step sign-in with codes from an authenticator app (Bitwarden, Aegis, Google Authenticator…). */
export function TwoStepPanel() {
  const [status, setStatus] = useState<{ on: boolean; backupLeft: number } | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => twoStep.status().then(setStatus, () => setStatus(null));
  useEffect(() => void load(), []);
  if (!status) return null;

  const reset = (next: Step = { kind: "idle" }) => {
    setStep(next);
    setPassword("");
    setCode("");
    setError("");
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    }
    setBusy(false);
  };

  return (
    <div className="two-step">
      <span className="step-title">
        <ShieldCheck size={14} />{" "}{tr("Two-step sign-in")}{" "}
        {status.on && <span className="chip small ok">{tr("On")}</span>}
      </span>

      {step.kind === "idle" && (
        <>
          <p className="muted small">
            {status.on
              ? tr("Signing in asks for a code from your authenticator app after your password. Backup codes left: {n}.", { n: status.backupLeft })
              : tr("After your password, signing in also asks for a six-digit code from an authenticator app on your phone, like Bitwarden, Aegis, 2FAS or Google Authenticator.")}
          </p>
          <div className="row gap-sm wrap">
            {status.on ? (
              <>
                <button className="btn sm" onClick={() => reset({ kind: "password", for: "backup" })}>
                  {tr("New backup codes")}
                </button>
                <button className="btn sm ghost" onClick={() => reset({ kind: "password", for: "off" })}>
                  {tr("Turn off")}
                </button>
              </>
            ) : (
              <button className="btn sm" onClick={() => reset({ kind: "password", for: "on" })}>
                {tr("Turn on two-step sign-in")}
              </button>
            )}
          </div>
        </>
      )}

      {step.kind === "password" && (
        <form
          className="password-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (step.for === "on") {
                const s = await twoStep.start(password);
                reset({ kind: "scan", ...s });
              } else if (step.for === "backup") {
                const r = await twoStep.newBackup(password, code);
                reset({ kind: "codes", codes: r.backupCodes });
                await load();
              } else {
                await twoStep.turnOff(password, code);
                reset();
                useStore.getState().toast(tr("Two-step sign-in is off"));
                await load();
              }
            });
          }}
        >
          <input autoFocus type="password" autoComplete="current-password" placeholder={tr("Your password")} value={password} onChange={(e) => setPassword(e.target.value)} />
          {step.for !== "on" && (
            <input inputMode="numeric" autoComplete="one-time-code" placeholder={tr("Code from your app, or a backup code")} value={code} onChange={(e) => setCode(e.target.value)} />
          )}
          <div className="row gap-sm">
            <button className="btn sm primary" disabled={busy || !password || (step.for !== "on" && !code.trim())}>
              {step.for === "on" ? tr("Next") : step.for === "off" ? tr("Turn off") : tr("Make new backup codes")}
            </button>
            <button type="button" className="btn sm ghost" onClick={() => reset()}>
              {tr("Cancel")}
            </button>
          </div>
          {error && <p className="small danger-text">{error}</p>}
        </form>
      )}

      {step.kind === "scan" && (
        <form
          className="two-step-scan"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await twoStep.confirm(code);
              reset({ kind: "codes", codes: r.backupCodes });
              await load();
            });
          }}
        >
          <ol className="small">
            <li>{tr("In your authenticator app, add an account and scan this code.")}</li>
            <li>{tr("Type the six-digit code the app shows.")}</li>
          </ol>
          {/* Drawn here from the server's sign-in secret (uqr), not from anything someone typed. */}
          <div className="qr two-step-qr" dangerouslySetInnerHTML={{ __html: renderSVG(step.uri, { border: 2 }) }} />
          <details className="small">
            <summary>{tr("Can't scan it? Type this key instead")}</summary>
            <code className="two-step-key">{step.secret.replace(/(.{4})/g, "$1 ").trim()}</code>{" "}
            <button type="button" className="btn ghost xs" onClick={() => void copyText(step.secret).then(() => useStore.getState().toast(tr("Copied")))}>
              <Copy size={12} />
            </button>
          </details>
          <input autoFocus inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />
          <div className="row gap-sm">
            <button className="btn sm primary" disabled={busy || code.replace(/\D/g, "").length !== 6}>
              {tr("Turn on")}
            </button>
            <button type="button" className="btn sm ghost" onClick={() => reset()}>
              {tr("Cancel")}
            </button>
          </div>
          {error && <p className="small danger-text">{error}</p>}
        </form>
      )}

      {step.kind === "codes" && (
        <div className="two-step-codes">
          <p className="small">
            <b>{tr("Save these backup codes somewhere safe, like your password manager.")}</b>{" "}
            {tr("Each one signs you in once if you don't have your phone. They're only shown now.")}
          </p>
          <ul>
            {step.codes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ul>
          <div className="row gap-sm">
            <button className="btn sm" onClick={() => void copyText(step.codes.join("\n")).then(() => useStore.getState().toast(tr("Copied")))}>
              <Copy size={14} />{" "}{tr("Copy codes")}
            </button>
            <button className="btn sm primary" onClick={() => reset()}>
              {tr("I saved them")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
