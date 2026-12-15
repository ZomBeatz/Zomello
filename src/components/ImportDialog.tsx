import { useEffect, useRef, useState } from "react";
import { AlertTriangle, FileUp, Link2, X } from "lucide-react";
import { useStore } from "../store";
import { importStats, importTrelloLink, parseImportFile, type ImportedBoard } from "../importers";
import { Modal } from "./ui";
import { registerDropZone } from "../fileDrop";
import { fileFromPath, inTauri } from "../storage";
import { plural } from "../utils";
import { isBoardFile, openBoardFile } from "../boardFile";
import { tr, trx } from "../i18n";

export function ImportDialog() {
  const close = () => useStore.getState().setOverlay({ importOpen: false });
  const [board, setBoard] = useState<ImportedBoard | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [addPeople, setAddPeople] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const people = useStore((s) => s.data.settings.people);

  const load = async (f: File) => {
    setBusy(true);
    setError("");
    if (isBoardFile(f.name)) {
      // A Zomello board file needs no preview: it opens as a new board as-is.
      close();
      return openBoardFile(new Uint8Array(await f.arrayBuffer()));
    }
    try {
      const b = await parseImportFile(f);
      setBoard(b);
      setTitle(b.title);
    } catch (e) {
      setBoard(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const fromLink = async () => {
    setBusy(true);
    setError("");
    try {
      const b = await importTrelloLink(link);
      setBoard(b);
      setTitle(b.title);
    } catch (e) {
      setBoard(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doImport = () => {
    if (!board) return;
    const st = useStore.getState();
    const id = st.importBoard({ ...board, title: title.trim() || board.title }, { addPeople });
    close();
    st.navigate({ page: "board", boardId: id });
    st.toast(tr("Imported “{title}” from {source}", { title, source: board.source }), { undo: true });
  };

  useEffect(
    () =>
      registerDropZone("import", ({ files, paths }) => {
        if (files[0]) void load(files[0]);
        else if (paths[0] && inTauri) void fileFromPath(paths[0]).then(load, (err) => setError(String(err)));
      }),
  );

  const stats = board && importStats(board);
  const newPeople = board ? board.people.filter((p) => !people.includes(p)) : [];

  return (
    <Modal onClose={close} width={600} className="import-dialog">
      <header className="customize-head">
        <h2>{tr("Import a board")}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        <div
          data-file-drop="import"
          className="import-drop"
          onClick={() => fileRef.current?.click()}
        >
          <FileUp size={28} />
          <b>{busy ? tr("Reading…") : tr("Choose or drop an export file")}</b>
          <span className="muted small">{tr("Zomello board file · Trello .json · Planner .xlsx or .csv")}</span>
          <input
            ref={fileRef}
            type="file"
            accept=".zomello,.json,.xlsx,.csv,application/json,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void load(f);
            }}
          />
        </div>

        <form
          className="import-link"
          onSubmit={(e) => {
            e.preventDefault();
            if (link.trim() && !busy) void fromLink();
          }}
        >
          <Link2 size={16} />
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder={tr("Or paste a public Trello board or template link")} aria-label={tr("Public Trello board or template link")} />
          <button type="submit" className="btn" disabled={!link.trim() || busy}>
            {tr("Get board")}
          </button>
        </form>

        {error && (
          <p className="danger-text small">
            <AlertTriangle size={13} /> {error}
          </p>
        )}

        {board && stats && (
          <div className="import-preview">
            <label className="field">
              <span className="cf-name">{tr("Board name")}</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <p>
              {tr("From")}{" "}<b>{board.source}</b>{trx(": {lists} buckets, {cards} cards, {labels} labels", { lists: stats.lists, cards: stats.cards, labels: stats.labels })}
              {stats.people ? tr(", {people} people", { people: stats.people }) : ""}.
            </p>
            <ul className="import-lists">
              {board.lists.map((l, i) => (
                <li key={i}>
                  <span className="grow">{l.name}</span>
                  <span className="muted small">{plural(l.cards.length, "card")}{l.archived ? tr(" · archived") : ""}</span>
                </li>
              ))}
            </ul>
            {newPeople.length > 0 && (
              <label className="check-row">
                <input type="checkbox" checked={addPeople} onChange={(e) => setAddPeople(e.target.checked)} />
                
                {newPeople.length === 1 ? tr("Add 1 person to Zomello ({names}", { names: newPeople.slice(0, 4).join(", ") }) : tr("Add {n} people to Zomello ({names}", { n: newPeople.length, names: newPeople.slice(0, 4).join(", ") })}
                {newPeople.length > 4 ? "…" : ""})
              </label>
            )}
            {board.warnings.map((w) => (
              <p key={w} className="muted small">
                <AlertTriangle size={12} /> {w}
              </p>
            ))}
            <div className="row end gap">
              <button className="btn" onClick={() => setBoard(null)}>
                {tr("Pick another file")}
              </button>
              <button className="btn primary" onClick={doImport}>
                {tr("Import as a new board")}
              </button>
            </div>
          </div>
        )}

        <details className="import-help">
          <summary>{tr("How do I export from Trello or Planner?")}</summary>
          <p>
            <b>{tr("Zomello:")}</b>{" "}{tr("on the board,")}{" "}<i>⋯</i> → <i>{tr("Save as board file")}</i>{tr(". Anyone with Zomello can open that file to get a copy of the board, attachments included.")}
          </p>
          <p>
            <b>{tr("Trello:")}</b>{" "}{tr("open the board →")}{" "}<i>{tr("⋯ Menu")}</i> → <i>{tr("Print, export, and share")}</i> → <i>{tr("Export as JSON")}</i>{tr(", then save the page as a .json file.")}
          </p>
          <p>
            <b>{tr("Microsoft Planner:")}</b>{" "}{tr("open the plan →")}{" "}<i>⋯</i>{" "}{tr("next to the plan name →")}{" "}<i>{tr("Export plan to Excel")}</i>{tr(". Use the .xlsx file as is (or save it as .csv).")}
          </p>
          <p className="muted small">{tr("Imports always create a new board, so nothing you already have is changed. Ctrl+Z undoes an import.")}</p>
        </details>
      </div>
    </Modal>
  );
}
