import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { GitPullRequest } from "lucide-react";
import { T, useGT } from "gt-react";
import { Input } from "../components/ui/input";
import { CouncilHomeView, type HomeSummary, type HomePull } from "./CouncilHomeView";
import { proposePull } from "./proposePull";
import { recentPullAction, pullHeadKey } from "./recentPullActions";
import { Button } from "../components/ui/button";
import {
  bridge,
  database,
  rpc,
  useAction,
  useRecords,
  type Review,
  type RecentPullRequest,
} from "./client";
import { useCouncilAccount } from "./Session";
import { Notice } from "./Notice";
import { TakeReview } from "./TakeReview";
import { openReviewThread } from "./openReviewThread";

interface Activity {
  id: number;
  actor_login: string | null;
  review_id: string;
  kind: string;
  created_at: string;
  actor_github_id?: string | null;
  payload?: { url?: string; round_number?: number; repository?: string; pr_number?: number } | null;
}
const groups = {
  pending: ["queued"],
  active: ["running", "publishing"],
  past: ["completed", "exhausted", "failed"],
};
type Group = keyof typeof groups;
const projection =
  "id,repository,pr_number,head_sha,pr_title,pr_state,pr_author,status,claimed_by,claimed_by_login,lease_expires_at,round_count,min_rounds,max_rounds,fix_mode,result,created_at";
type QueueReview = Review & { head_sha: string };

