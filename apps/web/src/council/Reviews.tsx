import { useCallback, useState } from "react";
import { ArrowUpRight, GitPullRequest, RefreshCw } from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Notice } from "./Notice";
import {
  bridge,
  database,
  rpc,
  useAction,
  useRecords,
  type PullRequest,
  type Review,
} from "./client";

function runReview(org: string, reviewId: string) {
  return bridge("run", { organizationId: org, reviewId });
}

export function PullRequests({ org, onQueued }: { org: string; onQueued: () => void }) {
  const storageKey = `councilbase:repository:${org}`;
  const [repo, setRepo] = useState(() => localStorage.getItem(storageKey) || "");
  const [input, setInput] = useState(repo);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">
        <T>Pull requests</T>
      </h1>
      <form
        className="my-6 flex max-w-xl items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setRepo(input.trim());
          setPage(1);
          localStorage.setItem(storageKey, input.trim());
          setRevision((v) => v + 1);
        }}
      >
        <label className="grow space-y-2 text-sm font-medium">
          <T>Repository</T>
          <Input
            font="mono"
            name="repository"
            required
            value={input}
            pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+"
            placeholder="owner/repository"
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <Button type="submit" variant="outline">
          <T>Load pull requests</T>
        </Button>
      </form>
      {repo && (
        <PullList
          key={`${org}/${repo}/${revision}/${page}`}
          page={page}
          setPage={setPage}
          org={org}
          repo={repo}
          onQueued={onQueued}
        />
      )}
    </section>
  );
}

function PullList({
  page,
  setPage,
  org,
  repo,
  onQueued,
}: {
  org: string;
  repo: string;
  page: number;
  setPage: (page: number) => void;
  onQueued: () => void;
}) {
  const [selected, setSelected] = useState<number>();
  const load = useCallback(
    (signal: AbortSignal) =>
      bridge<PullRequest[]>(
        `pulls?${new URLSearchParams({ repo, org, page: String(page) })}`,
        undefined,
        signal,
      ),
    [repo, org, page],
  );
  const pulls = useRecords(load);
  return (
    <div>
      <Notice>{pulls.error}</Notice>
      {!pulls.result && !pulls.error && (
        <p role="status">
          <T>Loading pull requests…</T>
        </p>
      )}
      {page === 1 && pulls.result?.length === 0 && (
        <p className="rounded-lg border border-border p-6 text-muted-foreground">
          <T>No open pull requests in this repository.</T>
        </p>
      )}
      <ul className="divide-y divide-border">
        {pulls.result?.map((pr) => (
          <li key={pr.number} className="py-4">
            <div className="flex items-center gap-3">
              <GitPullRequest className="size-5 shrink-0 text-emerald-600" />
              <div className="min-w-0 grow">
                <a
                  href={`https://github.com/${repo}/pull/${pr.number}`}
                  rel="noreferrer"
                  target="_blank"
                  className="block break-words font-medium hover:underline"
                >
                  {pr.title} <ArrowUpRight className="inline size-3" />
                </a>
                <div className="mt-1 text-xs text-muted-foreground">
                  #{pr.number} · {pr.author?.login ?? "GitHub"} ·{" "}
                  <code>{pr.headRefOid.slice(0, 7)}</code>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                aria-expanded={selected === pr.number}
                onClick={() => setSelected(selected === pr.number ? undefined : pr.number)}
              >
                {selected === pr.number ? <T>Close</T> : <T>Configure review</T>}
              </Button>
            </div>
            {selected === pr.number && (
              <ReviewForm org={org} repo={repo} pr={pr} onQueued={onQueued} />
            )}
          </li>
        ))}
      </ul>
      {(page > 1 || pulls.result?.length === 50) && (
        <div className="my-4 flex gap-2">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            <T>Previous page</T>
          </Button>
          <Button
            variant="outline"
            disabled={pulls.result?.length !== 50}
            onClick={() => setPage(page + 1)}
          >
            <T>Next page</T>
          </Button>
        </div>
      )}
    </div>
  );
}

