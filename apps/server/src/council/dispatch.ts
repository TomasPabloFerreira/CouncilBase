import { queueMcp } from "./queueMcp.ts";
import { github } from "./github.ts";
import { bindReview } from "./reviewTools.ts";
import { RequestError, sessionFor, uuid } from "./session.ts";

export { RequestError };

export async function dispatch(path: URL, authorization: string | undefined, input: unknown) {
  const session = await sessionFor(authorization);
  const { api, checklist } = session;
  if (path.pathname.endsWith("/gh")) return { status: 200, data: checklist };
  if (!checklist.ready)
    throw new RequestError(403, checklist.error ?? "GitHub CLI is unavailable.");
  if (path.pathname.endsWith("/mcp")) return queueMcp(session, authorization!, input);
  if (path.pathname.endsWith("/thread")) {
    const id = path.searchParams.get("reviewId") ?? "";
    if (!uuid.test(id)) throw new RequestError(400, "Invalid review.");
    return { status: 200, data: await bindReview(session, authorization!, id) };
  }
  const org = path.searchParams.get("org") ?? "";
  if (!uuid.test(org)) throw new RequestError(400, "Invalid organization.");
  const [organization] = await api("/rest/v1/organizations?select=id&id=eq." + org);
  if (!organization) throw new RequestError(403, "Organization access required.");
  if (path.pathname.endsWith("/user")) {
    const role = await session.rpc("organization_role", { p_organization_id: org });
    if (role !== "admin") throw new RequestError(403, "Organization admin required.");
    return {
      status: 200,
      data: await github("resolve_user", { login: path.searchParams.get("login") }),
    };
  }
  const repo = path.searchParams.get("repo");
  if (path.pathname.endsWith("/recent-pulls")) {
    let repositories: string[];
    if (repo) {
      repositories = [repo];
    } else {
      const rows: { repository: string }[] = await api(
        "/rest/v1/reviews?select=repository&organization_id=eq." +
          org +
          "&order=updated_at.desc&limit=100",
      );
      repositories = [...new Set(rows.map((row) => row.repository.toLowerCase()))].slice(0, 8);
    }
    const pulls = repositories.length ? await github("list_recent_pulls", { repositories }) : [];
    return { status: 200, data: pulls };
  }
  const forClient = (pr: {
    author: string | null;
    authorId: number | null;
    avatarUrl: string | null;
    head: string;
  }) => ({
    ...pr,
    headRefOid: pr.head,
    author: pr.author
      ? {
          login: pr.author,
          github_id: pr.authorId == null ? null : String(pr.authorId),
          avatar_url: pr.avatarUrl,
        }
      : null,
  });
  if (path.pathname.endsWith("/pulls")) {
    const pulls = await github("list_pull_requests", {
      repo,
      page: Number(path.searchParams.get("page") ?? 1),
    });
    return { status: 200, data: pulls.map(forClient) };
  }
  if (path.pathname.endsWith("/pull")) {
    const pr = await github("pull_metadata", {
      repo,
      number: Number(path.searchParams.get("number")),
    });
    return { status: 200, data: forClient(pr) };
  }
  throw new RequestError(404, "Unknown review operation.");
}
