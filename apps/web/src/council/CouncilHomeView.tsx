import { useState, type ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  CheckCheck,
  CircleDot,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Layers3,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";

export interface HomeSummary {
  pending: number;
  active: number;
  fixes: number;
  merged_unreviewed: number;
  reviewers: { login: string | null; active: number; completed: number }[];
}
export interface HomeActivity {
  id: string | number;
  kind: string;
  actorLogin?: string | null | undefined;
  actorId?: string | null | undefined;
  repository?: string | null | undefined;
  prNumber?: number | null | undefined;
  occurredAt: string | null;
  round?: number | undefined;
  fixUrl?: string | undefined;
}
export interface HomePull {
  repository: string;
  number: number;
  title?: string | null | undefined;
  authorLogin?: string | null | undefined;
  authorId?: string | null | undefined;
  state: string;
  updatedAt?: string | null | undefined;
  action?: "start" | "configure" | "resume" | "view" | "busy";
}

const loginPattern = /^[a-z\d](?:[a-z\d-]{0,38})(?:\[bot\])?$/i;
const repoPattern = /^[a-z\d][a-z\d-]*\/[a-z\d._-]+$/i;

export function GitHubIdentity({
  login,
  id,
}: {
  login?: string | null | undefined;
  id?: string | null | undefined;
}) {
  const [failed, setFailed] = useState("");
  const name = login?.trim();
  const src =
    id && /^[1-9]\d*$/.test(id)
      ? `https://avatars.githubusercontent.com/u/${id}?s=64&v=4`
      : name && loginPattern.test(name)
        ? `https://github.com/${encodeURIComponent(name)}.png?size=64`
        : "";
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[10px] font-semibold text-muted-foreground ring-1 ring-border">
        {src && failed !== src ? (
          <img
            width={24}
            height={24}
            className="block h-full w-full object-cover"
            alt=""
            src={src}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(src)}
          />
        ) : name ? (
          name.substring(0, 2).toUpperCase()
        ) : (
          <UserRound aria-hidden="true" size={13} />
        )}
      </span>
      <span className="truncate">{name || "—"}</span>
    </span>
  );
}

function githubPullUrl(repo?: string | null, number?: number | null) {
  return repo && repoPattern.test(repo) && Number.isSafeInteger(number) && Number(number) > 0
    ? `https://github.com/${repo}/pull/${number}`
    : undefined;
}

function EventTime({ value }: { value: string | null | undefined }) {
  const stamp = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(stamp)) return <span>—</span>;
  const date = new Date(stamp);
  const deltaMinutes = Math.round((stamp - Date.now()) / 60000);
  const label =
    Math.abs(deltaMinutes) < 60
      ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(deltaMinutes, "minute")
      : Math.abs(deltaMinutes) < 1440
        ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
            Math.round(deltaMinutes / 60),
            "hour",
          )
        : date.toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
          });
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toLocaleString()}
      className="whitespace-nowrap text-xs text-muted-foreground"
    >
      {label}
    </time>
  );
}

