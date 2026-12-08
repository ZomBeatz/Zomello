import { useEffect, useRef, useState } from "react";
import { FileDown, FileUp, Globe, Trash2 } from "lucide-react";
import { addPack, inDeviceLanguage, languages, languageSetting, packToTranslate, readPack, removePack, setLanguage, tr } from "../i18n";
import { exportFile, openExternal } from "../storage";
import { useStore } from "../store";
import { ask } from "./ui";

const GUIDE = "https://docs.zombeatzmedia.com/zomello/languages";

/** A globe and "Lingua / Language": findable whatever language Zomello is in. */
export function LanguageLabel() {
  const here = tr("Language");
  return (
    <>
      <Globe size={16} aria-hidden /> {here}
      {here !== "Language" && <span lang="en"> / Language</span>}
    </>
  );
}

export function LanguageSelect({ id }: { id: string }) {
  // Always in the device's own language: the way back for someone who can't read the one Zomello is in.
  const [same, setSame] = useState({ text: "Same as this device", lang: "en" });
  useEffect(() => void inDeviceLanguage("Same as this device").then(setSame), []);
  return (
    <select id={id} value={languageSetting()} onChange={(e) => setLanguage(e.target.value)}>
      <option value="system" lang={same.lang}>
        {same.text}
      </option>
      {languages().map((l) => (
        <option key={l.code} value={l.code} lang={l.code}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

/** Settings > Appearance > Language: pick one, add a language file, or save one to translate. */
export function LanguageRow() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const mine = languages().filter((l) => l.added);

  const add = async (file: File) => {
    try {
      if (file.size > 2_000_000) throw new Error(tr("That isn't a Zomello language file."));
      const { pack, broken } = readPack(await file.text());
      const count = Object.keys(pack.texts).length;
      if (!count) throw new Error(tr("Nothing in that file is translated yet."));
      const note = broken.length ? " " + tr("Left out: {n}, because a part in curly brackets is missing or changed. The first one: “{first}”", { n: broken.length, first: broken[0] }) : "";
      if (await ask(tr("Use {language}? It has {count} translated texts.", { language: pack.language, count }) + note, { okText: tr("Use it") })) addPack(pack);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  const save = async () => {
    try {
      const pack = await packToTranslate();
      const path = await exportFile(JSON.stringify(pack, null, 2), `zomello-language-${pack.code || "new"}.json`, (share) =>
        useStore.getState().toast(tr("Your language file is ready."), { action: { label: tr("Share"), run: share } }),
      );
      if (path) setMsg({ text: tr("Saved to {path}", { path }) });
    } catch (e) {
      setMsg({ text: tr("Couldn't save the file: {e}", { e }), error: true });
    }
  };

  return (
    <>
      <div className="field-row">
        <label htmlFor="set-language" className="language-label">
          <LanguageLabel />
        </label>
        <LanguageSelect id="set-language" />
        <button className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {tr("Add or translate…")}
        </button>
      </div>
      {open && (
        <div className="language-more">
          <p className="muted small">
            {tr("A language file holds Zomello's texts in one language. Save one, fill in the translations, then add it here to try it. Anything left blank shows in English.")}{" "}
            <a href={GUIDE} onClick={(e) => (e.preventDefault(), void openExternal(GUIDE))}>
              {tr("How to translate")}
            </a>
          </p>
          <div className="row gap-sm wrap">
            <button className="btn sm" onClick={() => fileRef.current?.click()}>
              <FileUp size={14} /> {tr("Add a language file")}
            </button>
            <button className="btn sm" onClick={() => void save()}>
              <FileDown size={14} /> {tr("Save a file to translate")}
            </button>
            {mine.map((l) => (
              <button key={l.code} className="btn sm" onClick={() => removePack(l.code)}>
                <Trash2 size={14} /> {tr("Remove {language}", { language: l.name })}
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void add(f);
            }}
          />
          {msg && <p className={`small ${msg.error ? "danger-text" : "ok-text"}`}>{msg.text}</p>}
        </div>
      )}
    </>
  );
}
