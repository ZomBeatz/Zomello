/**
 * Big photos are made smaller when they're attached, to save room (on a Zomello Server unless an admin
 * turned it off; in the app unless you did, in Settings > Data). Only photos (JPEG and WebP) bigger than
 * PHOTO_MAX on their longer side are touched, and only when that really makes them smaller. Other files
 * never change.
 */

/** Still sharp on any screen, a fraction of a phone camera's size. */
export const PHOTO_MAX = 2560;

/** The size a w × h picture gets (its longer side at most `max`), or null if it's small enough already. */
export function fitWithin(w: number, h: number, max = PHOTO_MAX): { w: number; h: number } | null {
  const long = Math.max(w, h);
  if (!(long > max)) return null;
  const k = max / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** A moving WebP: drawing it would keep only its first frame. */
export function isAnimated(head: Uint8Array): boolean {
  const text = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  return text(0, 4) === "RIFF" && text(8, 12) === "WEBP" && text(12, 16) === "VP8X" && ((head[20] ?? 0) & 0x02) !== 0;
}

/** What kind of photo a file is, by its type or else its name. */
export function photoType(file: { name: string; type: string }): "image/jpeg" | "image/webp" | null {
  const t = file.type.toLowerCase();
  if (t === "image/jpeg" || t === "image/jpg" || (!t && /\.jpe?g$/i.test(file.name))) return "image/jpeg";
  if (t === "image/webp" || (!t && /\.webp$/i.test(file.name))) return "image/webp";
  return null;
}

function load(file: File): Promise<{ img: HTMLImageElement; done: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = () => URL.revokeObjectURL(url);
    img.onload = () => resolve({ img, done });
    img.onerror = () => (done(), reject(new Error("unreadable")));
    img.src = url;
  });
}

/** A photo bigger than PHOTO_MAX, made smaller (same kind and name). Anything else comes back as it was. */
export async function shrinkPhoto(file: File): Promise<File> {
  const type = photoType(file);
  if (!type) return file;
  try {
    if (type === "image/webp" && isAnimated(new Uint8Array(await file.slice(0, 32).arrayBuffer()))) return file;
    // Pictures follow their camera's "this way up" when they're drawn, so a turned phone photo stays upright.
    const { img, done } = await load(file);
    try {
      const size = fitWithin(img.naturalWidth, img.naturalHeight);
      if (!size) return file;
      const c = document.createElement("canvas");
      c.width = size.w;
      c.height = size.h;
      const g = c.getContext("2d");
      if (!g) return file;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, size.w, size.h);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.85));
      // A browser that can't write this kind hands back a PNG: then the photo stays as it was.
      if (!blob || blob.type !== type || blob.size >= file.size) return file;
      return new File([blob], file.name, { type, lastModified: file.lastModified });
    } finally {
      done();
    }
  } catch {
    // Too big to open on this device, say: keep it as it is.
    return file;
  }
}

/** In the app (not on a server): whether to keep photos as they are (Settings > Data). */
let keepHere = false;
export const keepPhotosHere = (keep: boolean) => void (keepHere = keep);
export const shrinkingHere = () => !keepHere;
