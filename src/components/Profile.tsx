import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { Camera, Minus, Plus, Trash2, UserPen } from "lucide-react";
import { isServer, me, updateProfile, upload } from "../server";
import { usePeople } from "../people";
import { useStore } from "../store";
import { colorFor } from "../utils";
import { Avatar, ColorPicker, Modal } from "./ui";
import { tr } from "../i18n";

const toast = (text: string) => useStore.getState().toast(text);
const message = (e: unknown) => String(e instanceof Error ? e.message : e);

async function save(patch: Parameters<typeof updateProfile>[0], done?: string) {
  try {
    await updateProfile(patch);
    await usePeople.getState().load();
    if (done) toast(done);
  } catch (e) {
    toast(message(e));
  }
}

/** Zomello Server, Settings > Account: your picture, the color of your initials, and a line about you. */
export function ProfileEditor() {
  const mine = usePeople((s) => (me ? s.byId[me.id] : undefined));
  const name = useStore((s) => s.data.settings.me) || me?.displayName || "";
  const [about, setAbout] = useState(mine?.about ?? "");
  useEffect(() => setAbout(mine?.about ?? ""), [mine?.about]);
  const [file, setFile] = useState<File | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="field-row">
        <label>{tr("Picture")}</label>
        <div className="row gap wrap">
          <Avatar name={name} size={48} />
          <button className="btn sm" onClick={() => pick.current?.click()}>
            <Camera size={14} />{" "}{mine?.avatar ? tr("Change picture") : tr("Add a picture")}
          </button>
          {mine?.avatar && (
            <button className="btn sm ghost" onClick={() => void save({ avatar: "" }, tr("Picture removed"))}>
              <Trash2 size={14} />{" "}{tr("Remove")}
            </button>
          )}
          <input
            ref={pick}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) setFile(f);
            }}
          />
        </div>
      </div>
      <div className="field-row">
        <label>{tr("Color")}</label>
        {/* No color: the one Zomello picks from your name. */}
        <ColorPicker allowNone value={mine?.color ?? null} onChange={(c) => void save({ color: c ?? "" })} />
      </div>
      <div className="field-row">
        <label htmlFor="profile-about">{tr("About you")}</label>
        <input
          id="profile-about"
          className="profile-about"
          maxLength={160}
          placeholder={tr("A line others see, like what you do here")}
          value={about}
          onChange={(e) => setAbout(e.target.value)}
          onBlur={() => about.trim() !== (mine?.about ?? "") && void save({ about })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
      {file && (
        <PictureCropper
          file={file}
          onClose={() => setFile(null)}
          onDone={async (picture) => {
            try {
              const avatar = await upload(picture);
              await save({ avatar }, tr("Picture saved"));
              setFile(null);
            } catch (e) {
              toast(message(e));
            }
          }}
        />
      )}
    </>
  );
}

const VIEW = 240;
const OUT = 256;

