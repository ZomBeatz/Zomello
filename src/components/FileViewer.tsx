import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileQuestion, FileText, Minus, Music, Plus, X } from "lucide-react";
import type { Unzipped } from "fflate";
import { colName, decodeText, extOf, guessDelimiter, kindOf, looksLikeText, parseCsv, readDocx, readOdp, readOds, readOdt, readPptx, readXlsx, unzipParts, zipEntries, type Block, type FileKind, type Run, type Sheet, type Slide } from "../fileKinds";
import { isPhoneOrTablet, openExternal, openStored, saveStoredFile, storedSrc } from "../storage";
import { fileSize } from "../utils";
import { Markdown } from "./Markdown";
import { tr } from "../i18n";

/** A stored file to show: an attachment, a chat file, a form upload. */
export interface ViewFile {
  name: string;
  url: string;
  size?: number;
  mime?: string;
}

const useViewer = create<{ files: ViewFile[]; index: number }>(() => ({ files: [], index: 0 }));

/** Show a stored file inside Zomello (with the others, to page through with the arrow keys). */
export function viewFile(file: ViewFile, all?: ViewFile[]) {
  const files = all?.some((f) => f.url === file.url) ? all : [file];
  useViewer.setState({ files, index: Math.max(0, files.findIndex((f) => f.url === file.url)) });
}

/** Files bigger than this aren't read into the page (they still open in another app). */
const MAX_READ = 100 * 1024 * 1024;
/** Text past this is cut off. */
const MAX_TEXT = 1024 * 1024;

export function FileViewerHost() {
  const { files, index } = useViewer();
  const f = files[index];
  const close = () => useViewer.setState({ files: [], index: 0 });
  const go = (d: number) => useViewer.setState({ index: (index + d + files.length) % files.length });
  useEffect(() => {
    if (!f) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (files.length > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !(e.target as HTMLElement).closest("input, textarea, select, video, audio")) go(e.key === "ArrowRight" ? 1 : -1);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation(); // close only the file, not the card under it
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  if (!f) return null;
  const kind = kindOf(f.name, f.mime);
  return createPortal(
    <div className={`file-viewer fv-is-${kind}`} role="dialog" aria-modal="true" aria-label={f.name}>
      <header className="fv-bar">
        <FileText size={16} />
        <span className="ellipsis grow" title={f.name}>
          {f.name}
          <span className="muted">
            {f.size ? ` · ${fileSize(f.size)}` : ""}
            {files.length > 1 ? tr(" · {i} of {total}", { i: index + 1, total: files.length }) : ""}
          </span>
        </span>
        {files.length > 1 && (
          <>
            <button className="icon-btn" onClick={() => go(-1)} title={tr("Previous (←)")} aria-label={tr("Previous (←)")}>
              <ChevronLeft size={18} />
            </button>
            <button className="icon-btn" onClick={() => go(1)} title={tr("Next (→)")} aria-label={tr("Next (→)")}>
              <ChevronRight size={18} />
            </button>
          </>
        )}
        <button className="btn sm" onClick={() => void openStored(f.url)} title={tr("Open it in another app on this device")}>
          <ExternalLink size={13} /> {isPhoneOrTablet ? tr("Open in…") : tr("Open in app")}
        </button>
        <button className="btn sm" onClick={() => void saveStoredFile(f.url, f.name)} title={tr("Save a copy on this device")}>
          <Download size={13} /> {tr("Download")}
        </button>
        <button className="icon-btn" onClick={close} title={tr("Close (Esc)")} aria-label={tr("Close (Esc)")}>
          <X size={18} />
        </button>
      </header>
      <div className="fv-body" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <FileBody key={f.url} file={f} kind={kind} />
      </div>
    </div>,
    document.body,
  );
}

function NoPreview({ file, why }: { file: ViewFile; why?: string }) {
  return (
    <div className="fv-none">
      <FileQuestion size={40} />
      <p>{why ?? tr("Zomello can't show this kind of file.")}</p>
      <button className="btn primary" onClick={() => void openStored(file.url)}>
        <ExternalLink size={14} /> {tr("Open it in another app")}
      </button>
    </div>
  );
}

function FileBody({ file, kind }: { file: ViewFile; kind: FileKind }) {
  const src = storedSrc(file.url);
  const [failed, setFailed] = useState(false);
  if (failed) return <NoPreview file={file} why={tr("This file can't be played or shown here.")} />;
  if (kind === "image") return <img className="fv-image" src={src} alt={file.name} onError={() => setFailed(true)} />;
  if (kind === "video") return <video className="fv-video" src={src} controls playsInline preload="metadata" onError={() => setFailed(true)} />;
  if (kind === "audio")
    return (
      <div className="fv-audio">
        <Music size={48} />
        <audio src={src} controls preload="metadata" onError={() => setFailed(true)} />
      </div>
    );
  return <Loaded file={file} kind={kind} />;
}

/** Files read into the page: PDFs, text, office files, zips. */
function Loaded({ file, kind }: { file: ViewFile; kind: FileKind }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ctl = new AbortController();
    if ((file.size ?? 0) > MAX_READ) return setError(tr("This file is too big to show here."));
    fetch(storedSrc(file.url), { signal: ctl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? tr("This file isn't there any more, or you can't open it.") : tr("Couldn't open that file."));
        if (+(r.headers.get("content-length") ?? 0) > MAX_READ) throw new Error(tr("This file is too big to show here."));
        setBytes(new Uint8Array(await r.arrayBuffer()));
      })
      .catch((e) => ctl.signal.aborted || setError(e instanceof Error ? e.message : String(e)));
    return () => ctl.abort();
  }, [file.url]);
  if (error) return <NoPreview file={file} why={error} />;
  if (!bytes) return <p className="fv-wait muted">{tr("Opening…")}</p>;
  return <Reader file={file} kind={kind} bytes={bytes} />;
}

