/**
 * What kind of file something is, for showing it inside Zomello, and readers that turn office files
 * (Word, Excel, PowerPoint, OpenDocument) into plain paragraphs and tables.
 *
 * Everything here reads bytes someone else may have made: it only ever produces text, numbers and the
 * names of pictures inside the file. Nothing is run, and nothing becomes HTML.
 */
import { strFromU8, unzipSync, type Unzipped } from "fflate";

export type FileKind = "image" | "pdf" | "video" | "audio" | "markdown" | "csv" | "json" | "text" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "zip" | "other";

const TEXT_EXT =
  "txt text log md markdown json jsonc xml yaml yml toml ini cfg conf env properties csv tsv html htm css scss less js mjs cjs ts tsx jsx py rb rs go java kt kts c h cc cpp hpp cs php sh bash zsh fish ps1 bat cmd sql srt vtt tex bib lua r swift dart vue svelte gradle ics vcf diff patch gitignore dockerfile makefile";
const KINDS: Record<string, FileKind> = {
  ...Object.fromEntries(TEXT_EXT.split(" ").map((e) => [e, "text" as FileKind])),
  md: "markdown",
  markdown: "markdown",
  csv: "csv",
  tsv: "csv",
  json: "json",
  ...Object.fromEntries("png jpg jpeg gif webp avif bmp ico svg jfif".split(" ").map((e) => [e, "image" as FileKind])),
  ...Object.fromEntries("mp4 webm mov m4v ogv".split(" ").map((e) => [e, "video" as FileKind])),
  ...Object.fromEntries("mp3 wav ogg oga opus m4a aac flac weba".split(" ").map((e) => [e, "audio" as FileKind])),
  pdf: "pdf",
  docx: "docx",
  docm: "docx",
  xlsx: "xlsx",
  xlsm: "xlsx",
  pptx: "pptx",
  pptm: "pptx",
  odt: "odt",
  ods: "ods",
  odp: "odp",
  zip: "zip",
};

export const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";

export function kindOf(name: string, mime = ""): FileKind {
  const k = KINDS[extOf(name)];
  if (k) return k;
  if (/^(dockerfile|makefile|readme|license|changelog)$/i.test(name.split(/[\\/]/).pop() ?? "")) return "text";
  if (mime === "application/pdf") return "pdf";
  for (const t of ["image", "video", "audio"] as const) if (mime.startsWith(`${t}/`)) return t;
  if (mime.startsWith("text/")) return "text";
  return "other";
}

/** Bytes that read as text (no zero bytes, and valid UTF-8 or mostly printable). */
export function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return true;
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.subarray(0, lastWholeChar(head)));
    return true;
  } catch {
    let odd = 0;
    for (const b of head) if (b < 9 || (b > 13 && b < 32)) odd++;
    return odd < head.length / 50;
  }
}

/** Where the last complete UTF-8 character in a slice ends (a slice can cut one in half). */
function lastWholeChar(b: Uint8Array): number {
  for (let i = b.length - 1, n = 0; i >= 0 && n < 4; i--, n++) {
    if ((b[i] & 0xc0) !== 0x80) return (b[i] & 0x80) === 0 || n + 1 >= ((b[i] & 0xf0) === 0xf0 ? 4 : (b[i] & 0xe0) === 0xe0 ? 3 : 2) ? b.length : i;
  }
  return b.length;
}

/** Text in whatever encoding it's in: UTF-8, UTF-16 (with its mark), or the old Windows one. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-1252").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

// ---- CSV ----

/** Comma, semicolon or tab: whichever the first line has most of (outside quotes). */
export function guessDelimiter(text: string, name = ""): string {
  if (extOf(name) === "tsv") return "\t";
  const line = text.slice(0, Math.max(0, text.indexOf("\n")) || 2000).replace(/"[^"]*"/g, "");
  const count = (c: string) => line.split(c).length - 1;
  return ["\t", ";", ","].reduce((best, c) => (count(c) > count(best) ? c : best), ",");
}

export function parseCsv(text: string, delimiter = ",", maxRows = 2000): { rows: string[][]; more: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= maxRows) return { rows, more: i < text.length - 1 };
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return { rows, more: false };
}

