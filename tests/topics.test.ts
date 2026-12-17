import { describe, expect, it } from "vitest";
import { nextTopics, TOPICS } from "../src/lib/memory/topics";

describe("teach topics", () => {
  it("starts with the least covered topics in curriculum order", () => {
    expect(nextTopics({}, {}, 3)).toEqual(TOPICS.slice(0, 3).map((t) => t.id));
    expect(nextTopics({ business: 3, customers: 1 }, { fit: 2 }, 2)).toEqual(["style", "fabrics"]);
  });
});
