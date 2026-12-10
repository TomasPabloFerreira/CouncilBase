import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { GitPullRequest, RefreshCw } from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { database, rpc, useAction, useRecords, type Review } from "./client";
import { useCouncilAccount } from "./Session";
import { Notice } from "./Notice";
import { TakeReview } from "./TakeReview";
import { openReviewThread } from "./openReviewThread";

interface Summary {
  pending: number;
  active: number;
  fixes: number;
  merged_unreviewed: number;
  reviewers: { login: string; active: number; completed: number }[];
}
interface Activity {
  id: number;
  actor_login: string | null;
  review_id: string;
  kind: string;
  created_at: string;
  payload: { url?: string; round_number?: number; repository?: string; pr_number?: number };
}
const groups = {
  pending: ["queued"],
  active: ["running", "publishing"],
  past: ["completed", "exhausted", "failed"],
};
type Group = keyof typeof groups;

export function ReviewQueue({ org }: { org: string }) {
  const gt = useGT();
  const [group, setGroup] = useState<Group>("pending");
  const [page, setPage] = useState(0);
  const [selected, select] = useState("");
  const { userId } = useCouncilAccount();
  const navigate = useNavigate();
  const action = useAction();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const rows = database()
        .from("reviews")
        .select(
          "id,repository,pr_number,pr_title,pr_state,pr_author,status,claimed_by,claimed_by_login,lease_expires_at,round_count,min_rounds,max_rounds,fix_mode,result,created_at",
        )
        .eq("organization_id", org)
        .in("status", groups[group])
        .order("created_at", { ascending: false })
        .order("id")
        .range(page * 25, page * 25 + 25)
        .abortSignal(signal);
      const events = database()
        .from("review_events")
        .select("id,review_id,kind,actor_login,created_at,payload")
        .eq("organization_id", org)
        .order("id", { ascending: false })
        .limit(12)
        .abortSignal(signal);
      const [reviews, activity, summary] = await Promise.all([
        rows,
        events,
        rpc<Summary>("queue_summary", { p_organization_id: org }),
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
        refresh,
      )
      .subscribe((state) => {
        if (state === "SUBSCRIBED") refresh();
      });
    return () => {
      void database().removeChannel(channel);
    };
  }, [org, refresh]);
  const rows = result?.group === group && result.page === page ? result.reviews : undefined;
  const summary = result?.summary;
  const labels: Record<Group, string> = {
    pending: gt`Pending`,
    active: gt`In council`,
    past: gt`Past reviews`,
  };
  const names: Record<string, string> = {
    queued: gt`Added to the queue`,
    claimed: gt`Took a review`,
    round_finished: gt`Finished a round`,
    fix_opened: gt`Opened a fix`,
    fix_applied: gt`Applied a fix`,
    finished: gt`Finished a review`,
    failed: gt`Review failed`,
  };
  return (
    <section>
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">
          <T>Review queue</T>
        </h1>
        <Button variant="outline" size="sm" onClick={refresh}>
          <RefreshCw />
          <T>Refresh</T>
        </Button>
      </div>
      <Notice>{error || action.error}</Notice>
      <dl className="my-6 grid grid-cols-2 divide-x divide-border rounded-lg border border-border sm:grid-cols-4">
        {(
          [
            [gt`Pending`, summary?.pending],
            [gt`In council`, summary?.active],
            [gt`Fixes`, summary?.fixes],
            [gt`Merged without review`, summary?.merged_unreviewed],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="p-4">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-8 xl:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
        <div>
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
            <h2 className="mb-3 font-semibold">
              <T>Recent activity</T>
            </h2>
            {result?.activity.length === 0 && (
              <p className="text-sm text-muted-foreground">
                <T>No activity yet.</T>
              </p>
            )}
            <ol className="space-y-3">
              {result?.activity.map((event) => (
                <li key={event.id} className="text-sm">
                  <span>{names[event.kind] ?? event.kind}</span>{" "}
                  {event.actor_login && ` · @${event.actor_login}`}
                  {event.payload.round_number && ` · #${event.payload.round_number}`}
                  {event.payload.url?.startsWith("https://github.com/") && (
                    <a
                      className="ml-2 underline"
                      rel="noreferrer"
                      target="_blank"
                      href={event.payload.url}
                    >
                      <T>View fix</T>
                    </a>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {event.payload.repository &&
                      `${event.payload.repository} #${event.payload.pr_number} · `}
                    {new Date(event.created_at).toLocaleString()}
                  </p>
                </li>
              ))}
            </ol>
          </section>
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
    </section>
  );
}