// ---- A small XML reader (office files are zip folders of XML) ----

export interface XEl {
  name: string;
  /** The name without its prefix: "p" for "w:p". */
  local: string;
  attrs: Record<string, string>;
  kids: (XEl | string)[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const charOf = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
export const unescapeXml = (s: string) =>
  s.includes("&") ? s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === "#" ? charOf(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m))) : s;

function tagEnd(s: string, from: number): number {
  let q = "";
  for (let k = from + 1; k < s.length; k++) {
    const c = s[k];
    if (q) {
      if (c === q) q = "";
    } else if (c === '"' || c === "'") q = c;
    else if (c === ">") return k;
  }
  return -1;
}

/** Elements, attributes and text. Only the five built-in entities and character numbers are understood. */
export function parseXml(src: string): XEl {
  const root: XEl = { name: "#root", local: "#root", attrs: {}, kids: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const text = (t: string) => t && top().kids.push(unescapeXml(t));
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      text(src.slice(i));
      break;
    }
    text(src.slice(i, lt));
    if (src.startsWith("<!--", lt)) {
      const e = src.indexOf("-->", lt + 4);
      i = e < 0 ? src.length : e + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const e = src.indexOf("]]>", lt + 9);
      top().kids.push(src.slice(lt + 9, e < 0 ? src.length : e));
      i = e < 0 ? src.length : e + 3;
    } else if (src[lt + 1] === "?" || src[lt + 1] === "!") {
      const e = src.indexOf(">", lt);
      i = e < 0 ? src.length : e + 1;
    } else {
      const gt = tagEnd(src, lt);
      if (gt < 0) break;
      const tag = src.slice(lt + 1, gt);
      i = gt + 1;
      if (tag[0] === "/") {
        const name = tag.slice(1).trim();
        for (let k = stack.length - 1; k > 0; k--)
          if (stack[k].name === name) {
            stack.length = k;
            break;
          }
        continue;
      }
      const closed = tag.endsWith("/");
      const body = closed ? tag.slice(0, -1) : tag;
      const name = /^[^\s/>]+/.exec(body)?.[0];
      if (!name) continue;
      const el: XEl = { name, local: name.slice(name.indexOf(":") + 1), attrs: {}, kids: [] };
      const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      const rest = body.slice(name.length);
      for (let a = re.exec(rest); a; a = re.exec(rest)) el.attrs[a[1]] = unescapeXml(a[2] ?? a[3] ?? "");
      top().kids.push(el);
      if (!closed) stack.push(el);
    }
  }
  return root;
}

const elements = (e: XEl | undefined): XEl[] => (e ? (e.kids.filter((k) => typeof k !== "string") as XEl[]) : []);
export const child = (e: XEl | undefined, local: string) => elements(e).find((k) => k.local === local);
export const children = (e: XEl | undefined, local: string) => elements(e).filter((k) => k.local === local);
export function descendants(e: XEl | undefined, local: string, out: XEl[] = []): XEl[] {
  for (const k of elements(e)) {
    if (k.local === local) out.push(k);
    descendants(k, local, out);
  }
  return out;
}
export const textOf = (e: XEl): string => e.kids.map((k) => (typeof k === "string" ? k : textOf(k))).join("");
/** An attribute by its name without prefix ("val" finds "w:val"). */
export function attr(e: XEl | undefined, local: string): string | undefined {
  if (!e) return undefined;
  if (local in e.attrs) return e.attrs[local];
  for (const k in e.attrs) if (k.endsWith(`:${local}`)) return e.attrs[k];
  return undefined;
}

// ---- Zip folders ----

/** No single part over 40 MB is unpacked (a small file can claim to unpack into gigabytes). */
const MAX_PART = 40 * 1024 * 1024;

export function unzipParts(bytes: Uint8Array, want: (name: string) => boolean = () => true): Unzipped {
  return unzipSync(bytes, { filter: (f) => want(f.name) && f.originalSize <= MAX_PART });
}

export function zipEntries(bytes: Uint8Array): { name: string; size: number }[] {
  const out: { name: string; size: number }[] = [];
  unzipSync(bytes, { filter: (f) => (out.push({ name: f.name, size: f.originalSize }), false) });
  return out;
}

