import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ClipboardList, Copy, MessagesSquare, Plus, Shield, Trash2 } from "lucide-react";
import { boardForm, setBoardOptions, type BoardForm } from "../server";
import { tryIt } from "../social";
import { useStore } from "../store";
import type { Board, BoardRole, RoleRules } from "../types";
import { byOrder, PALETTE, uid } from "../utils";
import { copyText } from "./Markdown";
import { CustomRules, Tick } from "./PeopleAccess";
import { ask, ColorPicker, Popover } from "./ui";
import { tr } from "../i18n";

/** Share window, for the board's owner: chat, permission style, roles and the request form. */
export function BoardOptions({ board, onChanged }: { board: Board; onChanged: () => void }) {
  const roles = board.style === "roles";
  const set = (o: Parameters<typeof setBoardOptions>[1]) => tryIt(setBoardOptions(board.id, o)).then(onChanged);
  return (
    <>
      <h4>
        <MessagesSquare size={15} /> {tr("Chat")}
      </h4>
      <Tick on={board.chat} onChange={(chat) => void set({ chat })}>
        {tr("This board has a chat, for everyone on it")}
      </Tick>
      <h4>
        <Shield size={15} /> {tr("Permissions")}
      </h4>
      <div className="seg" role="group" aria-label={tr("Permissions")}>
        <button className={roles ? "" : "active"} aria-pressed={!roles} onClick={() => roles && void set({ style: "simple" })}>
          {tr("Simple")}
        </button>
        <button className={roles ? "active" : ""} aria-pressed={roles} onClick={() => !roles && void set({ style: "roles" })}>
          {tr("Roles")}
        </button>
      </div>
      <p className="muted small">
        {roles
          ? tr("Make your own roles and decide what each one can do, bucket by bucket. Roles higher in the list outrank the ones below.")
          : tr("Each person can edit, check off or only view. Good for most boards.")}
      </p>
      {roles && <RolesEditor key={JSON.stringify(board.roles)} board={board} save={(r) => set({ roles: r })} />}
      <RequestForm board={board} />
    </>
  );
}

