import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { verifyPublicationReceipt, verifyRoundReceipt } from "./panel.ts";
import { github } from "./github.ts";
import { prepareReviewWorkspace, readPublicationFiles } from "./reviewWorkspace.ts";
import { RequestError, sessionFor, uuid, type CouncilSession } from "./session.ts";

type Round = {
  request_id: string;
  round_number: number;
  scores: Record<string, number | null>;
  decision: string;
};
type Review = {
  id: string;
  organization_id: string;
  claimed_by: string | null;
  status: string;
  models: string[];
  effort: "medium" | "high";
  fix_mode: "new_pr" | "same_pr" | "none";
  repository: string;
  pr_number: number;
  head_sha: string;
  review_rounds: Round[];
  result: { kind: string; url: string; draft: boolean; commit?: string } | null;
};
type Claim = { lease: string; user: string; org: string };
const bindings = new Map<string, { authorization: string; claim: Claim }>();
const pending = new Map<string, Promise<unknown>>();
const root = join(homedir(), ".councilbase", "reviews");
const projection =
  "id,organization_id,claimed_by,status,models,effort,fix_mode,repository,pr_number,head_sha,result,review_rounds(request_id,round_number,scores,decision)";

async function exclusive<T>(id: string, run: () => Promise<T>): Promise<T> {
  const previous = pending.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  pending.set(id, next);
  try {
    return await next;
  } finally {
    if (pending.get(id) === next) pending.delete(id);
  }
}

