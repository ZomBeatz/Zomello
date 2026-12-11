import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { encode } from "uqr";

/** A QR code as camera-like RGBA pixels: dark modules, a white border, each module `scale` pixels wide. */
function pixels(text: string, scale = 4, border = 4) {
  const { data, size } = encode(text);
  const w = (size + border * 2) * scale;
  const rgba = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!data[y][x]) continue;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + border) * scale + dy) * w + (x + border) * scale + dx) * 4;
          rgba[i] = rgba[i + 1] = rgba[i + 2] = 40; // a screen's black is never quite black
        }
    }
  return { rgba, w };
}

describe("the in-page QR scanner's reader (Android)", () => {
  it("reads a computer's pairing link", () => {
    const link = "https://192.168.1.50:7311/#pair=123456&name=My%20computer";
    const { rgba, w } = pixels(link);
    expect(jsQR(rgba, w, w, { inversionAttempts: "attemptBoth" })?.data).toBe(link);
  });

  it("reads a code shown light on dark (a dark-mode screen)", () => {
    const link = "https://zomello.example.com/";
    const { rgba, w } = pixels(link);
    for (let i = 0; i < rgba.length; i += 4) rgba[i] = rgba[i + 1] = rgba[i + 2] = 255 - rgba[i];
    expect(jsQR(rgba, w, w, { inversionAttempts: "attemptBoth" })?.data).toBe(link);
  });

  it("finds nothing in a blank picture", () => {
    const blank = new Uint8ClampedArray(200 * 200 * 4).fill(200);
    expect(jsQR(blank, 200, 200)).toBeNull();
  });
});
