import assert from "node:assert/strict";
import { test } from "node:test";
import { listRecentPulls } from "./github.mjs";

function pull(repository, number, updatedAt) {
  return {
    number,
    title: "PR " + number,
    url: "https://github.com/" + repository + "/pull/" + number,
    headRefOid: number.toString(16).padStart(40, "0"),
    state: "OPEN",
    createdAt: "2026-08-01T10:00:00Z",
    updatedAt,
    author: null,
  };
}

test("recent PRs use one global window and preserve merged heads, missing authors and GitHub IDs", async () => {
  const older = Array.from({ length: 24 }, (_, index) =>
    pull("sample/web", index + 1, "2026-08-" + String(index + 1).padStart(2, "0") + "T12:00:00Z"),
  );
  const merged = {
    ...pull("sample/api", 19, "2026-08-30T12:00:00Z"),
    state: "MERGED",
    author: {
      login: "qa-ana",
      databaseId: 108,
      avatarUrl: "https://avatars.githubusercontent.com/u/108?v=4",
    },
  };
  const read = async () => ({
    data: {
      r0: { nameWithOwner: "sample/web", pullRequests: { nodes: older } },
      r1: { nameWithOwner: "sample/api", pullRequests: { nodes: [merged] } },
    },
  });

  const records = await listRecentPulls(["sample/web", "sample/api"], read);

  assert.equal(records.length, 24);
  assert.deepEqual(records[0], {
    number: merged.number,
    title: merged.title,
    repository: "sample/api",
    url: merged.url,
    headRefOid: merged.headRefOid,
    state: "merged",
    createdAt: merged.createdAt,
    updatedAt: merged.updatedAt,
    author: { login: "qa-ana", github_id: "108", avatar_url: merged.author.avatarUrl },
  });
  assert.equal(records[1].author, null);
  assert.deepEqual(
    records.slice(1).map((row) => row.number),
    older
      .slice(1)
      .reverse()
      .map((row) => row.number),
  );
});
