import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { github } from "./github.ts";
import { runCouncil } from "../../../../tools/council-worker/engine.mjs";

import { councilProject } from "../../../../tools/council-project.ts";

const project = process.env.SUPABASE_URL ?? councilProject.url;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function dispatch(path: URL, authorization: string | undefined, input: unknown) {
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? councilProject.publishableKey;
  if (!key) throw new RequestError(503, "Supabase publishable key is missing on the local server.");
  if (!authorization?.startsWith("Bearer ")) throw new RequestError(401, "GitHub sign-in required.");
  async function api(endpoint: string, data?: unknown) {
    const response = await fetch(project + endpoint, {
      method: data === undefined ? "GET" : "POST",
      headers: { authorization: authorization!, apikey: key!, "content-type": "application/json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.text();
    if (!response.ok) throw new RequestError(response.status, JSON.parse(result).message ?? "Supabase request failed.");
    return result ? JSON.parse(result) : null;
  }
  const user = await api("/auth/v1/user");
  const local = await github("current_user", {});
  if (!user.identities?.some((i: {provider: string; identity_data?: { sub?: string }}) =>
    i.provider === "github" && String(i.identity_data?.sub) === String(local.id))) {
    throw new RequestError(403, "The local gh account must match the signed-in GitHub account.");
  }
  const body = input as { reviewId?: string; organizationId?: string } | null;
  const org = path.searchParams.get("org") ?? body?.organizationId ?? "";
  if (!uuid.test(org)) throw new RequestError(400, "Invalid organization.");
  const [organization] = await api("/rest/v1/organizations?select=id,owner_id&id=eq." + org);
  if (!organization) throw new RequestError(403, "Organization access required.");
  if (path.pathname.endsWith("/pulls")) {
    const pulls = await github("list_pull_requests", { repo: path.searchParams.get("repo"), page: Number(path.searchParams.get("page") ?? 1) });
    return { status: 200, data: pulls.map((pr: {author: string;head: string}) => ({ ...pr, headRefOid: pr.head, author: {login: pr.author} })) };
  }
  if (path.pathname.endsWith("/user")) {
    if (organization.owner_id !== user.id) throw new RequestError(403, "Organization owner required.");
    return { status: 200, data: await github("resolve_user", {login: path.searchParams.get("login")}) };
  }
  const reviewId = body?.reviewId ?? "";
  if (!uuid.test(reviewId)) throw new RequestError(400, "Invalid review.");
  const query = "/rest/v1/reviews?select=*,review_rounds(round_number,report,consensus)&organization_id=eq." + org + "&id=eq." + reviewId;
  if (!(await api(query)).length) throw new RequestError(404, "Review unavailable.");
  const rpc = (name: string, args: unknown) => api("/rest/v1/rpc/" + name, args);
  const lease = await rpc("claim_review", {p_review_id: reviewId});
  const [review] = await api(query);
  void runCouncil({review, lease, rpc, github}).catch(() => undefined);
  return {status: 202, data: {reviewId}};
}

const handler = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest;
  const input = req.method === "POST" ? yield* req.json.pipe(Effect.orElseSucceed(() => null)) : null;
  const result = yield* Effect.tryPromise(() => dispatch(new URL(req.url, "http://localhost"), req.headers.authorization, input)).pipe(
    Effect.catch((error) => {
      const cause = error.cause;
      return Effect.succeed({status: cause instanceof RequestError ? cause.status : 400, data: {error: cause instanceof Error ? cause.message : "Review request failed."}});
    })
  );
  return HttpServerResponse.jsonUnsafe(result.data, {status: result.status, headers: {"cache-control": "no-store"}});
});

export const councilRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/api/council/pulls", handler),
  HttpRouter.add("GET", "/api/council/user", handler),
  HttpRouter.add("POST", "/api/council/run", handler),
);
