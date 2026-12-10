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
  const body = input as {
    reviewId?: string;
    organizationId?: string;
    config?: Record<string, unknown>;
  } | null;
  if (path.pathname.endsWith("/thread") || path.pathname.endsWith("/take")) {
    const id = path.searchParams.get("reviewId") ?? body?.reviewId ?? "";
    if (!uuid.test(id)) throw new RequestError(400, "Invalid review.");
    const take = path.pathname.endsWith("/take");
    if (take && (!body?.config || !uuid.test(body.organizationId ?? "")))
      throw new RequestError(400, "A review configuration and organization are required.");
    const result = await bindReview(
      session,
      authorization!,
      id,
      take ? body?.organizationId : undefined,
      take ? body?.config : undefined,
    );
    return { status: 200, data: result };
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
  const forClient = (pr: { author: string; head: string }) => ({
    ...pr,
    headRefOid: pr.head,
    author: { login: pr.author },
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
