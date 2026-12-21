import { tr } from "./i18n";

/** A plain name for a colour ("Red", "Dark blue"), so screen readers can say which swatch is which. */
export function colorName(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return tr("Color");
  // The logo's orange sits next to a plain orange in Settings: its own name tells them apart.
  if (m[1].toLowerCase() === "ec6a3f") return tr("ZomBeatz orange");
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
  let hue = 0;
  if (max !== min) {
    if (max === r) hue = ((g - b) / (max - min) + 6) % 6;
    else if (max === g) hue = (b - r) / (max - min) + 2;
    else hue = (r - g) / (max - min) + 4;
    hue *= 60;
  }
  const base =
    sat < 0.25 ? tr("Gray")
    : hue < 10 || hue >= 345 ? tr("Red")
    : hue < 40 ? tr("Orange")
    : hue < 65 ? tr("Yellow")
    : hue < 155 ? tr("Green")
    : hue < 185 ? tr("Teal")
    : hue < 225 ? tr("Blue")
    : hue < 255 ? tr("Indigo")
    : hue < 290 ? tr("Purple")
    : tr("Pink");
  return light < 0.3 ? tr("Dark {color}", { color: base.toLowerCase() }) : base;
}
