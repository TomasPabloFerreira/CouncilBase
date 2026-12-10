import { expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";
import * as githubClient from "./github.ts";
import * as auth from "./session.ts";

it("requires organization membership even when a repository is supplied explicitly", async () => {
  const org = "12345678-1234-4234-b234-123456789012";
  using session = vi.spyOn(auth, "sessionFor");
  using github = vi
    .spyOn(githubClient, "github")
    .mockRejectedValue(new Error("Unexpected GitHub request"));
  session.mockResolvedValue({
    userId: "viewer",
    api: async () => [],
    rpc: vi.fn(),
    checklist: {
      installed: true,
      authenticated: true,
      matches: true,
      ready: true,
      login: "viewer",
    },
  });

  const url = new URL(
    "http://localhost/api/council/recent-pulls?org=" + org + "&repo=sample/private",
  );
  await expect(dispatch(url, "Bearer fixture", undefined)).rejects.toMatchObject({ status: 403 });
  expect(github).not.toHaveBeenCalled();
});
