import { describe, expect, it } from "vitest";
import { backStep } from "./backStep";

describe("Back on a phone", () => {
  it("closes the chat before leaving the board (it used to show the previous board's chat)", () => {
    expect(backStep({ modal: false, chat: true, card: false })).toBe("chat");
  });
  it("closes a card opened from the chat first, then the chat", () => {
    expect(backStep({ modal: true, chat: true, card: true })).toBe("modal");
    expect(backStep({ modal: false, chat: true, card: false })).toBe("chat");
  });
  it("still closes a card, then goes back a page", () => {
    expect(backStep({ modal: false, chat: false, card: true })).toBe("card");
    expect(backStep({ modal: false, chat: false, card: false })).toBe("page");
  });
});