const xmlOf = (b: Uint8Array | undefined) => (b ? parseXml(strFromU8(b)) : undefined);

/** Where a part's links point: id -> the path inside the zip (or the outside address). */
function relsOf(files: Unzipped, part: string): Record<string, { path: string; external: boolean; target: string }> {
  const dir = part.slice(0, part.lastIndexOf("/") + 1);
  const x = xmlOf(files[`${dir}_rels/${part.slice(dir.length)}.rels`]);
  const out: Record<string, { path: string; external: boolean; target: string }> = {};
  for (const r of descendants(x, "Relationship")) {
    const id = attr(r, "Id");
    const target = attr(r, "Target") ?? "";
    if (id) out[id] = { target, external: attr(r, "TargetMode") === "External", path: resolvePath(dir, target) };
  }
  return out;
}

export function resolvePath(dir: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : dir + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
}

/** Only web and mail links are kept from a document; anything else stays plain text. */
const safeHref = (h: string | undefined) => (h && /^(https?:|mailto:)/i.test(h.trim()) ? h.trim() : undefined);

// ---- Documents (Word, OpenDocument text) ----

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  href?: string;
  /** A picture: its path inside the file. */
  img?: string;
}
export type Block = { t: "p"; style?: "title" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "quote"; list?: boolean; level?: number; runs: Run[] } | { t: "table"; rows: Block[][][] };

const headingOf = (n: number) => `h${Math.min(Math.max(n, 1), 6)}` as "h1";

export function readDocx(files: Unzipped): Block[] {
  const doc = xmlOf(files["word/document.xml"]);
  const body = descendants(doc, "body")[0];
  if (!body) throw new Error("not a Word document");
  const rels = relsOf(files, "word/document.xml");
  const names: Record<string, string> = {};
  for (const s of descendants(xmlOf(files["word/styles.xml"]), "style")) {
    const id = attr(s, "styleId");
    if (id) names[id] = (attr(child(s, "name"), "val") ?? id).toLowerCase();
  }
  const blocks = (parent: XEl): Block[] =>
    elements(parent).flatMap((k): Block[] => {
      if (k.local === "p") return [para(k)];
      if (k.local === "tbl") return [{ t: "table", rows: children(k, "tr").map((tr) => children(tr, "tc").map(blocks)) }];
      if (k.local === "sdt") return blocks(child(k, "sdtContent") ?? k);
      return [];
    });
  const para = (p: XEl): Block => {
    const pPr = child(p, "pPr");
    const id = attr(child(pPr, "pStyle"), "val") ?? "";
    const name = names[id] ?? id.toLowerCase();
    const h = /^heading\s*(\d)/.exec(name)?.[1] ?? attr(child(pPr, "outlineLvl"), "val");
    const numPr = child(pPr, "numPr");
    const runs: Run[] = [];
    walk(p, runs);
    return {
      t: "p",
      // Outline level 9 is Word's "body text".
      style: name === "title" ? "title" : h !== undefined && /^[0-8]$/.test(h) ? headingOf(name.startsWith("heading") ? +h : +h + 1) : /quote/.test(name) ? "quote" : undefined,
      list: !!numPr || /^list/.test(name) || undefined,
      level: numPr ? +(attr(child(numPr, "ilvl"), "val") ?? 0) : undefined,
      runs,
    };
  };
  const walk = (e: XEl, runs: Run[], href?: string) => {
    for (const k of elements(e)) {
      if (k.local === "r") run(k, runs, href);
      else if (k.local === "hyperlink") {
        const r = rels[attr(k, "id") ?? ""];
        walk(k, runs, r?.external ? safeHref(r.target) : undefined);
      } else if (["ins", "smartTag", "fldSimple", "sdt", "sdtContent", "customXml"].includes(k.local)) walk(k, runs, href);
      // Deleted text (tracked changes) isn't shown.
    }
  };
  const run = (r: XEl, runs: Run[], href?: string) => {
    const rPr = child(r, "rPr");
    const on = (n: string) => {
      const x = child(rPr, n);
      return !!x && !["0", "false", "none"].includes(attr(x, "val") ?? "");
    };
    const look = { b: on("b") || undefined, i: on("i") || undefined, u: on("u") || undefined, s: on("strike") || on("dstrike") || undefined, href };
    for (const k of elements(r)) {
      if (k.local === "t") runs.push({ ...look, text: textOf(k) });
      else if (k.local === "tab") runs.push({ ...look, text: "\t" });
      else if (k.local === "br" || k.local === "cr") runs.push({ text: "\n" });
      else if (k.local === "drawing" || k.local === "pict" || k.local === "object")
        for (const b of [...descendants(k, "blip"), ...descendants(k, "imagedata")]) {
          const path = rels[attr(b, "embed") ?? attr(b, "id") ?? ""]?.path;
          if (path && files[path]) runs.push({ text: "", img: path });
        }
    }
  };
  return blocks(body);
}