function Reader({ file, kind, bytes }: { file: ViewFile; kind: FileKind; bytes: Uint8Array }) {
  const read = useMemo(() => {
    try {
      return { ok: readBytes(file.name, kind, bytes) };
    } catch {
      return { ok: null };
    }
  }, [bytes, kind, file.name]);
  const r = read.ok;
  if (!r) return <NoPreview file={file} why={tr("Zomello couldn't read this file. It may be damaged, or a kind it doesn't know.")} />;
  switch (r.kind) {
    case "pdf":
      return <PdfView bytes={bytes} />;
    case "markdown":
      return <TextView text={r.text} cut={r.cut} markdown />;
    case "csv":
      return <SheetsView sheets={[{ name: "", rows: r.rows, more: r.more }]} />;
    case "text":
      return <TextView text={r.text} cut={r.cut} />;
    case "doc":
      return <DocView blocks={r.blocks} files={r.files} />;
    case "sheets":
      return <SheetsView sheets={r.sheets} />;
    case "slides":
      return <SlidesView slides={r.slides} files={r.files} />;
    case "zip":
      return <ZipView entries={r.entries} />;
    default:
      return <NoPreview file={file} />;
  }
}

type ReadResult =
  | { kind: "pdf" }
  | { kind: "text" | "markdown"; text: string; cut: boolean }
  | { kind: "csv"; rows: string[][]; more: boolean }
  | { kind: "doc"; blocks: Block[]; files: Unzipped }
  | { kind: "sheets"; sheets: Sheet[] }
  | { kind: "slides"; slides: Slide[]; files: Unzipped }
  | { kind: "zip"; entries: { name: string; size: number }[] }
  | { kind: "none" };

const pictures = (n: string) => /^(word\/media|ppt\/media|Pictures)\//.test(n) || /\.xml$/.test(n) || n.endsWith(".rels");

function readBytes(name: string, kind: FileKind, bytes: Uint8Array): ReadResult {
  const text = () => {
    const cut = bytes.length > MAX_TEXT;
    return { text: decodeText(cut ? bytes.subarray(0, MAX_TEXT) : bytes), cut };
  };
  switch (kind) {
    case "pdf":
      return { kind: "pdf" };
    case "markdown":
      return { kind: "markdown", ...text() };
    case "csv": {
      const t = text().text;
      return { kind: "csv", ...parseCsv(t, guessDelimiter(t, name)) };
    }
    case "json": {
      const t = text();
      if (!t.cut)
        try {
          return { kind: "text", text: JSON.stringify(JSON.parse(t.text), null, 2), cut: false };
        } catch {
          /* shown as it is */
        }
      return { kind: "text", ...t };
    }
    case "text":
      return { kind: "text", ...text() };
    case "docx":
    case "odt": {
      const files = unzipParts(bytes, pictures);
      return { kind: "doc", blocks: kind === "docx" ? readDocx(files) : readOdt(files), files };
    }
    case "xlsx":
      return { kind: "sheets", sheets: readXlsx(unzipParts(bytes, (n) => n.endsWith(".xml") || n.endsWith(".rels"))) };
    case "ods":
      return { kind: "sheets", sheets: readOds(unzipParts(bytes, (n) => n === "content.xml")) };
    case "pptx":
    case "odp": {
      const files = unzipParts(bytes, pictures);
      return { kind: "slides", slides: kind === "pptx" ? readPptx(files) : readOdp(files), files };
    }
    case "zip":
      return { kind: "zip", entries: zipEntries(bytes) };
    default:
      // Something with an unknown name that's plainly text (a .conf, a .nfo...).
      return bytes.length && looksLikeText(bytes) ? { kind: "text", ...text() } : { kind: "none" };
  }
}

