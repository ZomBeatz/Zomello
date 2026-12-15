import { describe, expect, it } from "vitest";
import { trelloIdFrom } from "./importers";

describe("Trello links", () => {
  it("finds the board id in the links people copy", () => {
    expect(trelloIdFrom("https://trello.com/b/nC8QJJoZ/trello-development-roadmap")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("trello.com/b/nC8QJJoZ")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("https://www.trello.com/b/nC8QJJoZ.json")).toBe("nC8QJJoZ");
    expect(trelloIdFrom("  https://trello.com/b/nC8QJJoZ?filter=x ")).toBe("nC8QJJoZ");
  });
  it("finds the board in a template from Trello's gallery", () => {
    expect(trelloIdFrom("https://trello.com/templates/project-management/amazing-kanban-project-management-template-WHOzj88m")).toBe("WHOzj88m");
    expect(trelloIdFrom("trello.com/templates/education/semester-plan-AbCd1234/?utm=x")).toBe("AbCd1234");
  });
  it("turns down anything else", () => {
    expect(trelloIdFrom("https://trello.com/templates/project-management")).toBeNull();
    expect(trelloIdFrom("https://evil.example/trello.com/templates/x/y-AbCd1234")).toBeNull();
    expect(trelloIdFrom("https://trello.com/c/abcdef12/card")).toBeNull();
    expect(trelloIdFrom("https://evil.example/trello.com/b/nC8QJJoZ")).toBeNull();
    expect(trelloIdFrom("https://trello.com.evil.example/b/nC8QJJoZ")).toBeNull();
    expect(trelloIdFrom("https://trello.com/b/../../x")).toBeNull();
  });
});
