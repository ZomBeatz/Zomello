import { describe, expect, it } from "vitest";
import { trelloIdFrom } from "./importers";

describe("Trello links", () => {
  it("finds the board id in the links people copy", () => {
    expect(trelloIdFrom("https://trello.com/b/nC8QJJoZ/trello-development-roadmap")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("trello.com/b/nC8QJJoZ")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("https://www.trello.com/b/nC8QJJoZ.json")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("  https://trello.com/b/nC8QJJoZ?filter=x ")).toBe("nC8QJJoZ");
  });
  it("turns down anything else", () => {
    expect(trelloIdFrom("https://trello.com/c/abcdef12/card")).toBeNull();
    expect(trelloIdFrom("https://evil.example/trello.com/b/nC8QJJoZ")).toBeNull();
    expect(trelloIdFrom("https://trello.com.evil.example/b/nC8QJJoZ")).toBeNull();
    expect(trelloIdFrom("https://trello.com/b/../../x")).toBeNull();
  });
});