function TextView({ text, cut, markdown }: { text: string; cut: boolean; markdown?: boolean }) {
  const [asText, setAsText] = useState(false);
  return (
    <div className="fv-page fv-text">
      {markdown && (
        <div className="fv-tools">
          <button className="btn sm ghost" onClick={() => setAsText(!asText)}>
            {asText ? tr("Show formatted") : tr("Show as plain text")}
          </button>
        </div>
      )}
      {markdown && !asText ? <Markdown text={text} /> : <pre>{text}</pre>}
      {cut && <p className="muted small">{tr("Showing the first 1 MB. Open it in another app to see all of it.")}</p>}
    </div>
  );
}

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" };

/** Pictures inside an office file, as addresses the page can show (freed when it closes). */
function usePictures(files: Unzipped, paths: string[]) {
  const urls = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of new Set(paths)) {
      const type = IMAGE_TYPES[extOf(p)];
      if (type && files[p]) out[p] = URL.createObjectURL(new Blob([files[p] as BlobPart], { type }));
    }
    return out;
  }, [files, paths]);
  useEffect(() => () => Object.values(urls).forEach(URL.revokeObjectURL), [urls]);
  return urls;
}

const blockPictures = (blocks: Block[]): string[] =>
  blocks.flatMap((b) => (b.t === "p" ? b.runs.flatMap((r) => (r.img ? [r.img] : [])) : b.rows.flatMap((row) => row.flatMap(blockPictures))));

function DocView({ blocks, files }: { blocks: Block[]; files: Unzipped }) {
  const paths = useMemo(() => blockPictures(blocks), [blocks]);
  const urls = usePictures(files, paths);
  if (!blocks.length) return <p className="fv-wait muted">{tr("This document is empty.")}</p>;
  return (
    <div className="fv-page fv-doc">
      <Blocks blocks={blocks} urls={urls} />
    </div>
  );
}

function Blocks({ blocks, urls }: { blocks: Block[]; urls: Record<string, string> }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.t === "table")
          return (
            <table key={i}>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c}>
                        <Blocks blocks={cell} urls={urls} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        const content = b.runs.map((r, k) => <RunView key={k} r={r} urls={urls} />);
        const Tag = b.style === "title" ? "h1" : b.style === "quote" ? "blockquote" : (b.style ?? "p");
        return (
          <Tag key={i} className={b.list ? "fv-li" : b.style === "title" ? "fv-title" : undefined} style={b.list ? { marginLeft: `${1.2 + (b.level ?? 0) * 1.4}em` } : undefined}>
            {b.runs.some((r) => r.text || r.img) ? content : " "}
          </Tag>
        );
      })}
    </>
  );
}

function RunView({ r, urls }: { r: Run; urls: Record<string, string> }) {
  if (r.img) return urls[r.img] ? <img src={urls[r.img]} alt="" /> : null;
  let out: React.ReactNode = r.text;
  if (r.b) out = <b>{out}</b>;
  if (r.i) out = <i>{out}</i>;
  if (r.u) out = <u>{out}</u>;
  if (r.s) out = <s>{out}</s>;
  if (r.href) {
    const href = r.href;
    out = (
      <a href={href} title={href} onClick={(e) => (e.preventDefault(), void openExternal(href))}>
        {out}
      </a>
    );
  }
  return <>{out}</>;
}

