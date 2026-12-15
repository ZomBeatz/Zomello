import type { AppStyle, Card, ID } from "./types";
import { useStore } from "./store";
import { isMine, useSocial, type Message } from "./social";
import { tr } from "./i18n";

/**
 * Easter eggs from the community update. Kept out of the guide, the changelog and en.json (scripts/texts.mjs skips this file).
 *
 * - Campfire: everyone on a board reacts 🔥 to the same chat message.
 * - Walkie-Talkie: a message ends with "over" and someone else answers "over and out".
 * - Dial-Up: "brb", "g2g" and "ttyl" all show up in one chat.
 * - Nice List: on a card with "Santa" in its title, tick the whole checklist, untick it all, then tick it all again
 *   (make a list and check it twice). Needs no server.
 */

const reduceMotion = () =>
  document.documentElement.hasAttribute("data-reducemotion") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const FOUND: Partial<Record<AppStyle, [string, string]>> = {
  campfire: [tr("🔥 You found Campfire! Switch styles any time in Settings → Appearance."), tr("🔥 Campfire on")],
  walkie: [tr("📻 You found Walkie-Talkie! Switch styles any time in Settings → Appearance."), tr("📻 Walkie-Talkie on")],
  dialup: [tr("💾 You found Dial-Up! Switch styles any time in Settings → Appearance."), tr("💾 Dial-Up on")],
  nicelist: [tr("🎄 You found Nice List! Switch styles any time in Settings → Appearance."), tr("🎄 Nice List on")],
};

/** Found it, but someone else set it off: it's yours to try, and your own style stays as it is. */
function unlockQuietly(style: AppStyle) {
  const st = useStore.getState();
  const s = st.data.settings;
  if (s.unlockedStyles.includes(style)) return;
  st.updateSettings({ unlockedStyles: [...s.unlockedStyles, style] });
  st.toast(tr("Something in this chat unlocked a hidden style. Try it in Settings → Appearance."), { key: "style" });
}

/** You sent one of the last messages, or put a 🔥 on one: you're part of what set it off. */
const tookPart = (messages: Message[]) => messages.slice(-30).some((m) => isMine(m.userId) || fires(m).some((u) => isMine(u)));

export function unlockStyle(style: AppStyle) {
  const st = useStore.getState();
  const s = st.data.settings;
  const first = !s.unlockedStyles.includes(style);
  if (!first && s.style === style) return;
  st.updateSettings({ style, unlockedStyles: first ? [...s.unlockedStyles, style] : s.unlockedStyles });
  const [found, on] = FOUND[style]!;
  st.toast(first ? found : on, { key: "style" });
  if (!reduceMotion())
    requestAnimationFrame(() => document.querySelectorAll<HTMLElement>(".brand").forEach((el) => {
      el.classList.add("egg-found");
      setTimeout(() => el.classList.remove("egg-found"), 2400);
    }));
}

// ---------- the chat ones ----------

const ENDS_OVER = /\bover[\s.!]*$/i;
const OVER_AND_OUT = /^\s*over\s+and\s+out[\s.!]*$/i;
const DIAL = [/\bbrb\b/i, /\bg2g\b/i, /\bttyl\b/i];

/** Everyone who can be on the board's chat: its members and its owner. */
function boardPeople(boardId: ID): Set<ID> {
  const b = useStore.getState().data.boards[boardId];
  const people = new Set<ID>((b?.members ?? []).map((m) => m.userId));
  if (b?.ownerId) people.add(b.ownerId);
  return people;
}

const fires = (m: Message | undefined) => m?.reactions.find((r) => r.emoji === "🔥")?.users ?? [];

/** Checks the chats as messages and reactions come in. Loading old messages doesn't count. */
export function chatEggs(boardId: ID, now: Message[], before: Message[]): AppStyle | null {
  const had = new Map(before.map((m) => [m.id, m]));
  const people = boardPeople(boardId);
  if (people.size >= 2)
    for (const m of now) {
      const f = new Set(fires(m));
      const was = new Set(fires(had.get(m.id)));
      const all = (s: Set<ID>) => [...people].every((p) => s.has(p));
      if (all(f) && !all(was)) return "campfire";
    }
  const last = now.at(-1);
  if (!last || had.has(last.id)) return null;
  const prev = now.at(-2);
  if (OVER_AND_OUT.test(last.text) && prev && prev.userId !== last.userId && ENDS_OVER.test(prev.text) && !OVER_AND_OUT.test(prev.text))
    return "walkie";
  const recent = now.slice(-30).map((m) => m.text).join("\n");
  if (DIAL.some((re) => re.test(last.text)) && DIAL.every((re) => re.test(recent))) return "dialup";
  return null;
}

