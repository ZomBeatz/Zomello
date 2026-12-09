import { useState } from "react";
import { UpdatesTick, WHATS_NEW } from "./WhatsNew";
import { canCheckUpdates } from "../updates";
import {
  ArrowLeft, ArrowRight, FileUp, Keyboard, LayoutGrid, MousePointerClick, Move, Search, Sparkles, Undo2, Zap,
} from "lucide-react";
import { useStore } from "../store";
import { byOrder } from "../utils";
import { isServer, loadData, updateProfile } from "../server";
import { LogoMark } from "./Logo";
import { deviceWord, isDesktopApp, isMobileApp, isPhoneOrTablet } from "../storage";
import { Modal } from "./ui";
import { presetFeatures, PRESETS, type Preset } from "../features";
import { LanguageLabel, LanguageSelect } from "./LanguageRow";
import { tr, trx } from "../i18n";

type Start = "explore" | "empty" | "import";

/**
 * First-run guide: who you are, how Zomello is organized, the handful of things worth knowing on day
 * one, and how to start. Shown once on a fresh install; Help → "Welcome guide" opens it again.
 */
export function WelcomeGuide({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.data.settings);
  const firstRun = !settings.onboarded;
  const [step, setStep] = useState(0);
  const [name, setName] = useState(settings.me === "Me" || settings.me === tr("Me") ? "" : settings.me);
  const [start, setStart] = useState<Start>("explore");
  const [boardName, setBoardName] = useState("");
  // New people start with less on screen; phones and tablets with the least.
  const [level, setLevel] = useState<Preset>(isPhoneOrTablet ? "simple" : "standard");
  const steps = firstRun ? 4 : 3;

  const finish = () => {
    const st = useStore.getState();
    const me = st.data.settings.me;
    if (isServer && name.trim() && name.trim() !== me) {
      // On a server your name belongs to your account.
      void updateProfile({ displayName: name.trim() }).then(async () => st.reloadFromServer(await loadData())).catch(() => {});
    } else if (name.trim() && name.trim() !== me) {
      if (me) st.renamePerson(me, name.trim());
      else st.updateSettings({ me: name.trim(), people: [...new Set([...st.data.settings.people, name.trim()])] });
    }
    // Someone new doesn't need to hear what's new.
    st.updateSettings({ onboarded: true, seenWhatsNew: WHATS_NEW.version, ...(firstRun ? { features: presetFeatures(level), onboardedAt: Date.now() } : {}) });
    onClose();
    if (!firstRun) return;
    if (start === "empty") {
      // The tutorial board goes away (Ctrl+Z brings it back) and a fresh one opens.
      const sample = Object.values(st.data.boards).find((b) => b.title === "Getting started" || b.title === tr("Getting started"));
      const id = st.createBoard(boardName.trim() || tr("My board"));
      if (sample) st.deleteBoard(sample.id);
      st.navigate({ page: "board", boardId: id });
    } else if (start === "import") {
      st.setOverlay({ importOpen: true });
    } else {
      const first = Object.values(st.data.boards).filter((b) => !b.archived).sort(byOrder)[0];
      if (first) st.navigate({ page: "board", boardId: first.id });
    }
  };

  const skip = () => {
    useStore.getState().updateSettings({ onboarded: true, seenWhatsNew: WHATS_NEW.version });
    onClose();
  };

  return (
    <Modal onClose={skip} width={620} className="welcome">
      <div className="welcome-body">
        {step === 0 && (
          <section>
            <div className="welcome-language">
              <label htmlFor="welcome-language" className="language-label">
                <LanguageLabel />
              </label>
              <LanguageSelect id="welcome-language" />
            </div>
            <div className="welcome-hero">
              <LogoMark size={64} />
              <div>
                <h2>{firstRun ? tr("Welcome to Zomello") : tr("Zomello in a minute")}</h2>
                <p className="muted">
                  {isServer
                    ? tr("Boards, cards and everything in between, on your own Zomello Server. Make your own boards, or work on boards people share with you.")
                    : (isMobileApp ? tr("A free, open source planner. Everything stays on this device, and you don't need an account.") : tr("A free, open source planner. Everything stays on this computer, and you don't need an account."))}
                </p>
              </div>
            </div>
            <label className="welcome-field">
              {tr("What's your name?")}
              <input
                autoFocus
                placeholder={tr("Your name")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && setStep(1)}
              />
              <span className="muted small">
                {isServer ? tr("This is how others see you on shared boards. ") : ""}{tr("Tasks assigned to you show up on Home and in My Tasks.")}
              </span>
            </label>
            <div className="welcome-field">
              {tr("Look")}
              <div className="seg">
                {(["system", "light", "dark"] as const).map((t) => (
                  <button key={t} className={settings.theme === t ? "active" : ""} onClick={() => useStore.getState().updateSettings({ theme: t })}>
                    {t === "system" ? (isPhoneOrTablet ? tr("Match my {deviceWord}", { deviceWord }) : tr("Match my computer")) : tr(t[0].toUpperCase() + t.slice(1))}
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {step === 1 && (
          <section>
            <h2>{tr("How it's organized")}</h2>
            <MiniBoard />
            <dl className="welcome-terms">
              <dt>{tr("Board")}</dt>
              <dd>{tr("A project or an area of life: “Home”, “Work”, “Garage build”.")}</dd>
              <dt>{tr("Bucket")}</dt>
              <dd>{tr("A column on the board, usually a stage: To do, In progress, Done.")}</dd>
              <dt>{tr("Card")}</dt>
              <dd>{tr("One task. Open it for a checklist, dates, people, files, notes and more.")}</dd>
            </dl>
            <p className="muted small">
              {tr("Moving a card into")}{" "}<b>{tr("In progress")}</b>{" "}{tr("or")}{" "}<b>{tr("Done")}</b>{" "}{tr("updates it for you. When you complete a card in any other bucket, it tucks away under")}{" "}<b>{tr("Show completed")}</b>{" "}{tr("at the bottom of that bucket.")}
            </p>
          </section>
        )}

        {step === 2 && (
          <section>
            <h2>{tr("The essentials")}</h2>
            <ul className="welcome-tips">
              <li>
                <MousePointerClick size={18} />
                <span>
                  {isPhoneOrTablet ? (
                    <>
                      <b>{tr("Tap a card")}</b>{" "}{tr("to open it. The back button closes it; everything saves as you go.")}
                    </>
                  ) : (
                    <>
                      <b>{tr("Click a card")}</b>{" "}{tr("to open it. Esc or clicking outside closes it; everything saves as you go.")}
                    </>
                  )}
                </span>
              </li>
              <li>
                <Move size={18} />
                <span>
                  <b>{tr("Drag")}</b>{" "}{tr("cards between buckets, and buckets by their title.")}{isPhoneOrTablet ? tr(" Swipe sideways to see the next bucket.") : ""}
                </span>
              </li>
              <li>
                <LayoutGrid size={18} />
                <span>
                  {isPhoneOrTablet ? (
                    <>
                      <b>{tr("Press and hold")}</b>{" "}{tr("cards, buckets and boards for their options.")}
                    </>
                  ) : (
                    <>
                      <b>{tr("Right-click")}</b>{" "}{tr("cards, buckets and boards for their options. On a phone or tablet, press and hold.")}
                    </>
                  )}
                </span>
              </li>
              <li>
                <Zap size={18} />
                <span>
                  {isPhoneOrTablet ? (
                    <>
                      <b>+</b>{" "}{tr("at the top adds a task from anywhere (Quick add).")}
                    </>
                  ) : (
                    <>
                      <b>N</b>{" "}{tr("adds a task from anywhere (Quick add).")}
                    </>
                  )}
                </span>
              </li>
              <li>
                <Search size={18} />
                <span>
                  <b>{isPhoneOrTablet ? tr("The magnifier") : tr("Ctrl+K")}</b>{" "}{tr("searches every board, checklist and note.")}
                </span>
              </li>
              <li>
                <Undo2 size={18} />
                <span>
                  {isPhoneOrTablet ? (
                    <>
                      <b>{tr("Undo")}</b>{" "}{tr("on the message that pops up brings back anything, even a delete.")}
                    </>
                  ) : (
                    <>
                      <b>{tr("Ctrl+Z")}</b>{" "}{tr("undoes anything, even a delete.")}
                    </>
                  )}
                </span>
              </li>
            </ul>
            {canCheckUpdates() && (
              <div className="welcome-updates">
                <UpdatesTick />
                <small className="muted">{tr("Zomello checks GitHub once a day for a new version. Nothing about you or your boards is sent.")}</small>
              </div>
            )}
            <p className="muted small">
              {isPhoneOrTablet ? (
                <>
                  {tr("Open")}{" "}<b>{tr("Help")}</b>{" "}{tr("in the menu (☰) to see this guide again.")}
                </>
              ) : (
                <>
                  <Keyboard size={13} className="inline-icon" />{" "}{tr("Press")}{" "}<kbd>?</kbd>{" "}{tr("any time for every shortcut, or open")}
                  <b>{" "}{tr("Help")}</b>{" "}{tr("in the sidebar to see this guide again.")}
                </>
              )}
            </p>
          </section>
        )}

        {step === 3 && firstRun && (
          <section>
            <h2>{tr("How do you want to start?")}</h2>
            <div className="welcome-choices">
              <label className={`welcome-choice ${start === "explore" ? "on" : ""}`}>
                <input type="radio" name="start" checked={start === "explore"} onChange={() => setStart("explore")} />
                <Sparkles size={18} />
                <span>
                  <b>{tr("Explore the “Getting started” board")}</b>
                  <small className="muted">{tr("Each card there shows one feature. Delete the board when you're done with it.")}</small>
                </span>
              </label>
              <label className={`welcome-choice ${start === "empty" ? "on" : ""}`}>
                <input type="radio" name="start" checked={start === "empty"} onChange={() => setStart("empty")} />
                <LayoutGrid size={18} />
                <span>
                  <b>{tr("Start with an empty board")}</b>
                  <small className="muted">{tr("The tutorial board is removed.")}</small>
                  {start === "empty" && (
                    <input
                      className="welcome-board-name"
                      autoFocus
                      placeholder={tr("Board name, e.g. Home")}
                      value={boardName}
                      onChange={(e) => setBoardName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && finish()}
                    />
                  )}
                </span>
              </label>
              <label className={`welcome-choice ${start === "import" ? "on" : ""}`}>
                <input type="radio" name="start" checked={start === "import"} onChange={() => setStart("import")} />
                <FileUp size={18} />
                <span>
                  <b>{tr("Bring my boards from Trello or Planner")}</b>
                  <small className="muted">{tr("Opens the import window next.")}</small>
                </span>
              </label>
            </div>
            <h3 className="welcome-sub">{tr("How much should Zomello show?")}</h3>
            <div className="seg" role="group" aria-label={tr("How much Zomello shows")}>
              {(Object.keys(PRESETS) as Preset[]).map((p) => (
                <button key={p} className={level === p ? "active" : ""} aria-pressed={level === p} onClick={() => setLevel(p)}>
                  {PRESETS[p].name}
                </button>
              ))}
            </div>
            <p className="muted small">{trx("{what}. Change it any time in Settings > Features.", { what: PRESETS[level].what })}</p>
            <p className="muted small">
              {isDesktopApp
                ? tr("Extras when you want them, in Settings: use it on your phone or tablet, Zomello Servers, backups, AI helpers and more.")
                : tr("Extras when you want them are in Settings: Zomello Servers, backups, AI helpers and more.")}
            </p>
          </section>
        )}
      </div>

      <footer className="welcome-foot">
        <div className="welcome-dots" aria-label={tr("Step {n} of {steps}", { n: step + 1, steps })}>
          {Array.from({ length: steps }, (_, i) => (
            <span key={i} className={i === step ? "on" : ""} />
          ))}
        </div>
        <span className="grow" />
        {step === 0 ? (
          <button className="btn ghost" onClick={skip}>
            {tr("Skip")}
          </button>
        ) : (
          <button className="btn ghost" onClick={() => setStep(step - 1)}>
            <ArrowLeft size={15} />{" "}{tr("Back")}
          </button>
        )}
        {step < steps - 1 ? (
          <button className="btn primary" onClick={() => setStep(step + 1)}>
            {tr("Next")}{" "}<ArrowRight size={15} />
          </button>
        ) : (
          <button className="btn primary" onClick={finish}>
            {firstRun ? tr("Let's go") : tr("Done")}
          </button>
        )}
      </footer>
    </Modal>
  );
}

/** A tiny drawing of a board: three buckets with a few cards. */
function MiniBoard() {
  const cols = [
    { title: tr("To do"), cards: 3 },
    { title: tr("In progress"), cards: 2 },
    { title: tr("Done"), cards: 1 },
  ];
  return (
    <div className="mini-board" aria-hidden="true">
      <div className="mini-board-title">{tr("Board")}</div>
      <div className="mini-cols">
        {cols.map((c, i) => (
          <div key={c.title} className="mini-col">
            <div className="mini-col-title">
              {c.title}
              {i === 0 && <span className="mini-tag">{tr("Bucket")}</span>}
            </div>
            {Array.from({ length: c.cards }, (_, j) => (
              <div key={j} className={`mini-card ${i === 2 ? "done" : ""}`}>
                {i === 0 && j === 0 && <span className="mini-tag">{tr("Card")}</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