async function save(id: string, name: string, value: unknown) {
  await mkdir(join(root, id), { recursive: true, mode: 0o700 });
  const file = join(root, id, name);
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

async function load<T>(id: string, name: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(join(root, id, name), "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function getReview(session: CouncilSession, id: string): Promise<Review> {
  const [review] = await session.api("/rest/v1/reviews?select=" + projection + "&id=eq." + id);
  if (!review) throw new RequestError(404, "Review unavailable.");
  return review;
}

export async function listReviews(session: CouncilSession, org: string, page = 1) {
  return session.api(
    "/rest/v1/reviews?select=id,repository,pr_number,pr_state,status&organization_id=eq." +
      org +
      "&order=created_at.desc,id&limit=100&offset=" +
      (page - 1) * 100,
  );
}

export async function bindReview(
  session: CouncilSession,
  authorization: string,
  id: string,
  org?: string,
  config?: Record<string, unknown>,
) {
  if (!uuid.test(id)) throw new RequestError(400, "Invalid review.");
  return exclusive(id, async () => {
    let review = await getReview(session, id);
    if (org && review.organization_id !== org)
      throw new RequestError(403, "Organization mismatch.");
    let claim = await load<Claim>(id, "claim.json");
    if (config) {
      const pr = await github("pull_metadata", {
        repo: review.repository,
        number: review.pr_number,
      });
      if (pr.head !== review.head_sha)
        throw new RequestError(409, "The PR changed. Refresh the queue entry.");
      if (config.fix_mode === "same_pr" && pr.state !== "open")
        throw new RequestError(409, "This PR requires a separate fix or review only.");
      let reuse =
        claim?.user === session.userId &&
        review.claimed_by === session.userId &&
        ["running", "publishing"].includes(review.status);
      if (reuse) {
        try {
          await session.rpc("renew_review_lease", { p_review_id: id, p_lease: claim!.lease });
        } catch {
          reuse = false;
        }
      }
      if (!reuse) {
        const lease = await session.rpc("claim_review", { p_review_id: id, p_config: config });
        claim = { lease, user: session.userId, org: review.organization_id };
        await save(id, "claim.json", claim);
        review = await getReview(session, id);
      }
    }
    if (
      !claim ||
      review.claimed_by !== session.userId ||
      claim.user !== session.userId ||
      claim.org !== review.organization_id
    ) {
      throw new RequestError(403, "This review requires a local claim.");
    }
    if (review.status !== "completed")
      await session.rpc("renew_review_lease", { p_review_id: id, p_lease: claim.lease });
    const workspaceRoot = await prepareReviewWorkspace(id);
    bindings.set(id, { authorization, claim });
    return { workspaceRoot, reviewId: id, models: review.models, effort: review.effort };
  });
}

const target = (r: Review) => ({
  repo: r.repository,
  number: r.pr_number,
  expectedHead: r.head_sha,
});
type Scope = { targetHead: string; paths: string[] };

async function context(review: Review) {
  const pr = await github("read_pull_request", target(review));
  await save(review.id, "scope.json", { targetHead: pr.targetHead, paths: pr.paths });
  return {
    review_id: review.id,
    repository: review.repository,
    pr_number: review.pr_number,
    head_sha: review.head_sha,
    models: review.models,
    effort: review.effort,
    fix_mode: review.fix_mode,
    fix_repository: pr.fixRepository,
    fix_ref: pr.fixRef,
    target_head: pr.targetHead,
    paths: pr.paths,
    title: pr.title,
    description: pr.description,
    diff: pr.diff,
  };
}

async function scopeFor(review: Review) {
  const existing = await load<Scope>(review.id, "scope.json");
  if (existing) return existing;
  const snapshot = await context(review);
  return { targetHead: snapshot.target_head, paths: snapshot.paths } as Scope;
}

async function recordRound(
  session: CouncilSession,
  review: Review,
  lease: string,
  args: Record<string, unknown>,
) {
  if (
    typeof args.request_id !== "string" ||
    !uuid.test(args.request_id) ||
    typeof args.agree !== "boolean" ||
    !Array.isArray(args.scores) ||
    args.scores.length < 1 ||
    args.scores.length > review.models.length
  ) {
    throw new Error("Expected a request UUID, explicit agreement and participating model scores.");
  }
  const scores: Record<string, number | null> = Object.create(null);
  for (const vote of args.scores) {
    if (
      !vote ||
      !review.models.includes(vote.model) ||
      Object.hasOwn(scores, vote.model) ||
      !(
        vote.score === null ||
        (typeof vote.score === "number" &&
          Number.isFinite(vote.score) &&
          vote.score >= 0 &&
          vote.score <= 10)
      )
    ) {
      throw new Error("Invalid or duplicate model score.");
    }
    scores[vote.model] = vote.score;
  }
  if (
    args.summary !== undefined &&
    (typeof args.summary !== "string" || args.summary.length > 12000)
  )
    throw new Error("Invalid review summary.");
  await verifyRoundReceipt(review.id, args.request_id, scores, args.agree);
  const file = "round-" + args.request_id + ".json";
  if (!(await load(review.id, file))) await save(review.id, file, { summary: args.summary ?? "" });
  const decision = await session.rpc("log_round", {
    p_review_id: review.id,
    p_lease: lease,
    p_request_id: args.request_id,
    p_scores: scores,
    p_agree: args.agree,
  });
  return { continue: decision === "continue", consensus: decision === "consensus" };
}

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function formatCouncilTable(rounds: ReadonlyArray<Pick<Round, "round_number" | "scores">>) {
  const rows = rounds.flatMap((round) =>
    Object.entries(round.scores)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([model, score]) =>
          "| " +
          round.round_number +
          " | " +
          escapeText(model).replaceAll("|", "&#124;") +
          " | " +
          (score ?? "no score") +
          " |",
      ),
  );
  return "| Round | Model | Score |\n| --- | --- | --- |\n" + rows.join("\n");
}

async function publicationBody(review: Review, rounds: Round[]) {
  const last = rounds.at(-1)!;
  const note = await load<{ summary: string }>(review.id, "round-" + last.request_id + ".json");
  return [
    "## Council review",
    "Original PR: https://github.com/" + review.repository + "/pull/" + review.pr_number,
    "Reviewed commit: `" + review.head_sha + "`",
    "Decision: " + (last.decision === "consensus" ? "consensus" : "no consensus"),
    formatCouncilTable(rounds),
    ...(note?.summary ? ["<pre>" + escapeText(note.summary) + "</pre>"] : []),
  ].join("\n\n");
}

async function closeReview(session: CouncilSession, review: Review, lease: string) {
  if (review.status === "completed" && review.result) return review.result;
  const rounds = review.review_rounds.toSorted((a, b) => a.round_number - b.round_number);
  const final = rounds.at(-1);
  if (review.status !== "publishing" || !final || final.decision === "continue")
    throw new Error("The review is still in progress.");
  const draft = final.decision !== "consensus";
  const request = { ...target(review), reviewId: review.id };
  const renew = () => session.rpc("renew_review_lease", { p_review_id: review.id, p_lease: lease });
  const body = await publicationBody(review, rounds);
  const mode = review.fix_mode === "none" ? "review" : draft ? "new_pr" : review.fix_mode;
  let kind = mode;
  let publication = await github("find_publication", { ...request, kind });
  if (!publication && mode !== "review") {
    publication = await github("find_publication", { ...request, kind: "review" });
    if (publication) kind = "review";
  }
  if (!publication) {
    const scope = await scopeFor(review);
    const files =
      mode === "review" ? [] : await readPublicationFiles(review.id, scope.targetHead, scope.paths);
    await verifyPublicationReceipt(review.id, final.request_id, scope.targetHead, files);
    await renew();
    if (mode !== "review" && files.length) {
      publication = await github("apply_fix", {
        ...request,
        mode,
        draft,
        files,
        targetHead: scope.targetHead,
        title: "Council fix for PR #" + review.pr_number,
        body,
      });
    } else {
      kind = "review";
      publication = await github("publish_review", { ...request, body });
    }
  }
  const result = {
    kind: kind === "review" ? "review" : "fix",
    url: String(publication.url),
    draft: kind === "new_pr" && draft,
    ...(publication.commit && { commit: String(publication.commit) }),
  };
  if (result.kind === "fix") {
    await renew();
    await github("post_result_link", {
      ...request,
      body: (kind === "same_pr" ? body + "\n\n" : "") + "Council fix: " + result.url,
    });
  }
  await session.rpc("finish_review", { p_review_id: review.id, p_lease: lease, p_result: result });
  return result;
}

export async function callReviewTool(
  threadId: string,
  name: string,
  args: Record<string, unknown>,
) {
  if (!uuid.test(threadId) || (name !== "list_reviews" && args.review_id !== threadId))
    throw new Error("This tool requires the assigned review thread.");
  return exclusive(threadId, async () => {
    const binding = bindings.get(threadId);
    if (!binding) throw new Error("The assigned developer must open this review locally.");
    const session = await sessionFor(binding.authorization);
    const { claim } = binding;
    const review = await getReview(session, threadId);
    if (
      !session.checklist.ready ||
      claim.user !== session.userId ||
      review.claimed_by !== session.userId ||
      review.organization_id !== claim.org
    ) {
      throw new Error("The review session is unavailable.");
    }
    if (review.status === "completed" && name === "close_review") return review.result;
    try {
      await session.rpc("renew_review_lease", { p_review_id: threadId, p_lease: claim.lease });
    } catch (error) {
      if (name !== "take_review") throw error;
      claim.lease = await session.rpc("claim_review", { p_review_id: threadId, p_config: {} });
      await save(threadId, "claim.json", claim);
    }
    switch (name) {
      case "list_reviews":
        return listReviews(session, claim.org);
      case "take_review":
        return { review_id: threadId, claimed: true };
      case "review_context":
        return context(review);
      case "read_file": {
        const scope = await scopeFor(review);
        if (typeof args.path !== "string" || !scope.paths.includes(args.path))
          throw new Error("Path outside the reviewed PR.");
        return github("read_file", {
          ...target(review),
          targetHead: scope.targetHead,
          path: args.path,
        });
      }
      case "log_round":
        return recordRound(session, review, claim.lease, args);
      case "close_review":
        return closeReview(session, review, claim.lease);
      default:
        throw new Error("Unknown council tool.");
    }
  });
}
