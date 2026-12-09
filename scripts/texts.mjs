// Every text Zomello shows, for translators: npm run texts
// Writes src/locales/en.json from the tr(), trx() and plural() calls in src/, and says what each language
// still misses. The tests fail when en.json is out of date.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const locales = path.join(root, "src/locales");

/** Texts put together in code, which can't be read from the calls. */
const BUILT = [
  "Every {n} days", "Every {n} weeks", "Every {n} months", "Every {n} years",
  "day", "days", "week", "weeks", "month", "months", "year", "years",
  "Previous day", "Previous week", "Previous month", "Next day", "Next week", "Next month",
  "Narrow", "Normal", "Wide", "Light", "Dark", "Compact", "Comfortable",
  "phone", "tablet", "iPad", "Same as this device",
];

/** Hidden extras stay out of the file people translate, so it doesn't give them away. */
const HIDDEN_FILES = /^(easterEgg|undead|partyCat|hiddenStyles)\.ts$|SpinCat/;
const HIDDEN = /Bass Drop|Party Cat|Undead|Beat pads|^Pad \d|braa|found styles|styles you've found|Hidden again|cat sing|Spinning cat|classic Zomello|Campfire|Walkie-Talkie|Dial-Up|Nice List|[🎧🐱🧟🔥📻💾🎄]/iu;
/** Nothing to translate: names, keys and symbols. */
const SAME = /^(Zomello:?|Google Calendar|Outlook:|Apple Calendar:|Android:|Trello:|Microsoft Planner:|iPhone ?\/ ?iPad:|Windows \/ Mac:|Mac|Esc|(Ctrl|Alt)[ +].)$/;

export function allTexts() {
  const found = new Set();
  const literal = (n) => {
    if (!n) return;
    if (n.type === "Literal" && typeof n.value === "string") found.add(n.value);
    else if (n.type === "TemplateLiteral" && !n.expressions.length) found.add(n.quasis[0].value.cooked);
    else if (n.type === "ConditionalExpression") (literal(n.consequent), literal(n.alternate));
  };
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    if (n.type === "CallExpression" && n.callee.type === "Identifier") {
      const [a, b, c] = n.arguments;
      if (n.callee.name === "tr" || n.callee.name === "trx") literal(a);
      if (n.callee.name === "plural" && b?.type === "Literal") {
        literal(b);
        if (c) literal(c);
        else found.add(`${b.value}s`);
      }
    }
    for (const v of Object.values(n)) if (v && typeof v === "object") walk(v);
  };
  const files = fs
    .readdirSync(path.join(root, "src"), { recursive: true })
    .map(String)
    .filter((f) => /\.tsx?$/.test(f) && !/\.(test|d)\.ts$/.test(f))
    .sort();
  for (const f of files) {
    const { program, errors } = parseSync(f, fs.readFileSync(path.join(root, "src", f), "utf8"));
    if (errors.length) throw new Error(`${f}: ${errors[0].message}`);
    if (!HIDDEN_FILES.test(f)) walk(program);
  }
  for (const t of BUILT) found.add(t);
  return [...found].sort().filter((t) => (/\p{L}/u.test(t.replace(/\{\w+\}/g, "")) || t.split("{").length > 2) && !HIDDEN.test(t) && !SAME.test(t));
}

export const template = () =>
  JSON.stringify({ language: "", code: "", by: "", texts: Object.fromEntries(allTexts().map((t) => [t, ""])) }, null, 2) + "\n";

export const packs = () =>
  fs
    .readdirSync(locales)
    .filter((f) => f.endsWith(".json") && f !== "en.json")
    .map((f) => ({ file: f, text: fs.readFileSync(path.join(locales, f), "utf8") }));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(path.join(locales, "en.json"), template());
  const all = allTexts();
  console.log(`${all.length} texts in src/locales/en.json`);
  for (const { file, text } of packs()) {
    const { texts } = JSON.parse(text);
    const missing = all.filter((t) => !texts[t]);
    const unused = Object.keys(texts).filter((t) => !HIDDEN.test(t) && !all.includes(t.replace(/\|(zero|one|two|few|many|other)$/, "")));
    console.log(`${file}: ${missing.length} missing, ${unused.length} no longer used`);
    for (const t of missing) console.log(`  missing  ${JSON.stringify(t)}`);
    for (const t of unused) console.log(`  unused   ${JSON.stringify(t)}`);
  }
}
