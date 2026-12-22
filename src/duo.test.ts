import { describe, expect, it } from "vitest";
import { duoScreen } from "./duo";

const none = { top: 0, right: 0, left: 0 };

describe("the iPhone Duo's screens", () => {
  it("tells its three layouts apart", () => {
    expect(duoScreen({ width: 466, height: 678, ...none, right: 84 })).toBe("cover");
    expect(duoScreen({ width: 669, height: 951, ...none, top: 82 })).toBe("upright");
    expect(duoScreen({ width: 951, height: 669, ...none, top: 82 })).toBe("sideways");
  });
  it("leaves it alone when the clock is hidden", () => {
    expect(duoScreen({ width: 951, height: 669, ...none })).toBeNull();
  });
  it("leaves other phones and tablets alone", () => {
    expect(duoScreen({ width: 402, height: 874, ...none, top: 62 })).toBeNull();
    expect(duoScreen({ width: 874, height: 402, top: 0, right: 62, left: 62 })).toBeNull();
    expect(duoScreen({ width: 1032, height: 1376, ...none, top: 32 })).toBeNull();
  });
});
