import { describe, expect, it } from "vitest";
import { fitWithin, isAnimated, photoType, PHOTO_MAX } from "./photos";

describe("big photos", () => {
  it("only shrinks what's bigger than the limit, keeping its shape", () => {
    expect(fitWithin(2560, 1440)).toBeNull();
    expect(fitWithin(1200, 800)).toBeNull();
    expect(fitWithin(4032, 3024)).toEqual({ w: 2560, h: 1920 });
    expect(fitWithin(3024, 4032)).toEqual({ w: 1920, h: 2560 });
    expect(fitWithin(20000, 10)).toEqual({ w: PHOTO_MAX, h: 1 });
    expect(fitWithin(NaN, NaN)).toBeNull();
  });

  it("knows photos by type, or by name when there's no type", () => {
    expect(photoType({ name: "a.png", type: "image/jpeg" })).toBe("image/jpeg");
    expect(photoType({ name: "IMG_1.JPG", type: "" })).toBe("image/jpeg");
    expect(photoType({ name: "x.webp", type: "" })).toBe("image/webp");
    // Screenshots, drawings, moving pictures and everything else stay as they are.
    for (const f of [{ name: "s.png", type: "image/png" }, { name: "a.gif", type: "image/gif" }, { name: "v.mp4", type: "video/mp4" }, { name: "x.jpg", type: "application/pdf" }]) expect(photoType(f)).toBeNull();
  });

  it("leaves moving WebP pictures alone", () => {
    const head = (flags: number) => {
      const b = new Uint8Array(32);
      b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
      b.set([..."WEBPVP8X"].map((c) => c.charCodeAt(0)), 8);
      b[20] = flags;
      return b;
    };
    expect(isAnimated(head(0x02))).toBe(true);
    expect(isAnimated(head(0x10))).toBe(false);
    expect(isAnimated(new Uint8Array(8))).toBe(false);
  });
});