function PrState({ state }: { state: string }) {
  const gt = useGT();
  const [Icon, text, color] =
    state === "merged"
      ? ([GitMerge, gt`Merged`, "bg-violet-500/10 text-violet-700 dark:text-violet-300"] as const)
      : state === "closed"
        ? ([
            GitPullRequestClosed,
            gt`Closed`,
            "bg-rose-500/10 text-rose-700 dark:text-rose-300",
          ] as const)
        : state === "open"
          ? ([
              GitPullRequest,
              gt`Open`,
              "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            ] as const)
          : ([GitPullRequest, state || "—", "bg-muted text-muted-foreground"] as const);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${color}`}
    >
      <Icon size={12} />
      {text}
    </span>
  );
}

export function CouncilHomeView({
  summary,
  activity,
  pulls,
  onSelectPull,
  onRefresh,
  children,
  activityError,
  pullsError,
  busy,
  pullControls,
  expandedPull,
  renderPullDetail,
}: {
  summary?: HomeSummary | undefined;
  activity?: HomeActivity[] | undefined;
  pulls?: HomePull[] | undefined;
  onSelectPull: (pull: HomePull) => void;
  onRefresh?: () => void;
  children?: ReactNode;
  activityError?: string;
  pullsError?: string;
  busy?: boolean;
  pullControls?: ReactNode;
  expandedPull?: string | undefined;
  renderPullDetail?: (pull: HomePull) => ReactNode;
}) {
  const gt = useGT();
  const events: Record<string, string> = {
    queued: gt`Added to the queue`,
    claimed: gt`Took a review`,
    round_finished: gt`Finished a round`,
    fix_opened: gt`Opened a fix`,
    fix_applied: gt`Applied a fix`,
    finished: gt`Finished a review`,
    failed: gt`Review failed`,
  };
  const actions = {
    start: gt`Start review`,
    configure: gt`Configure review`,
    resume: gt`Resume review`,
    view: gt`View on GitHub`,
    busy: gt`In council`,
  };
  const metrics = [
    {
      label: gt`Pending`,
      value: summary?.pending,
      Icon: CircleDot,
      style: "text-amber-600 dark:text-amber-400",
    },
    {
      label: gt`In council`,
      value: summary?.active,
      Icon: Layers3,
      style: "text-blue-600 dark:text-blue-400",
    },
    {
      label: gt`Fixes`,
      value: summary?.fixes,
      Icon: CheckCheck,
      style: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: gt`Merged without review`,
      value: summary?.merged_unreviewed,
      Icon: GitMerge,
      style: "text-violet-600 dark:text-violet-400",
    },
  ];
  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">
          <T>Review queue</T>
        </h1>
        {onRefresh && (
          <Button variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw />
            <T>Refresh</T>
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {metrics.map(({ label, value, Icon, style }) => (
          <div key={label} className="rounded-lg border border-border bg-card px-4 py-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Icon size={14} className={style} />
              {label}
            </dt>
            <dd className="mt-2 text-2xl font-semibold leading-tight tabular-nums">
              {value ?? "—"}
            </dd>
          </div>
        ))}
      </dl>
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Activity size={16} className="text-muted-foreground" />
          <T>Recent activity</T>
        </h2>
        <div className="max-h-64 overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[540px] border-collapse text-left text-sm">
            <caption className="sr-only">
              <T>Recent activity</T>
            </caption>
            <thead className="sticky top-0 z-10 bg-muted text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2">
                  <T>Person</T>
                </th>
                <th scope="col" className="px-3 py-2">
                  <T>Event</T>
                </th>
                <th scope="col" className="px-3 py-2">
                  <T>Pull request</T>
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  <T>Time</T>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {activity?.map((item) => (
                <tr key={item.id}>
                  <td className="max-w-44 px-4 py-2">
                    <GitHubIdentity login={item.actorLogin} id={item.actorId} />
                  </td>
                  <td className="px-3 py-2">
                    {item.fixUrl?.startsWith("https://github.com/") ? (
                      <a
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                        href={item.fixUrl}
                      >
                        {events[item.kind] || item.kind}
                        <ArrowUpRight className="ml-1 inline size-3" />
                      </a>
                    ) : (
                      events[item.kind] || item.kind || "—"
                    )}
                    {item.round ? ` · ${item.round}` : ""}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {githubPullUrl(item.repository, item.prNumber) ? (
                      <a
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                        href={githubPullUrl(item.repository, item.prNumber)}
                      >
                        {item.repository} #{item.prNumber}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <EventTime value={item.occurredAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!activity?.length && (
            <p
              className="p-4 text-sm text-muted-foreground"
              role={activityError ? "alert" : "status"}
            >
              {activityError || (activity ? gt`No activity yet.` : gt`Loading…`)}
            </p>
          )}
        </div>
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <GitPullRequest size={16} className="text-muted-foreground" />
            <T>Recent pull requests</T>
          </h2>
          {pullControls}
        </div>
        <div className="divide-y divide-border rounded-lg border border-border">
          {pulls?.map((pr) => {
            const id = `${pr.repository.toLowerCase()}#${pr.number}`;
            const url = githubPullUrl(pr.repository, pr.number);
            const mode = pr.action || "start";
            return (
              <article key={id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-40 flex-1">
                    <h3 className="font-medium">
                      <a href={url} target="_blank" rel="noreferrer" className="hover:underline">
                        {pr.title || `${pr.repository} #${pr.number}`}
                      </a>
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        {pr.repository} #{pr.number}
                      </span>
                      <span aria-hidden="true">·</span>
                      <GitHubIdentity login={pr.authorLogin} id={pr.authorId} />
                      {pr.updatedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <EventTime value={pr.updatedAt} />
                        </>
                      )}
                    </div>
                  </div>
                  <PrState state={pr.state} />
                  {mode === "view" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      render={<a href={url} rel="noreferrer" target="_blank" />}
                    >
                      {actions.view}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || mode === "busy"}
                      onClick={() => onSelectPull(pr)}
                    >
                      {actions[mode]}
                    </Button>
                  )}
                </div>
                {expandedPull === id && renderPullDetail?.(pr)}
              </article>
            );
          })}
          {!pulls?.length && (
            <p className="p-4 text-sm text-muted-foreground" role={pullsError ? "alert" : "status"}>
              {pullsError || (pulls ? gt`No pull requests found.` : gt`Loading pull requests…`)}
            </p>
          )}
        </div>
      </section>
      {children}
    </section>
  );
}
