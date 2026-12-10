import { expect, it } from "vitest";
import { pullHeadKey, recentPullAction } from "./recentPullActions.ts";

it("matches the same commit across GitHub casing while keeping new heads and other repositories separate", () => {
  const head = "a".repeat(40);
  const key = pullHeadKey("Example/Web", 17, head);

  expect(pullHeadKey("example/web", 17, head)).toBe(key);
  expect(pullHeadKey("example/web", 17, "b".repeat(40))).not.toBe(key);
  expect(pullHeadKey("example/api", 17, head)).not.toBe(key);
  expect(pullHeadKey("example/web", 18, head)).not.toBe(key);
});

it("offers resume only to the live claimant and makes expired leases claimable again", () => {
  const now = Date.parse("2026-08-10T12:00:00Z");
  const review = {
    status: "running",
    claimed_by: "account-a",
    lease_expires_at: "2026-08-10T12:05:00Z",
  };

  expect(recentPullAction(review, "account-a", now)).toBe("resume");
  expect(recentPullAction(review, "account-b", now)).toBe("busy");
  expect(recentPullAction(review, "account-b", Date.parse(review.lease_expires_at))).toBe(
    "configure",
  );
});