/** The words of an OpenDocument paragraph (spaces, tabs, line breaks and links included). */
function odfRuns(e: XEl, runs: Run[], href?: string) {
  for (const k of e.kids) {
    if (typeof k === "string") {
      runs.push({ text: k, href });
      continue;
    }
    if (k.local === "s") runs.push({ text: " ".repeat(Math.min(+(attr(k, "c") ?? 1) || 1, 100)) });
    else if (k.local === "tab") runs.push({ text: "\t" });
    else if (k.local === "line-break") runs.push({ text: "\n" });
    else if (k.local === "a") odfRuns(k, runs, safeHref(attr(k, "href")));
    else if (k.local === "frame") for (const img of descendants(k, "image")) runs.push({ text: "", img: resolvePath("", attr(img, "href") ?? "") });
    else if (!["note", "annotation", "bookmark", "bookmark-start", "bookmark-end", "soft-page-break"].includes(k.local)) odfRuns(k, runs, href);
  }
}

function odfBlocks(parent: XEl, level = -1): Block[] {
  return elements(parent).flatMap((k): Block[] => {
    if (k.local === "p" || k.local === "h") {
      const runs: Run[] = [];
      odfRuns(k, runs);
      const out = +(attr(k, "outline-level") ?? 1);
      return [{ t: "p", style: k.local === "h" ? headingOf(out) : undefined, list: level >= 0 || undefined, level: level >= 0 ? level : undefined, runs }];
    }
    if (k.local === "list") return children(k, "list-item").flatMap((li) => odfBlocks(li, level + 1));
    if (k.local === "table")
      return [{ t: "table", rows: descendants(k, "table-row").map((tr) => elements(tr).filter((c) => c.local === "table-cell" || c.local === "covered-table-cell").map((c) => odfBlocks(c))) }];
    if (k.local === "section" || k.local === "frame" || k.local === "text-box") return odfBlocks(k, level);
    return [];
  });
}

const odfBody = (files: Unzipped, kind: string) => {
  const body = descendants(xmlOf(files["content.xml"]), "body")[0];
  const part = elements(body).find((k) => k.local === kind);
  if (!part) throw new Error("not an OpenDocument file");
  return part;
};

export const readOdt = (files: Unzipped): Block[] => odfBlocks(odfBody(files, "text"));

// ---- Spreadsheets ----

export interface Sheet {
  name: string;
  rows: string[][];
  /** It has more rows (or columns) than are shown. */
  more: boolean;
}

/** Column letters to a number: A = 0, AA = 26. */
export function colIndex(ref: string): number {
  let n = 0;
  for (const c of ref.toUpperCase()) {
    const v = c.charCodeAt(0) - 64;
    if (v < 1 || v > 26) break;
    n = n * 26 + v;
  }
  return n - 1;
}

export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

type NumLook = "date" | "time" | "datetime" | "percent" | "number";

/** What a number format shows: a date, a time, a percentage or a plain number. */
export function numLook(id: number, code?: string): NumLook {
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return "date";
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return "time";
  if (id === 22) return "datetime";
  if (id === 9 || id === 10) return "percent";
  if (!code) return "number";
  const bare = code
    .split(";")[0]
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?!h\]|m\]|s\])[^\]]*\]/gi, "");
  const date = /[yd]/i.test(bare) || (/m/i.test(bare) && !/[hs]/i.test(bare) && !/0/.test(bare));
  const time = /[hs]/i.test(bare);
  if (date && time) return "datetime";
  if (date) return "date";
  if (time) return "time";
  return /%/.test(bare) ? "percent" : "number";
}

