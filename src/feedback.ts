import { recentProblems } from "./logs";
import { isRemote } from "./remote";
import { isServer } from "./server";
import { deviceWord, inTauri, isMobileApp, openExternal } from "./storage";
import { tr } from "./i18n";
import { copyText } from "./clipboard";

/** The ZomBeatz Media Discord (a permanent invite). Bugs and ideas go in #zomello-feedback, chat in #zomello-chat. */
export const DISCORD = "https://discord.zombeatzmedia.com";
const ISSUES = "https://github.com/ZomBeatz/Zomello/issues/new";

/** The bug form's "Where does it happen?" answer for this copy of Zomello. */
function bugDevice(): string {
  const ua = navigator.userAgent;
  if (isServer) return "Zomello Server (Docker or direct install)";
  if (!inTauri && !isMobileApp && /zombeatzmedia\.com|github\.io/.test(location.host)) return "The online demo in a browser";
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPhone or iPad";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Macintosh/i.test(ua)) return "Mac";
  return /Linux/i.test(ua) ? "Linux" : "";
}

/**
 * Help > Report on Discord: copies the version and device (what the #zomello-feedback guide asks for), then
 * opens the invite. People already in the server can type /bug there for a short form.
 */
export async function reportOnDiscord(kind: "bug" | "idea" = "bug"): Promise<void> {
  const details = tr("Zomello {__APP_VERSION__}, {whichZomello}.", { __APP_VERSION__, whichZomello: whichZomello() });
  await copyText(
    details,
    kind === "bug"
      ? tr("Copied your Zomello version and device. Post in #zomello-feedback (or type /bug) and paste them in.")
      : tr("Copied your Zomello version. Post your idea in #zomello-feedback (or type /idea)."),
  );
  void openExternal(DISCORD);
}

/** Help > Report on GitHub: the bug form with the version and device filled in. Nothing else goes in the link. */
export function reportOnGitHub(): void {
  const q = new URLSearchParams({ template: "bug.yml", version: __APP_VERSION__ });
  const device = bugDevice();
  if (device) q.set("device", device);
  void openExternal(`${ISSUES}?${q}`);
}

export const openDiscord = () => void openExternal(DISCORD);

const CONTACT = "info@zombeatzmedia.com";

/** Which Zomello this is, in plain words ("the Android app", "the Windows app", "a browser on an iPad"…). */
function whichZomello(): string {
  const ua = navigator.userAgent;
  const system = /Android/i.test(ua)
    ? "Android"
    : /iPhone/i.test(ua)
      ? "iPhone"
      : /iPad/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
        ? "iPad"
        : /Windows/i.test(ua)
          ? "Windows"
          : /Macintosh/i.test(ua)
            ? tr("Mac")
            : /Linux/i.test(ua)
              ? "Linux"
              : tr("an unknown system");
  const where = isServer ? tr(", on a Zomello Server") : isRemote ? tr(", using a computer's boards") : "";
  if (isMobileApp || inTauri) return tr("the {system} app{where}", { system, where });
  return tr("a browser on {system}{where}", { system, where });
}

/** Help > Send feedback: an email to us with the version, device and recent problems already filled in. */
export async function sendFeedback(): Promise<void> {
  const subject = tr("Zomello feedback ({__APP_VERSION__})", { __APP_VERSION__ });
  // The last few problems from this device's log, if any (a mail link can't carry much more).
  let problems = await recentProblems(8);
  while (problems.join("\n").length > 1200) problems = problems.slice(1);
  const body = [
    tr("What happened, or what would you like?"),
    "",
    "",
    tr("Steps, if something went wrong:"),
    "1. ",
    "",
    "---",
    tr("Zomello {__APP_VERSION__}, {whichZomello} (this {deviceWord}).", { __APP_VERSION__, whichZomello: whichZomello(), deviceWord }),
    ...(problems.length ? ["", tr("Recent problems from this device's log:"), ...problems] : []),
  ].join("\n");
  void openExternal(`mailto:${CONTACT}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
}