export function ReviewQueue({ org }: { org: string }) {
  const gt = useGT();
  const [group, setGroup] = useState<Group>("pending");
  const [page, setPage] = useState(0);
  const [selected, select] = useState("");
  const { userId } = useCouncilAccount();
  const navigate = useNavigate();
  const action = useAction();
  const [filter, setFilter] = useState("");
  const [repository, setRepository] = useState("");
  const [expanded, setExpanded] = useState<QueueReview | null>(null);
  const recentLoad = useCallback(
    async (signal: AbortSignal) => {
      const query = new URLSearchParams({ org, ...(repository && { repo: repository }) });
      const pulls = await bridge<RecentPullRequest[]>("recent-pulls?" + query, undefined, signal);
      return {
        repository,
        pulls: pulls.filter(
          (pr) =>
            typeof pr?.repository === "string" &&
            pr.repository &&
            Number.isSafeInteger(pr.number) &&
            pr.number > 0,
        ),
      };
    },
    [org, repository],
  );
  const recent = useRecords(recentLoad, 120000);
  const recentRows = recent.result?.repository === repository ? recent.result.pulls : undefined;
  const matchesLoad = useCallback(
    async (signal: AbortSignal) => {
      const hashes = [...new Set(recentRows?.map((pr) => pr.headRefOid).filter(Boolean))];
      const matches = new Map<string, QueueReview>();
      if (!hashes.length) return { rows: recentRows, matches };
      const { data, error } = await database()
        .from("reviews")
        .select(projection)
        .eq("organization_id", org)
        .in("head_sha", hashes)
        .order("created_at", { ascending: false })
        .abortSignal(signal);
      if (error) throw error;
      for (const row of data as QueueReview[]) {
        const key = pullHeadKey(row.repository, row.pr_number, row.head_sha);
        if (!matches.has(key)) matches.set(key, row);
      }
      return { rows: recentRows, matches };
    },
    [org, recentRows],
  );
  const matches = useRecords(matchesLoad);
  const refreshMatches = matches.refresh;
  const indexed = matches.result?.rows === recentRows ? matches.result?.matches : undefined;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const rows = database()
        .from("reviews")
        .select(projection)
        .eq("organization_id", org)
        .in("status", groups[group])
        .order("created_at", { ascending: false })
        .order("id")
        .range(page * 25, page * 25 + 25)
        .abortSignal(signal);
      const events = database()
        .from("review_events")
        .select("*")
        .eq("organization_id", org)
        .order("id", { ascending: false })
        .limit(12)
        .abortSignal(signal);
      const [reviews, activity, summary] = await Promise.all([
        rows,
        events,
        rpc<HomeSummary>("queue_summary", { p_organization_id: org }),
      ]);
      if (reviews.error) throw reviews.error;
      if (activity.error) throw activity.error;
      return {
        reviews: reviews.data as Review[],
        activity: activity.data as Activity[],
        summary,
        group,
        page,
      };
    },
    [org, group, page],
  );
  const { result, error, refresh } = useRecords(load, 30000);
  useEffect(() => {
    const channel = database()
      .channel(`council-queue-${org}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "review_events",
          filter: `organization_id=eq.${org}`,
        },
        () => {
          refresh();
          refreshMatches();
        },
      )
      .subscribe((state) => {
        if (state === "SUBSCRIBED") {
          refresh();
          refreshMatches();
        }
      });
    return () => {
      void database().removeChannel(channel);
    };
  }, [org, refresh, refreshMatches]);
  const rows = result?.group === group && result.page === page ? result.reviews : undefined;
  const summary = result?.summary;
  const labels: Record<Group, string> = {
    pending: gt`Pending`,
    active: gt`In council`,
    past: gt`Past reviews`,
  };
  const homePulls = recentRows?.map((pr) => ({
    repository: pr.repository,
    number: pr.number,
    title: pr.title,
    authorLogin: pr.author?.login,
    authorId: pr.author?.github_id,
    state: pr.state,
    updatedAt: pr.updatedAt,
    action: !pr.headRefOid
      ? ("view" as const)
      : recentPullAction(
          indexed?.get(pullHeadKey(pr.repository, pr.number, pr.headRefOid)),
          userId,
          Date.now(),
        ),
  }));
  async function selectPull(pull: HomePull) {
    const pr = recentRows?.find(
      (row) => row.repository === pull.repository && row.number === pull.number,
    );
    if (!pr) return;
    let row = indexed?.get(pullHeadKey(pr.repository, pr.number, pr.headRefOid));
    if (!row) {
      const reviewId = await proposePull(org, pr.repository, pr);
      const { data, error } = await database()
        .from("reviews")
        .select(projection)
        .eq("organization_id", org)
        .eq("id", reviewId)
        .single();
      if (error) throw error;
      row = data as QueueReview;
      refresh();
      refreshMatches();
    }
    const choice = recentPullAction(row, userId, Date.now());
    if (choice === "resume") {
      const params = await openReviewThread(row.id);
      await navigate({ to: "/$environmentId/$threadId", params });
      return;
    }
    setExpanded(choice === "configure" && expanded?.id !== row.id ? row : null);
  }
  const selectedReview = expanded
    ? (indexed?.get(pullHeadKey(expanded.repository, expanded.pr_number, expanded.head_sha)) ??
      expanded)
    : null;
  const expandKey =
    selectedReview && recentPullAction(selectedReview, userId, Date.now()) === "configure"
      ? selectedReview.repository.toLowerCase() + "#" + selectedReview.pr_number
      : undefined;
  return (
    <CouncilHomeView
      summary={summary}
      activity={result?.activity.map((event) => ({
        id: event.id,
        kind: event.kind,
        actorLogin: event.actor_login,
        actorId: event.actor_github_id,
        occurredAt: event.created_at,
        repository: event.payload?.repository,
        prNumber: event.payload?.pr_number,
        round: event.payload?.round_number,
        fixUrl: event.payload?.url,
      }))}
      pulls={homePulls}
      busy={action.busy || !indexed || Boolean(matches.error)}
      onSelectPull={(pr) => void action.run(() => selectPull(pr))}
      onRefresh={() => {
        refresh();
        recent.refresh();
        refreshMatches();
      }}
      activityError={error}
      pullsError={recent.error}
      expandedPull={expandKey}
      renderPullDetail={() =>
        selectedReview && (
          <TakeReview
            key={selectedReview.id}
            org={org}
            review={selectedReview}
            onClaimed={() => {
              setExpanded(null);
              refreshMatches();
              refresh();
            }}
          />
        )
      }
      pullControls={
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setExpanded(null);
            const next = filter.trim();
            if (next === repository) recent.refresh();
            else setRepository(next);
          }}
        >
          <Input
            size="compact"
            aria-label={gt`Repository`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="owner/repository"
            pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+"
          />
          <Button variant="outline" size="compact" type="submit">
            <T>Filter</T>
          </Button>
        </form>
      }
    >
      <Notice>{error || action.error || matches.error || recent.error}</Notice>
      <div className="grid gap-8 xl:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
        <div>
          <h2 className="mb-3 font-semibold">
            <T>Review history</T>
          </h2>
          <nav className="flex flex-wrap gap-2 border-b border-border pb-3">
            {(Object.keys(groups) as Group[]).map((key) => (
              <Button
                key={key}
                size="sm"
                aria-pressed={group === key}
                variant={group === key ? "secondary" : "ghost-muted"}
                onClick={() => {
                  setGroup(key);
                  setPage(0);
                  select("");
                }}
              >
                {labels[key]}
              </Button>
            ))}
          </nav>
          {!rows && !error && (
            <p role="status" className="py-4 text-sm">
              <T>Loading reviews…</T>
            </p>
          )}
          {rows?.length === 0 && (
            <p className="py-8 text-sm text-muted-foreground">
              <T>No reviews in this view.</T>
            </p>
          )}
          <ul className="divide-y divide-border">
            {rows?.slice(0, 25).map((review) => {
              const canTake =
                review.status === "queued" ||
                (group === "active" &&
                  review.lease_expires_at &&
                  Date.parse(review.lease_expires_at) <= Date.now());
              const canOpen = !canTake && review.claimed_by === userId && group === "active";
              return (
                <li key={review.id} className="py-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <GitPullRequest className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <a
                        href={`https://github.com/${review.repository}/pull/${review.pr_number}`}
                        target="_blank"
                        rel="noreferrer"
                        className="break-words font-medium hover:underline"
                      >
                        {review.pr_title || review.repository + " #" + review.pr_number}
                      </a>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {review.repository} #{review.pr_number} · {review.pr_state}
                        {review.pr_author && ` · @${review.pr_author}`}
                      </p>
                      {group !== "pending" && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {review.status} ·{" "}
                          {review.claimed_by_login && `@${review.claimed_by_login} · `}
                          <T>Rounds</T> {review.round_count}
                        </p>
                      )}
                    </div>
                    {canTake && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => select(selected === review.id ? "" : review.id)}
                      >
                        {selected === review.id ? gt`Close` : gt`Take review`}
                      </Button>
                    )}
                    {canOpen && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            const params = await openReviewThread(review.id);
                            await navigate({ to: "/$environmentId/$threadId", params });
                          })
                        }
                      >
                        <T>Open thread</T>
                      </Button>
                    )}
                  </div>
                  {canTake && selected === review.id && (
                    <TakeReview org={org} review={review} onClaimed={refresh} />
                  )}
                  {group === "past" &&
                  review.result &&
                  typeof review.result === "object" &&
                  "url" in review.result &&
                  typeof review.result.url === "string" &&
                  review.result.url.startsWith("https://github.com/") ? (
                    <a
                      className="mt-2 inline-block text-sm underline"
                      href={review.result.url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <T>View on GitHub</T>
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {(page > 0 || (rows && rows.length > 25)) && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                <T>Previous page</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!rows || rows.length <= 25}
                onClick={() => setPage(page + 1)}
              >
                <T>Next page</T>
              </Button>
            </div>
          )}
        </div>
        <aside className="space-y-6">
          <section>
            <h2 className="mb-2 font-semibold">
              <T>Reviews by person</T>
            </h2>
            {summary?.reviewers.length === 0 && (
              <p className="text-sm text-muted-foreground">
                <T>No reviews taken yet.</T>
              </p>
            )}
            {Boolean(summary?.reviewers.length) && (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th>GitHub</th>
                    <th>
                      <T>Active</T>
                    </th>
                    <th>
                      <T>Completed</T>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary?.reviewers.map((person) => (
                    <tr className="border-t border-border" key={person.login}>
                      <td className="py-2">@{person.login}</td>
                      <td>{person.active}</td>
                      <td>{person.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </aside>
      </div>
    </CouncilHomeView>
  );
}
