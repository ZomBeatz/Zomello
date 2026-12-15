import { Bug, Lightbulb } from "lucide-react";
import { openDiscord, reportOnDiscord, reportOnGitHub, sendFeedback } from "../feedback";
import { tr } from "../i18n";

/** Discord's own mark (from Simple Icons), so the card reads as Discord at a glance. */
export function DiscordMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      <path
        fill="currentColor"
        d="M20.317 4.37a19.8 19.8 0 0 0-4.885-1.515a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.3 18.3 0 0 0-5.487 0a13 13 0 0 0-.617-1.25a.08.08 0 0 0-.079-.037A19.7 19.7 0 0 0 3.677 4.37a.1.1 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.08.08 0 0 0 .031.057a19.9 19.9 0 0 0 5.993 3.03a.08.08 0 0 0 .084-.028a14 14 0 0 0 1.226-1.994a.076.076 0 0 0-.041-.106a13 13 0 0 1-1.872-.892a.077.077 0 0 1-.008-.128a10 10 0 0 0 .372-.292a.07.07 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.07.07 0 0 1 .078.01q.181.149.373.292a.077.077 0 0 1-.006.127a12.3 12.3 0 0 1-1.873.892a.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.08.08 0 0 0 .084.028a19.8 19.8 0 0 0 6.002-3.03a.08.08 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.06.06 0 0 0-.031-.03M8.02 15.33c-1.182 0-2.157-1.085-2.157-2.419c0-1.333.956-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.956 2.418-2.157 2.418m7.975 0c-1.183 0-2.157-1.085-2.157-2.419c0-1.333.955-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.946 2.418-2.157 2.418"
      />
    </svg>
  );
}

/**
 * Help (and Settings > About): the ZomBeatz Discord, where bugs, ideas and the roadmap live. Discord first,
 * because most people have it and few have GitHub; email and GitHub stay one click away underneath.
 */
export function DiscordCard({ compact }: { compact?: boolean }) {
  return (
    <section className={`discord-card ${compact ? "compact" : ""}`} aria-label={tr("ZomBeatz Discord")}>
      <div className="discord-head">
        <span className="discord-logo">
          <DiscordMark size={compact ? 18 : 22} />
        </span>
        <div>
          <b>{tr("Join the ZomBeatz Discord")}</b>
          <p className="muted small">{tr("Report bugs, request features and see what's planned. Ask questions and talk with other people who use Zomello.")}</p>
        </div>
      </div>
      <div className="discord-actions">
        <button className="btn discord-btn" onClick={openDiscord}>
          <DiscordMark size={15} />{" "}{tr("Join the Discord")}
        </button>
        <button className="btn" onClick={() => void reportOnDiscord("bug")} title={tr("Copies your Zomello version and device, then opens #zomello-feedback")}>
          <Bug size={14} />{" "}{tr("Report a bug")}
        </button>
        <button className="btn" onClick={() => void reportOnDiscord("idea")}>
          <Lightbulb size={14} />{" "}{tr("Request a feature")}
        </button>
      </div>
      <p className="discord-alt muted small">
        {tr("Rather not use Discord?")}{" "}
        <button className="link-btn" onClick={() => void sendFeedback()}>
          {tr("Send us an email")}
        </button>{" "}
        {tr("or")}{" "}
        <button className="link-btn" onClick={reportOnGitHub}>
          {tr("report it on GitHub")}
        </button>
        {tr(". Your Zomello version and device are filled in for you.")}
      </p>
    </section>
  );
}
