import { useCallback, useState } from "react";
import { ArrowUpRight, GitPullRequest } from "lucide-react";
import { T } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Notice } from "./Notice";
import { bridge, rpc, useAction, useRecords, type PullRequest } from "./client";

export { ReviewQueue } from "./ReviewQueue";

export function ProposeReview({ org, onQueued }: { org: string; onQueued: () => void }) {
  const storageKey = `councilbase:repository:${org}`;
  const [repo, setRepo] = useState(() => localStorage.getItem(storageKey) || "");
  const [input, setInput] = useState(repo);
  const [number, setNumber] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">
        <T>Propose a pull request</T>
      </h1>
      <form
        className="my-6 flex max-w-xl items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const url = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(
            input.trim(),
          );
          const repository = url?.[1] ?? input.trim();
          setNumber(url?.[2] ?? "");
          setRepo(repository);
          setPage(1);
          localStorage.setItem(storageKey, repository);
          setRevision((v) => v + 1);
        }}
      >
        <label className="grow space-y-2 text-sm font-medium">
          <T>Repository or pull request URL</T>
          <Input
            font="mono"
            name="repository"
            required
            value={input}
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
          number={number}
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
  number,
  page,
  setPage,
  org,
  repo,
  onQueued,
}: {
  org: string;
  repo: string;
  number: string;
  page: number;
  setPage: (page: number) => void;
  onQueued: () => void;
}) {
  const action = useAction();
  const load = useCallback(
    async (signal: AbortSignal) =>
      number
        ? [
            await bridge<PullRequest>(
              `pull?${new URLSearchParams({ repo, org, number })}`,
              undefined,
              signal,
            ),
          ]
        : bridge<PullRequest[]>(
            `pulls?${new URLSearchParams({ repo, org, page: String(page) })}`,
            undefined,
            signal,
          ),
    [repo, org, page, number],
  );
  const pulls = useRecords(load);
  return (
    <div>
      <Notice>{pulls.error || action.error}</Notice>
      {!pulls.result && !pulls.error && (
        <p role="status">
          <T>Loading pull requests…</T>
        </p>
      )}
      {page === 1 && pulls.result?.length === 0 && (
        <p className="rounded-lg border border-border p-6 text-muted-foreground">
          <T>No pull requests found.</T>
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
                  #{pr.number} · {pr.state} · {pr.author?.login ?? "GitHub"} ·{" "}
                  <code>{pr.headRefOid.slice(0, 7)}</code>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await rpc("propose_review", {
                      p_organization_id: org,
                      p_repository: repo,
                      p_pr_number: pr.number,
                      p_head_sha: pr.headRefOid,
                      p_pr_title: pr.title,
                      p_pr_url: pr.url,
                      p_pr_author: pr.author?.login ?? null,
                      p_pr_state: pr.state,
                    });
                    onQueued();
                  })
                }
              >
                <T>Add to queue</T>
              </Button>
            </div>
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
