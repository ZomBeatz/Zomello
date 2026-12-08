import fs from "node:fs";
import { expect, it } from "vitest";
import { packs, template } from "./texts.mjs";

it("src/locales/en.json is up to date (npm run texts)", () => {
  expect(fs.readFileSync("src/locales/en.json", "utf8") === template()).toBe(true);
});

it("every language keeps the {placeholders}, and its file name is its code", () => {
  const holes = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
  for (const { file, text } of packs()) {
    const p = JSON.parse(text);
    expect(`${p.code}.json`).toBe(file);
    expect(Object.entries(p.texts).filter(([en, s]) => s && holes(en) !== holes(s))).toEqual([]);
  }
});
