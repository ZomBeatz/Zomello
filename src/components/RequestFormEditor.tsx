import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { boardForm, fileUrl, sharing, upload, type BoardForm, type FormQuestion, type FormQuestionType, type Member } from "../server";
import { openExternal } from "../storage";
import { tryIt } from "../social";
import { useStore } from "../store";
import type { Board, FieldDef } from "../types";
import { byOrder, defaultPriority, priorityList, uid } from "../utils";
import { Tick } from "./PeopleAccess";
import { ColorPicker, Modal, useSaveOnUnmount } from "./ui";
import { tr } from "../i18n";

const TYPES: { id: FormQuestionType; name: () => string }[] = [
  { id: "short", name: () => tr("Short answer") },
  { id: "long", name: () => tr("Paragraph") },
  { id: "choice", name: () => tr("Choice list") },
  { id: "checks", name: () => tr("Checkboxes") },
  { id: "date", name: () => tr("Date") },
  { id: "email", name: () => tr("Email") },
  { id: "number", name: () => tr("Number") },
];
const hasChoices = (t: FormQuestionType) => t === "choice" || t === "checks";

/** Whether a question of this type can fill in a field of that type (the server checks the same: forms.rs `fits`). */
export function fits(q: FormQuestionType, f: FieldDef["type"]): boolean {
  switch (f) {
    case "text":
      return q !== "number" && q !== "date";
    case "url":
      return q === "short" || q === "email";
    case "number":
      return q === "number";
    case "date":
      return q === "date";
    case "select":
      return q === "choice";
    case "checkbox":
      return q === "checks";
  }
}

/** The page's words the owner can change, with what they say at first. */
const WORDS = (): [string, string, string][] => [
  ["name", tr("Name box"), tr("Your name")],
  ["what", tr("Request box (becomes the card's title)"), tr("What do you need?")],
  ["details", tr("Details box"), tr("Details (optional)")],
  ["send", tr("Send button"), tr("Send")],
  ["thanks", tr("Thank-you message"), tr("Thanks, we got it!")],
  ["another", tr("Link to send another"), tr("Send another")],
];
/** Words that always follow the owner's language. The server fills in {q}, {file}, {n} and {mb}. */
const autoWords = () => ({
  optional: tr("optional"),
  files: tr("Attach files"),
  filesNote: tr("up to {n} files, {mb} MB each"),
  missing: tr("Please answer “{q}”."),
  tooBig: tr("{file} is too big: each file can be {mb} MB at most."),
  busy: tr("Too many requests right now. Please try again in an hour."),
  filesAgain: tr("Please attach your files again."),
  /** On the card: who sent it. */
  from: tr("From"),
});

/** A form as the server sent it, with anything an older server didn't keep filled in. */
export function normalForm(sent: BoardForm): BoardForm {
  const f = sent as Partial<BoardForm> & Pick<BoardForm, "listId" | "title" | "intro" | "path">;
  return {
    ...f,
    labels: f.labels ?? {},
    name: f.name ?? "required",
    details: f.details ?? true,
    questions: f.questions ?? [],
    defaults: { labelIds: [], priority: null, assignees: [], dueDays: null, ...f.defaults },
    look: { color: null, logo: null, ...f.look },
    files: !!f.files,
    maxFiles: f.maxFiles ?? 3,
    fileMb: f.fileMb ?? 10,
  };
}

/** What's sent to the server: the whole form (it keeps only what it's given). Half-written questions wait. */
export function formToSave(board: Board, f: Partial<BoardForm> & Pick<BoardForm, "listId" | "title" | "intro">, extra: { newLink?: boolean } = {}) {
  const labels = f.labels ?? {};
  return {
    listId: f.listId,
    title: f.title,
    intro: f.intro,
    lang: document.documentElement.lang || "en",
    labels: { ...autoWords(), ...Object.fromEntries(WORDS().map(([k, , start]) => [k, labels[k]?.trim() || start])) },
    name: f.name ?? "required",
    details: f.details ?? true,
    questions: (f.questions ?? []).filter((q) => q.label.trim() && (!hasChoices(q.type) || q.options.some((o) => o.trim()))),
    defaults: { labelIds: [], assignees: [], dueDays: null, ...f.defaults, priority: f.defaults?.priority ?? defaultPriority(board) },
    look: { color: null, logo: null, ...f.look },
    files: !!f.files,
    ...extra,
  };
}

const DUE = (): [number | null, string][] => [
  [null, tr("No due date")],
  [0, tr("The same day")],
  [1, tr("The next day")],
  [2, tr("In 2 days")],
  [3, tr("In 3 days")],
  [7, tr("In a week")],
  [14, tr("In 2 weeks")],
  [30, tr("In a month")],
];

