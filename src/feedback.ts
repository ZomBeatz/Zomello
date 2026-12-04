import { recentProblems } from "./logs";
import { isRemote } from "./remote";
import { isServer } from "./server";
import { deviceWord, inTauri, isMobileApp, openExternal } from "./storage";
import { tr } from "./i18n";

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
