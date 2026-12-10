import { inTauri } from "./storage";
import { useStore } from "./store";
import { tr } from "./i18n";

/** Clipboard API first; falls back to the old selection + copy command (works in more webviews). */
export async function copyText(text: string, done = tr("Copied to clipboard")) {
  let ok = false;
  try {
    if (inTauri) {
      const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
      await writeText(text);
    } else await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } finally {
      ta.remove();
    }
  }
  useStore.getState().toast(ok ? done : tr("Couldn't copy. Select the text and press Ctrl+C."), { key: "copy" });
}