const plainNumber = (n: number) => String(Number(n.toPrecision(15)));

/** A spreadsheet's day number as a date or time (it counts days from 1900, or 1904 on old Macs). */
export function sheetDate(n: number, look: NumLook, from1904 = false): string {
  const ms = Math.round(((from1904 ? n + 1462 : n) - 25569) * 86_400_000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return plainNumber(n);
  const date = d.toLocaleDateString(undefined, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  if (look === "time") return time;
  return look === "datetime" || n % 1 ? `${date} ${time}` : date;
}

/** Drop empty rows and columns at the end. */
function trimGrid(rows: string[][]): string[][] {
  while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
  const width = Math.max(0, ...rows.map((r) => r.reduce((w, c, i) => (c ? i + 1 : w), 0)));
  return rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

export function readXlsx(files: Unzipped, maxRows = 1000, maxCols = 60): Sheet[] {
  const wb = xmlOf(files["xl/workbook.xml"]);
  const sheets = descendants(wb, "sheet");
  if (!wb || !sheets.length) throw new Error("not an Excel workbook");
  const rels = relsOf(files, "xl/workbook.xml");
  const from1904 = ["1", "true"].includes(attr(descendants(wb, "workbookPr")[0], "date1904") ?? "");
  const strings = children(descendants(xmlOf(files["xl/sharedStrings.xml"]), "sst")[0], "si").map((si) =>
    descendants(si, "t")
      .filter((t) => !isInside(si, t, "rPh"))
      .map(textOf)
      .join(""),
  );
  const styles = xmlOf(files["xl/styles.xml"]);
  const codes: Record<number, string> = {};
  for (const f of descendants(styles, "numFmt")) codes[+(attr(f, "numFmtId") ?? -1)] = attr(f, "formatCode") ?? "";
  const looks = children(descendants(styles, "cellXfs")[0], "xf").map((xf) => {
    const id = +(attr(xf, "numFmtId") ?? 0);
    return numLook(id, codes[id]);
  });
  return sheets.map((s) => {
    const x = xmlOf(files[rels[attr(s, "id") ?? ""]?.path ?? ""]);
    const rows: string[][] = [];
    let more = false;
    let next = 0;
    for (const row of descendants(descendants(x, "sheetData")[0], "row")) {
      const r = attr(row, "r") ? +attr(row, "r")! - 1 : next;
      next = r + 1;
      if (r >= maxRows) {
        more = true;
        break;
      }
      const cells: string[] = (rows[r] = []);
      let col = 0;
      for (const c of children(row, "c")) {
        const ref = attr(c, "r");
        const i = ref ? colIndex(ref.replace(/\d+$/, "")) : col;
        col = i + 1;
        if (i >= maxCols) {
          more = true;
          continue;
        }
        const v = child(c, "v") ? textOf(child(c, "v")!) : "";
        const t = attr(c, "t");
        cells[i] =
          t === "s" ? (strings[+v] ?? "")
          : t === "inlineStr" ? descendants(c, "t").map(textOf).join("")
          : t === "b" ? (v === "1" ? "TRUE" : "FALSE")
          : t === "str" || t === "e" || t === "d" ? v
          : v === "" ? ""
          : formatNumber(+v, looks[+(attr(c, "s") ?? 0)] ?? "number", from1904);
      }
    }
    return { name: attr(s, "name") ?? "", rows: trimGrid(Array.from(rows, (r) => Array.from(r ?? [], (c) => c ?? ""))), more };
  });
}

function formatNumber(n: number, look: NumLook, from1904: boolean): string {
  if (Number.isNaN(n)) return "";
  if (look === "percent") return `${plainNumber(n * 100)}%`;
  if (look !== "number") return sheetDate(n, look, from1904);
  return plainNumber(n);
}

function isInside(root: XEl, target: XEl, local: string): boolean {
  const path: XEl[] = [];
  const find = (e: XEl): boolean => {
    for (const k of elements(e)) {
      path.push(k);
      if (k === target || find(k)) return true;
      path.pop();
    }
    return false;
  };
  return find(root) && path.some((p) => p.local === local);
}

export function readOds(files: Unzipped, maxRows = 1000, maxCols = 60): Sheet[] {
  return children(odfBody(files, "spreadsheet"), "table").map((table) => {
    const rows: string[][] = [];
    let more = false;
    for (const row of descendants(table, "table-row")) {
      const times = Math.min(+(attr(row, "number-rows-repeated") ?? 1) || 1, maxRows);
      const cells: string[] = [];
      for (const c of elements(row).filter((k) => k.local === "table-cell" || k.local === "covered-table-cell")) {
        const runs: Run[] = [];
        for (const p of children(c, "p")) odfRuns(p, runs), runs.push({ text: "\n" });
        const text = runs.map((r) => r.text).join("").trim();
        const n = Math.min(+(attr(c, "number-columns-repeated") ?? 1) || 1, maxCols);
        for (let k = 0; k < n && cells.length < maxCols; k++) cells.push(text);
        if (cells.length >= maxCols && text) more = true;
      }
      for (let k = 0; k < times; k++) {
        if (rows.length >= maxRows) {
          more = more || cells.some(Boolean);
          break;
        }
        rows.push(cells);
      }
    }
    return { name: attr(table, "name") ?? "", rows: trimGrid(rows), more };
  });
}

// ---- Presentations ----

export interface Slide {
  title: string;
  lines: { text: string; level: number }[];
  images: string[];
}

export function readPptx(files: Unzipped): Slide[] {
  const pres = xmlOf(files["ppt/presentation.xml"]);
  if (!pres) throw new Error("not a PowerPoint file");
  const rels = relsOf(files, "ppt/presentation.xml");
  let paths = descendants(pres, "sldId")
    .map((s) => rels[attr(s, "id") ?? ""]?.path)
    .filter((p): p is string => !!p && !!files[p]);
  if (!paths.length) paths = Object.keys(files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => +/\d+/.exec(a.slice(10))![0] - +/\d+/.exec(b.slice(10))![0]);
  return paths.map((path) => {
    const x = xmlOf(files[path]);
    const srels = relsOf(files, path);
    const slide: Slide = { title: "", lines: [], images: [] };
    const paraText = (p: XEl) => descendants(p, "t").map(textOf).join("");
    const shapes = (e: XEl | undefined) => {
      for (const k of elements(e)) {
        if (k.local === "sp") {
          const title = descendants(k, "ph").some((ph) => /title/i.test(attr(ph, "type") ?? ""));
          const paras = descendants(k, "p").map((p) => ({ text: paraText(p), level: +(attr(child(p, "pPr"), "lvl") ?? 0) })).filter((p) => p.text.trim());
          if (title && !slide.title) slide.title = paras.map((p) => p.text).join(" ");
          else slide.lines.push(...paras);
        } else if (k.local === "graphicFrame") for (const tr of descendants(k, "tr")) slide.lines.push({ text: children(tr, "tc").map(paraText).join(" · "), level: 0 });
        else if (k.local === "pic") {
          const p = srels[attr(descendants(k, "blip")[0], "embed") ?? ""]?.path;
          if (p && files[p]) slide.images.push(p);
        } else if (k.local === "grpSp" || k.local === "spTree") shapes(k);
      }
    };
    shapes(descendants(x, "spTree")[0]);
    return slide;
  });
}

export function readOdp(files: Unzipped): Slide[] {
  return children(odfBody(files, "presentation"), "page").map((page) => {
    const slide: Slide = { title: "", lines: [], images: [] };
    for (const frame of descendants(page, "frame")) {
      const isTitle = /title/i.test(attr(frame, "class") ?? "");
      const paras = descendants(frame, "p").map((p) => {
        const runs: Run[] = [];
        odfRuns(p, runs);
        return { text: runs.map((r) => r.text).join(""), level: 0 };
      });
      for (const img of children(frame, "image")) slide.images.push(resolvePath("", attr(img, "href") ?? ""));
      if (isTitle && !slide.title) slide.title = paras.map((p) => p.text).join(" ");
      else slide.lines.push(...paras.filter((p) => p.text.trim()));
    }
    return slide;
  });
}