function RolesEditor({ board, save }: { board: Board; save: (roles: BoardRole[]) => Promise<void> }) {
  const [roles, setRoles] = useState<BoardRole[]>(board.roles ?? []);
  const [open, setOpen] = useState<string | null>(null);
  const changed = JSON.stringify(roles) !== JSON.stringify(board.roles ?? []);
  const patch = (id: string, p: Partial<BoardRole>) => setRoles((all) => all.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const rule = (r: BoardRole, p: Partial<RoleRules>) => patch(r.id, { rules: { ...r.rules, ...p } });
  const move = (i: number, by: number) => {
    const next = [...roles];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setRoles(next);
  };
  return (
    <div className="roles">
      {roles.map((r, i) => {
        const people = board.members?.filter((m) => m.role === `r:${r.id}`).length ?? 0;
        const rules = r.rules ?? {};
        return (
          <div key={r.id} className="role">
            <div className="row gap-sm">
              <button className="icon-btn tiny" aria-expanded={open === r.id} aria-label={tr("What {name} can do", { name: r.name })} onClick={() => setOpen(open === r.id ? null : r.id)}>
                {open === r.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
              <Popover trigger={(_, t) => <button className="role-color" style={{ background: r.color ?? "var(--muted)" }} title={tr("Color")} aria-label={tr("Color")} onClick={t} />}>
                {(close) => <ColorPicker value={r.color ?? ""} onChange={(c) => (patch(r.id, { color: c ?? undefined }), close())} />}
              </Popover>
              <input className="grow" maxLength={60} value={r.name} aria-label={tr("Role name")} onChange={(e) => patch(r.id, { name: e.target.value })} />
              <button className="icon-btn tiny" disabled={i === 0} title={tr("Move up")} aria-label={tr("Move up")} onClick={() => move(i, -1)}>
                <ArrowUp size={14} />
              </button>
              <button className="icon-btn tiny" disabled={i === roles.length - 1} title={tr("Move down")} aria-label={tr("Move down")} onClick={() => move(i, 1)}>
                <ArrowDown size={14} />
              </button>
              <button
                className="icon-btn tiny"
                title={tr("Delete role")}
                aria-label={tr("Delete role")}
                onClick={async () => {
                  if (!people || (await ask(tr("Delete the role “{name}”? People who have it ({n}) can then only view.", { name: r.name, n: people }), { okText: tr("Delete role"), danger: true })))
                    setRoles((all) => all.filter((x) => x.id !== r.id));
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {open === r.id && (
              <div className="role-rules">
                <Tick on={rules.full} onChange={(full) => rule(r, { full })}>{tr("Change anything on the board")}</Tick>
                <Tick on={rules.invite} onChange={(invite) => rule(r, { invite })}>{tr("Invite people, and give out the roles below this one")}</Tick>
                <Tick on={rules.moderate} onChange={(moderate) => rule(r, { moderate })}>{tr("Delete other people's chat messages")}</Tick>
                <label className="check-row small">
                  {tr("Chat")}
                  <select value={rules.chat ?? "write"} onChange={(e) => rule(r, { chat: e.target.value as RoleRules["chat"] })}>
                    <option value="write">{tr("read and write")}</option>
                    <option value="read">{tr("only read")}</option>
                    <option value="none">{tr("hidden")}</option>
                  </select>
                </label>
                {!rules.full && <CustomRules board={board} rules={rules} onChange={(p) => rule(r, p)} />}
              </div>
            )}
          </div>
        );
      })}
      <div className="row gap-sm">
        <button
          className="btn sm ghost"
          onClick={() => {
            const id = uid();
            setRoles([...roles, { id, name: tr("New role"), color: PALETTE[roles.length % PALETTE.length], rules: { otherBuckets: "see", comment: true, status: "own", chat: "write" } }]);
            setOpen(id);
          }}
        >
          <Plus size={14} /> {tr("Add a role")}
        </button>
        {changed && (
          <button className="btn sm primary" disabled={roles.some((r) => !r.name.trim())} onClick={() => void save(roles)}>
            {tr("Save roles")}
          </button>
        )}
      </div>
    </div>
  );
}

/** A public page where people without an account send in a request, which becomes a card. */
function RequestForm({ board }: { board: Board }) {
  const all = useStore((s) => s.data.lists);
  const lists = Object.values(all).filter((l) => l.boardId === board.id && !l.archived).sort(byOrder);
  const [form, setForm] = useState<BoardForm | null>(null);
  useEffect(() => void boardForm.get(board.id).then(setForm).catch(() => {}), [board.id]);
  const save = (f: Partial<BoardForm> & { newLink?: boolean }) =>
    tryIt(
      boardForm
        .set(board.id, {
          listId: form?.listId ?? lists[0]?.id,
          title: form?.title ?? board.title,
          intro: form?.intro ?? tr("Tell us what you need. It goes straight to our board."),
          ...f,
          lang: document.documentElement.lang || "en",
          labels: { name: tr("Your name"), what: tr("What do you need?"), details: tr("Details (optional)"), send: tr("Send"), thanks: tr("Thanks, we got it!"), another: tr("Send another") },
        })
        .then(setForm),
    );
  const url = form?.path && location.origin + form.path;
  return (
    <>
      <h4>
        <ClipboardList size={15} /> {tr("Request form")}
      </h4>
      <Tick
        on={!!form}
        onChange={async (on) => {
          if (on) void save({});
          else if (await ask(tr("Turn the form off? Its link stops working. Cards it made stay."), { okText: tr("Turn off"), danger: true })) void tryIt(boardForm.remove(board.id).then(() => setForm(null)));
        }}
      >
        {tr("People without an account can send in requests, which become cards here")}
      </Tick>
      {form && url && (
        <div className="request-form">
          <div className="row gap-sm wrap">
            <code className="ellipsis grow">{url}</code>
            <button className="btn sm" onClick={() => void copyText(url)}>
              <Copy size={14} /> {tr("Copy")}
            </button>
            <button
              className="btn sm ghost"
              onClick={async () => {
                if (await ask(tr("Make a new link? The old one stops working."), { okText: tr("Make a new link") })) void save({ newLink: true });
              }}
            >
              {tr("New link")}
            </button>
          </div>
          <label>
            {tr("Title")}
            <input defaultValue={form.title} maxLength={120} onBlur={(e) => e.target.value !== form.title && void save({ title: e.target.value })} />
          </label>
          <label>
            {tr("Text at the top")}
            <textarea rows={2} defaultValue={form.intro} maxLength={1000} onBlur={(e) => e.target.value !== form.intro && void save({ intro: e.target.value })} />
          </label>
          <label>
            {tr("New cards go to")}
            <select value={form.listId} onChange={(e) => void save({ listId: e.target.value })}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">{tr("Anyone with the link can send a request. They can't see the board.")}</p>
        </div>
      )}
    </>
  );
}