function SheetsView({ sheets }: { sheets: Sheet[] }) {
  const [i, setI] = useState(0);
  const s = sheets[Math.min(i, sheets.length - 1)];
  if (!s) return null;
  const width = Math.max(0, ...s.rows.map((r) => r.length));
  return (
    <div className="fv-sheet">
      {sheets.length > 1 && (
        <div className="fv-tabs" role="tablist">
          {sheets.map((x, k) => (
            <button key={k} role="tab" aria-selected={k === i} className={k === i ? "on" : ""} onClick={() => setI(k)}>
              {x.name || tr("Sheet {n}", { n: k + 1 })}
            </button>
          ))}
        </div>
      )}
      {s.rows.length ? (
        <div className="fv-grid">
          <table>
            <thead>
              <tr>
                <th />
                {Array.from({ length: width }, (_, c) => (
                  <th key={c}>{colName(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((row, r) => (
                <tr key={r}>
                  <th>{r + 1}</th>
                  {Array.from({ length: width }, (_, c) => (
                    <td key={c} className={/^-?[\d.,]+%?$/.test(row[c] ?? "") ? "num" : undefined}>
                      {row[c]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fv-wait muted">{tr("This sheet is empty.")}</p>
      )}
      {s.more && <p className="muted small fv-more">{tr("Showing the first rows and columns. Open it in another app to see all of it.")}</p>}
    </div>
  );
}

function SlidesView({ slides, files }: { slides: Slide[]; files: Unzipped }) {
  const paths = useMemo(() => slides.flatMap((s) => s.images), [slides]);
  const urls = usePictures(files, paths);
  if (!slides.length) return <p className="fv-wait muted">{tr("This presentation has no slides.")}</p>;
  return (
    <div className="fv-slides">
      {slides.map((s, i) => (
        <section key={i} className="fv-slide">
          <span className="fv-slide-n muted small">{i + 1}</span>
          {s.title && <h2>{s.title}</h2>}
          {s.lines.map((l, k) => (
            <p key={k} style={{ marginLeft: `${l.level * 1.4}em` }}>
              {l.text}
            </p>
          ))}
          {s.images.some((p) => urls[p]) && (
            <div className="fv-slide-pics">
              {s.images.map((p, k) => urls[p] && <img key={k} src={urls[p]} alt="" />)}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function ZipView({ entries }: { entries: { name: string; size: number }[] }) {
  const files = entries.filter((e) => !e.name.endsWith("/"));
  return (
    <div className="fv-page">
      <p className="muted small">{tr("{n} files inside. Open it in another app to unpack them.", { n: files.length })}</p>
      <ul className="fv-zip">
        {files.slice(0, 2000).map((e) => (
          <li key={e.name}>
            <span className="ellipsis grow">{e.name}</span>
            <span className="muted small">{fileSize(e.size)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- PDF ----

type PdfDoc = import("pdfjs-dist/legacy/build/pdf.mjs").PDFDocumentProxy;

function PdfView({ bytes }: { bytes: Uint8Array }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let task: { destroy: () => Promise<void>; promise: Promise<PdfDoc> } | null = null;
    let gone = false;
    (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const worker = (await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")).default;
      pdfjs.GlobalWorkerOptions.workerSrc = worker;
      // A copy: the reader takes the bytes it's given. No scripts in the PDF ever run.
      task = pdfjs.getDocument({ data: bytes.slice(), useWasm: false, stopAtErrors: false });
      const d = await task.promise;
      if (!gone) setDoc(d);
    })().catch((e) => gone || setError(e?.name === "PasswordException" ? tr("This PDF has a password. Open it in another app.") : tr("Zomello couldn't read this PDF.")));
    return () => {
      gone = true;
      void task?.destroy();
    };
  }, [bytes]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);
  if (error)
    return (
      <div className="fv-none">
        <FileQuestion size={40} />
        <p>{error}</p>
      </div>
    );
  if (!doc) return <p className="fv-wait muted">{tr("Opening…")}</p>;
  const pageWidth = Math.max(200, Math.min(width - 32, 1000)) * zoom;
  return (
    <div className="fv-pdf" ref={box}>
      <div className="fv-zoom">
        <button className="icon-btn" aria-label={tr("Smaller")} title={tr("Smaller")} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
          <Minus size={15} />
        </button>
        <button className="btn sm ghost" onClick={() => setZoom(1)} title={tr("Fit to width")}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="icon-btn" aria-label={tr("Bigger")} title={tr("Bigger")} onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}>
          <Plus size={15} />
        </button>
        <span className="muted small">{tr("{n} pages", { n: doc.numPages })}</span>
      </div>
      {width > 0 && Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={pageWidth} />)}
    </div>
  );
}

/** One page, drawn when it comes near the screen. */
function PdfPage({ doc, n, width }: { doc: PdfDoc; n: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1.414);
  const [near, setNear] = useState(n <= 2);
  useEffect(() => {
    let gone = false;
    void doc.getPage(n).then((p) => {
      const v = p.getViewport({ scale: 1 });
      if (!gone) setRatio(v.height / v.width);
    });
    return () => void (gone = true);
  }, [doc, n]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let gone = false;
    void doc.getPage(n).then((p) => {
      const el = canvas.current;
      if (gone || !el) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const v = p.getViewport({ scale: (width / p.getViewport({ scale: 1 }).width) * dpr });
      el.width = Math.floor(v.width);
      el.height = Math.floor(v.height);
      task = p.render({ canvas: el, viewport: v });
      task.promise.catch(() => {});
    });
    return () => {
      gone = true;
      task?.cancel();
    };
  }, [doc, n, near, width]);
  return <canvas ref={canvas} className="fv-pdf-page" style={{ width, height: width * ratio }} aria-label={tr("Page {n}", { n })} />;
}