/** Pick the part of a photo that becomes your picture: drag it, zoom it. It's saved small (256 pixels square). */
function PictureCropper({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: (f: File) => Promise<void> }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [bad, setBad] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.onerror = () => setBad(true);
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // The photo always covers the circle.
  const k = img ? (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * zoom : 1;
  const w = img ? img.naturalWidth * k : VIEW;
  const h = img ? img.naturalHeight * k : VIEW;
  const clamp = (o: { x: number; y: number }) => ({ x: Math.max(-(w - VIEW) / 2, Math.min((w - VIEW) / 2, o.x)), y: Math.max(-(h - VIEW) / 2, Math.min((h - VIEW) / 2, o.y)) });
  const at = clamp(off);
  const left = VIEW / 2 + at.x - w / 2;
  const top = VIEW / 2 + at.y - h / 2;
  const zoomBy = (d: number) => setZoom((z) => Math.min(4, Math.max(1, +(z + d).toFixed(2))));

  const finish = async () => {
    if (!img) return;
    setBusy(true);
    const c = document.createElement("canvas");
    c.width = c.height = OUT;
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, -left / k, -top / k, VIEW / k, VIEW / k, 0, 0, OUT, OUT);
    const as = (type: string) => new Promise<Blob | null>((r) => c.toBlob(r, type, 0.9));
    // WebP where the browser can make it (much smaller), else PNG.
    let blob = await as("image/webp");
    if (blob?.type !== "image/webp") blob = await as("image/png");
    if (blob) await onDone(new File([blob], blob.type === "image/webp" ? "picture.webp" : "picture.png", { type: blob.type }));
    setBusy(false);
  };

  return (
    <Modal onClose={onClose} width={340} className="cropper">
      <div className="cropper-body">
        <h3>{tr("Your picture")}</h3>
        {bad ? (
          <p className="danger-text small">{tr("That picture can't be opened here. Try a PNG or JPEG.")}</p>
        ) : (
          <>
            <div
              className="cropper-view"
              tabIndex={0}
              role="application"
              aria-label={tr("Drag the photo to choose what shows, or use the arrow keys")}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { x: e.clientX, y: e.clientY, from: at };
              }}
              onPointerMove={(e) => drag.current && setOff({ x: drag.current.from.x + e.clientX - drag.current.x, y: drag.current.from.y + e.clientY - drag.current.y })}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onWheel={(e) => zoomBy(e.deltaY < 0 ? 0.1 : -0.1)}
              onKeyDown={(e) => {
                const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
                if (step) (e.preventDefault(), setOff({ x: at.x + step[0], y: at.y + step[1] }));
              }}
            >
              {img && <img src={img.src} alt="" draggable={false} style={{ left, top, width: w, height: h }} />}
            </div>
            <div className="row gap cropper-zoom">
              <button className="icon-btn" aria-label={tr("Zoom out")} onClick={() => zoomBy(-0.25)}>
                <Minus size={15} />
              </button>
              <input type="range" min={1} max={4} step={0.01} value={zoom} aria-label={tr("Zoom")} onChange={(e) => setZoom(+e.target.value)} />
              <button className="icon-btn" aria-label={tr("Zoom in")} onClick={() => zoomBy(0.25)}>
                <Plus size={15} />
              </button>
            </div>
          </>
        )}
        <div className="row end gap">
          <button className="btn ghost" onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button className="btn primary" disabled={!img || busy} onClick={() => void finish()}>
            {busy ? tr("Saving…") : tr("Use this picture")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---- The profile card ----

const useCard = create<{ at: { name: string; x: number; y: number } | null }>(() => ({ at: null }));

/** Show someone's profile card next to what was clicked (Zomello Server). */
export function openProfile(name: string, anchor: Element) {
  if (!isServer) return;
  const r = anchor.getBoundingClientRect();
  useCard.setState({ at: { name, x: r.left, y: r.bottom + 6 } });
}

/** A face that opens the person's profile card (just the face away from a server). */
export function Face({ name, size }: { name: string; size?: number }) {
  if (!isServer) return <Avatar name={name} size={size} />;
  return (
    <button
      type="button"
      className="face-btn"
      aria-label={tr("{name}'s profile", { name })}
      onClick={(e) => {
        e.stopPropagation();
        openProfile(name, e.currentTarget);
      }}
    >
      <Avatar name={name} size={size} />
    </button>
  );
}

export function ProfileHost() {
  const at = useCard((s) => s.at);
  const p = usePeople((s) => (at ? s.byName[at.name.toLowerCase()] : undefined));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => useCard.setState({ at: null });
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      // Only the card closes, not the window under it.
      if (e.key === "Escape") (e.stopPropagation(), close());
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
    };
  }, [at]);
  if (!at || !p) return null;
  const left = Math.max(8, Math.min(at.x, innerWidth - 296));
  const top = Math.max(8, Math.min(at.y, innerHeight - 230));
  return createPortal(
    <div ref={box} className="profile-card" role="dialog" aria-label={p.displayName} style={{ left, top }}>
      <div className="profile-card-band" style={{ background: p.color ?? colorFor(p.displayName) }} />
      <Avatar name={p.displayName} size={64} />
      <b className="profile-card-name">{p.displayName}</b>
      <span className="muted small">@{p.username}</span>
      {p.about && <p className="profile-card-about">{p.about}</p>}
      {p.id === me?.id && (
        <button
          className="btn sm"
          onClick={() => {
            useCard.setState({ at: null });
            useStore.getState().navigate({ page: "settings" });
            setTimeout(() => document.getElementById("set-account")?.scrollIntoView({ block: "start" }), 50);
          }}
        >
          <UserPen size={14} />{" "}{tr("Edit your profile")}
        </button>
      )}
    </div>,
    document.body,
  );
}