function ReviewForm({
  org,
  repo,
  pr,
  onQueued,
}: {
  org: string;
  repo: string;
  pr: PullRequest;
  onQueued: () => void;
}) {
  const gt = useGT();
  const action = useAction();
  const [min, setMin] = useState("1");
  const [max, setMax] = useState("3");
  const [mode, setMode] = useState("review_only");
  const [queued, setQueued] = useState("");
  return (
    <form
      className="mt-4 rounded-lg border border-border bg-muted/30 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          const id =
            queued ||
            (await rpc<string>("enqueue_review", {
              p_organization_id: org,
              p_repository: repo,
              p_pr_number: pr.number,
              p_head_sha: pr.headRefOid,
              p_min_rounds: Number(min),
              p_max_rounds: Number(max),
              p_fix_mode: mode,
            }));
          setQueued(id);
          await runReview(org, id);
          onQueued();
        });
      }}
    >
      <fieldset
        disabled={action.busy || Boolean(queued)}
        className="grid gap-4 text-sm sm:grid-cols-[8rem_8rem_1fr]"
      >
        <label className="space-y-2">
          <T>Minimum rounds</T>
          <Input
            type="number"
            value={min}
            min={1}
            max={Number(max) || 20}
            required
            onChange={(e) => setMin(e.target.value)}
          />
        </label>
        <label className="space-y-2">
          <T>Maximum rounds</T>
          <Input
            type="number"
            value={max}
            min={Number(min) || 1}
            max={20}
            required
            onChange={(e) => setMax(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-2">
          <T>Fixes</T>
          <select name="mode" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="review_only">{gt`Review only`}</option>
            <option value="new_pr">{gt`Open a new pull request`}</option>
            <option value="same_pr">{gt`Update this pull request`}</option>
          </select>
        </label>
      </fieldset>
      <Notice>{action.error}</Notice>
      <div className="mt-4 flex gap-2">
        <Button type="submit" disabled={action.busy}>
          {queued ? gt`Resume review` : gt`Start review`}
        </Button>
        {queued && (
          <Button variant="ghost-muted" onClick={onQueued}>
            <T>View queue</T>
          </Button>
        )}
      </div>
    </form>
  );
}

export function ReviewQueue({ org }: { org: string }) {
  const action = useAction();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { data, error } = await database()
        .from("reviews")
        .select(
          "id,repository,pr_number,status,round_count,min_rounds,max_rounds,fix_mode,lease_expires_at,error,result,created_at",
        )
        .eq("organization_id", org)
        .order("created_at", { ascending: false })
        .limit(100)
        .abortSignal(signal);
      if (error) throw error;
      return data as Review[];
    },
    [org],
  );
  const queue = useRecords(load, 12000);
  return (
    <section>
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">
          <T>Review queue</T>
        </h1>
        <Button variant="outline" size="sm" onClick={queue.refresh}>
          <RefreshCw />
          <T>Refresh</T>
        </Button>
      </div>
      <Notice>{queue.error || action.error}</Notice>
      {!queue.result && !queue.error && (
        <p className="mt-6" role="status">
          <T>Loading reviews…</T>
        </p>
      )}
      {queue.result?.length === 0 && (
        <p className="mt-6 rounded-lg border border-border p-6 text-sm text-muted-foreground">
          <T>No reviews have been queued for this team.</T>
        </p>
      )}
      <ul className="mt-4 divide-y divide-border">
        {queue.result?.map((review) => (
          <li key={review.id} className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                className="font-medium hover:underline"
                href={`https://github.com/${review.repository}/pull/${review.pr_number}`}
                rel="noreferrer"
                target="_blank"
              >
                {review.repository} #{review.pr_number}
              </a>
              <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium">
                {review.status}
              </span>
            </div>
            <div className="mt-2 text-sm text-muted-foreground">
              <T>Rounds</T> {review.round_count}/{review.max_rounds} ·{" "}
              {review.fix_mode === "new_pr" ? (
                <T>New pull request</T>
              ) : review.fix_mode === "same_pr" ? (
                <T>Same pull request</T>
              ) : (
                <T>Review only</T>
              )}
            </div>
            <Notice>{review.error}</Notice>
            {(review.status === "queued" ||
              ((review.status === "running" || review.status === "publishing") &&
                review.lease_expires_at &&
                Date.parse(review.lease_expires_at) <= Date.now())) && (
              <Button
                size="sm"
                variant="outline"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await runReview(org, review.id);
                    queue.refresh();
                  })
                }
              >
                <T>Run on this device</T>
              </Button>
            )}
            {review.result != null && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer">
                  <T>Review result</T>
                </summary>
                <pre className="mt-2 whitespace-pre-wrap break-words">
                  {JSON.stringify(review.result, null, 2)}
                </pre>
              </details>
            )}
            {review.round_count > 0 && (
              <RoundDetails reviewId={review.id} count={review.round_count} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function RoundDetails({ reviewId, count }: { reviewId: string; count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-2 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">
        <T>Round reports</T>
      </summary>
      {open && <Reports key={count} reviewId={reviewId} />}
    </details>
  );
}

function Reports({ reviewId }: { reviewId: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { data, error } = await database()
        .from("review_rounds")
        .select("round_number,report")
        .eq("review_id", reviewId)
        .order("round_number")
        .abortSignal(signal);
      if (error) throw error;
      return data as { round_number: number; report: unknown }[];
    },
    [reviewId],
  );
  const rounds = useRecords(load);
  return (
    <div>
      <Notice>{rounds.error}</Notice>
      {rounds.result?.map((round) => (
        <div key={round.round_number} className="my-3 rounded-lg border border-border p-3">
          <strong>
            <T>Round</T> {round.round_number}
          </strong>
          <pre className="mt-2 whitespace-pre-wrap break-words text-xs">
            {JSON.stringify(round.report, null, 2)}
          </pre>
        </div>
      ))}
    </div>
  );
}