export function watchChats(): () => void {
  return useSocial.subscribe((s, p) => {
    if (s.chats === p.chats) return;
    for (const [boardId, chat] of Object.entries(s.chats)) {
      const before = p.chats[boardId];
      if (chat === before) continue;
      // Opening a chat: only what was said in the last 10 minutes counts, so old history doesn't set it off.
      const ms = (t: number) => (t < 1e12 ? t * 1000 : t);
      const had = before?.messages ?? chat.messages.filter((m) => Date.now() - ms(m.createdAt) > 10 * 60_000);
      const found = chatEggs(boardId, chat.messages, had);
      // Your style is yours: a chat never switches it back once found, and only switches it the first time
      // if you took part. Otherwise it's just unlocked for you to try.
      if (!found || useStore.getState().data.settings.unlockedStyles.includes(found)) continue;
      return tookPart(chat.messages) ? unlockStyle(found) : unlockQuietly(found);
    }
  });
}

// ---------- Nice List ----------

/** How far along "check it twice" each Santa card is: 1 = all ticked, 2 = then all unticked. */
const twice = new Map<ID, number>();

export function niceListStep(c: Card, step = twice.get(c.id) ?? 0): number {
  if (!/santa/i.test(c.title) || !c.checklist.length) return 0;
  const all = c.checklist.every((i) => i.done);
  const none = c.checklist.every((i) => !i.done);
  if (all) return step === 2 ? 3 : 1;
  if (none) return step >= 1 ? 2 : 0;
  return step;
}

// ---------- finishing a card ----------

function burst(r: DOMRect, colors: string[], round: boolean, rise: boolean) {
  const layer = document.createElement("div");
  layer.className = "egg-burst";
  for (let i = 0; i < 26; i++) {
    const p = document.createElement("i");
    p.style.left = `${r.left + 14 + Math.random() * Math.max(20, Math.min(60, r.width - 20))}px`;
    p.style.top = `${r.top + r.height / 2}px`;
    p.style.background = colors[i % colors.length];
    if (round) p.style.borderRadius = "50%";
    p.style.setProperty("--x", `${(Math.random() - 0.5) * (rise ? 70 : 200)}px`);
    p.style.setProperty("--y", `${rise ? -(60 + Math.random() * 120) : (Math.random() - 0.7) * 160}px`);
    p.style.animationDelay = `${Math.random() * 0.15}s`;
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 1500);
}

function stamp(r: DOMRect, text: string, kind: string) {
  const s = document.createElement("span");
  s.className = `egg-stamp ${kind}`;
  s.textContent = text;
  s.style.left = `${r.right - 12}px`;
  s.style.top = `${r.top + r.height / 2}px`;
  document.body.appendChild(s);
  setTimeout(() => s.remove(), 1400);
}

/** Runs as the card is ticked, before the board hides it (finished cards fold away), so it reads where the card was. */
export function finishedEffect(cardId: ID) {
  const style = useStore.getState().data.settings.style;
  if (reduceMotion() || !["campfire", "walkie", "dialup", "nicelist"].includes(style)) return;
  const tile = [...document.querySelectorAll<HTMLElement>(`.card-tile[data-card-id="${cardId}"]`)].find((t) => t.offsetParent);
  if (!tile) return;
  const r = tile.getBoundingClientRect();
  if (style === "campfire") burst(r, ["#ff9a4a", "#ffd166", "#f2632c"], true, true);
  else if (style === "nicelist") burst(r, ["#e5484d", "#f2c14e", "#ffffff", "#4fb07a"], false, false);
  else if (style === "walkie") stamp(r, tr("ROGER"), "walkie");
  else stamp(r, tr("Task complete"), "dialup");
}

/** Nice List detection and the finishing effects, both from card changes made just now. */
export function watchCards(): () => void {
  return useStore.subscribe((s, p) => {
    if (s.data.cards === p.data.cards) return;
    const now = Date.now();
    for (const c of Object.values(s.data.cards) as Card[]) {
      const before = p.data.cards[c.id];
      if (!before || before === c || now - c.updatedAt > 5000) continue;
      if (c.progress === "completed" && before.progress !== "completed") finishedEffect(c.id);
      if (c.checklist !== before.checklist) {
        const step = niceListStep(c);
        if (step === 3) {
          twice.delete(c.id);
          unlockStyle("nicelist");
        } else twice.set(c.id, step);
      }
    }
  });
}