/** The request form's settings: its questions, what new cards get, how it looks, files and wording. */
export function RequestFormEditor({ board, form, onSaved, onClose }: { board: Board; form: BoardForm; onSaved: (f: BoardForm) => void; onClose: () => void }) {
  const all = useStore((s) => s.data.lists);
  const lists = Object.values(all).filter((l) => l.boardId === board.id && !l.archived).sort(byOrder);
  const [draft, setDraft] = useState(form);
  const latest = useRef(form);
  const dirty = useRef(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  useEffect(() => void sharing(board.id).then((s) => setMembers(s.members), () => {}), [board.id]);

  const save = async (f = latest.current) => {
    dirty.current = false;
    let saved: BoardForm | null = null;
    if (await tryIt(boardForm.set(board.id, formToSave(board, f)).then((r) => void (saved = r)))) {
      onSaved({ ...f, path: saved!.path, fileMb: saved!.fileMb ?? f.fileMb, maxFiles: saved!.maxFiles ?? f.maxFiles });
    }
  };
  /** Change the form; `now`: save right away (typing waits for the box to lose focus). */
  const change = (patch: Partial<BoardForm>, now = true) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setDraft(next);
    dirty.current = true;
    if (now) void save(next);
  };
  useSaveOnUnmount(() => dirty.current && void save());
  const blur = () => dirty.current && void save();

  const fields = board.fields ?? [];
  const sameName = (label: string, type: FormQuestionType) => fields.find((f) => fits(type, f.type) && f.name.trim().toLowerCase() === label.trim().toLowerCase())?.id ?? null;
  const setQ = (i: number, patch: Partial<FormQuestion>, now = true) => change({ questions: latest.current.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }, now);
  const move = (i: number, by: number) => {
    const qs = [...latest.current.questions];
    [qs[i], qs[i + by]] = [qs[i + by], qs[i]];
    change({ questions: qs });
  };
  const d = draft.defaults;
  const setD = (patch: Partial<BoardForm["defaults"]>) => change({ defaults: { ...latest.current.defaults, ...patch } });
  const setLook = (patch: Partial<BoardForm["look"]>) => change({ look: { ...latest.current.look, ...patch } });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const url = location.origin + draft.path;

  return (
    <Modal onClose={onClose} width={640} className="rf-editor">
      <header className="customize-head">
        <h2>{tr("Request form")}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body rf-body">
        <div className="row gap-sm wrap">
          <code className="ellipsis grow">{url}</code>
          <button className="btn sm" onClick={() => void openExternal(url)}>
            <ExternalLink size={14} /> {tr("Open the form")}
          </button>
        </div>

        <section>
          <h4>{tr("Page")}</h4>
          <label>
            {tr("Title")}
            <input value={draft.title} maxLength={120} onChange={(e) => change({ title: e.target.value }, false)} onBlur={blur} />
          </label>
          <label>
            {tr("Text at the top")}
            <textarea rows={2} value={draft.intro} maxLength={2000} onChange={(e) => change({ intro: e.target.value }, false)} onBlur={blur} />
          </label>
          <label>
            {tr("New cards go to")}
            <select value={draft.listId} onChange={(e) => change({ listId: e.target.value })}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section>
          <h4>{tr("Questions")}</h4>
          <label>
            {tr("Their name")}
            <select value={draft.name} onChange={(e) => change({ name: e.target.value as BoardForm["name"] })}>
              <option value="required">{tr("Required")}</option>
              <option value="optional">{tr("Optional")}</option>
              <option value="off">{tr("Don't ask")}</option>
            </select>
          </label>
          <p className="muted small">{tr("“{what}” is always asked: it becomes the card's title.", { what: draft.labels.what || tr("What do you need?") })}</p>
          <Tick on={draft.details} onChange={(details) => change({ details })}>
            {tr("A box for details")}
          </Tick>
          {draft.questions.length > 0 && (
            <ol className="rf-questions">
              {draft.questions.map((q, i) => {
                const fitting = fields.filter((f) => fits(q.type, f.type));
                return (
                  <li key={q.id} className="rf-question">
                    <div className="row gap-sm">
                      <input
                        className="grow"
                        value={q.label}
                        maxLength={200}
                        placeholder={tr("Question")}
                        aria-label={tr("Question")}
                        autoFocus={!q.label}
                        onChange={(e) => {
                          const label = e.target.value;
                          // Linked by name, unless someone picked the field by hand.
                          const auto = q.field === null || q.field === sameName(q.label, q.type);
                          setQ(i, { label, field: auto ? sameName(label, q.type) : q.field }, false);
                        }}
                        onBlur={blur}
                      />
                      <select
                        value={q.type}
                        aria-label={tr("Answer type")}
                        onChange={(e) => {
                          const type = e.target.value as FormQuestionType;
                          const keep = fields.some((f) => f.id === q.field && fits(type, f.type));
                          setQ(i, { type, field: keep ? q.field : sameName(q.label, type) });
                        }}
                      >
                        {TYPES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name()}
                          </option>
                        ))}
                      </select>
                    </div>
                    {hasChoices(q.type) && (
                      <textarea
                        rows={3}
                        value={q.options.join("\n")}
                        placeholder={tr("One choice on each line")}
                        aria-label={tr("Choices")}
                        onChange={(e) => setQ(i, { options: e.target.value.split("\n").slice(0, 30) }, false)}
                        onBlur={blur}
                      />
                    )}
                    <div className="row gap-sm wrap">
                      <Tick on={q.required} onChange={(required) => setQ(i, { required })}>
                        {tr("Required")}
                      </Tick>
                      {fitting.length > 0 && (
                        <label className="rf-inline">
                          {tr("Fills in")}
                          <select value={q.field ?? ""} onChange={(e) => setQ(i, { field: e.target.value || null })}>
                            <option value="">{tr("No field")}</option>
                            {fitting.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <span className="grow" />
                      <button className="icon-btn" disabled={i === 0} title={tr("Move up")} aria-label={tr("Move up")} onClick={() => move(i, -1)}>
                        <ArrowUp size={14} />
                      </button>
                      <button className="icon-btn" disabled={i === draft.questions.length - 1} title={tr("Move down")} aria-label={tr("Move down")} onClick={() => move(i, 1)}>
                        <ArrowDown size={14} />
                      </button>
                      <button className="icon-btn" title={tr("Remove question")} aria-label={tr("Remove question")} onClick={() => change({ questions: latest.current.questions.filter((_, j) => j !== i) })}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {draft.questions.length < 20 && (
            <button
              className="btn sm"
              onClick={() =>
                change({ questions: [...latest.current.questions, { id: uid().replace(/-/g, "").slice(0, 12), label: "", type: "short", required: false, options: [], field: null }] }, false)
              }
            >
              <Plus size={14} /> {tr("Add a question")}
            </button>
          )}
          {fields.length > 0 && <p className="muted small">{tr("An answer can fill in one of this board's fields. A question with the same name as a field fills it in by itself.")}</p>}
        </section>

        <section>
          <h4>{tr("Every new card gets")}</h4>
          {board.labels.length > 0 && (
            <div className="rf-field">
              <span>{tr("Labels")}</span>
              <div className="rf-chips">
                {board.labels.map((l) => (
                  <button key={l.id} className={`rf-chip ${d.labelIds.includes(l.id) ? "on" : ""}`} aria-pressed={d.labelIds.includes(l.id)} onClick={() => setD({ labelIds: toggle(d.labelIds, l.id) })}>
                    <span className="dot" style={{ background: l.color }} />
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {members.length > 0 && (
            <div className="rf-field">
              <span>{tr("Assigned to")}</span>
              <div className="rf-chips">
                {members.map((m) => (
                  <button key={m.userId} className={`rf-chip ${d.assignees.includes(m.displayName) ? "on" : ""}`} aria-pressed={d.assignees.includes(m.displayName)} onClick={() => setD({ assignees: toggle(d.assignees, m.displayName) })}>
                    {m.displayName}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="row gap wrap">
            <label>
              {tr("Priority")}
              <select value={d.priority ?? defaultPriority(board)} onChange={(e) => setD({ priority: e.target.value })}>
                {priorityList(board).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Due")}
              <select value={d.dueDays ?? ""} onChange={(e) => setD({ dueDays: e.target.value === "" ? null : Number(e.target.value) })}>
                {DUE().map(([n, name]) => (
                  <option key={name} value={n ?? ""}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {d.assignees.length > 0 && <p className="muted small">{tr("The people it's assigned to hear about each new request, as you do.")}</p>}
        </section>

        <section>
          <h4>{tr("Look")}</h4>
          <span className="rf-label">{tr("Color")}</span>
          <ColorPicker value={draft.look.color} allowNone onChange={(color) => setLook({ color })} />
          <span className="rf-label">{tr("Logo")}</span>
          <div className="row gap-sm wrap">
            {draft.look.logo ? (
              <>
                <img className="rf-logo" src={fileUrl(draft.look.logo)} alt={tr("Logo")} />
                <button className="btn sm ghost" onClick={() => setLook({ logo: null })}>
                  {tr("Remove")}
                </button>
              </>
            ) : (
              <button className="btn sm" disabled={busy} onClick={() => logoInput.current?.click()}>
                <ImagePlus size={14} /> {busy ? tr("Sending…") : tr("Add a logo")}
              </button>
            )}
            <input
              ref={logoInput}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/gif,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                try {
                  setLook({ logo: await upload(file) });
                } catch (err) {
                  useStore.getState().toast(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </div>
          {!draft.look.logo && <p className="muted small">{board.icon ? tr("Without a logo, the page shows the board's icon.") : tr("A PNG, JPEG, GIF or WebP picture.")}</p>}
        </section>

        <section>
          <h4>{tr("Files")}</h4>
          <Tick on={draft.files} onChange={(files) => change({ files })}>
            {tr("People can attach files (up to {n}, {mb} MB each)", { n: draft.maxFiles, mb: draft.fileMb })}
          </Tick>
          <p className="muted small">{tr("Files are kept on this server, on the card they came with.")}</p>
        </section>

        <details className="rf-words">
          <summary>{tr("Change the wording")}</summary>
          {WORDS().map(([k, what, start]) => (
            <label key={k}>
              {what}
              <input value={draft.labels[k] ?? start} maxLength={300} onChange={(e) => change({ labels: { ...latest.current.labels, [k]: e.target.value } }, false)} onBlur={blur} />
            </label>
          ))}
        </details>
      </div>
    </Modal>
  );
}
