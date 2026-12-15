/**
 * Zomello runs on iPhone and iPad from iOS 15.0, but a few newer helpers only arrived later (`.at()` and `structuredClone` in 15.4).
 * Filled in here, first thing, so older iPhones don't stop on them.
 */
function at<T>(this: ArrayLike<T>, i: number): T | undefined {
  const n = Math.trunc(i) || 0;
  const k = n < 0 ? this.length + n : n;
  return k >= 0 && k < this.length ? this[k] : undefined;
}
for (const proto of [Array.prototype, String.prototype] as unknown as { at?: unknown }[]) {
  if (typeof proto.at !== "function") Object.defineProperty(proto, "at", { value: at, writable: true, configurable: true });
}

// Copying a card (plain data) uses structuredClone, also from iOS 15.4.
const g = globalThis as unknown as { structuredClone?: unknown };
if (typeof g.structuredClone !== "function") g.structuredClone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export {};
