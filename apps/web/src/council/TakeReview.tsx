import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { primaryServerProvidersAtom } from "../state/server";
import { queueMcp } from "./queueMcp";
import { useAction, type Review } from "./client";
import { openReviewThread } from "./openReviewThread";
import { useCouncilAccount } from "./Session";
import { subscriptionModels } from "./models";
import { Notice } from "./Notice";

export function TakeReview({
  org,
  review,
  onClaimed,
}: {
  org: string;
  review: Review;
  onClaimed: () => void;
}) {
  const gt = useGT();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const options = subscriptionModels(providers);
  const [chosen, choose] = useState<string[]>([]);
  const models = chosen.filter((model) => options.some((option) => option.key === model));
  const [mode, setMode] = useState("new_pr");
  const [min, setMin] = useState("2");
  const [max, setMax] = useState("10");
  const [effort, setEffort] = useState("medium");
  const [tolerance, setTolerance] = useState("medium");
  const action = useAction();
  const navigate = useNavigate();
  const { checkGh } = useCouncilAccount();
  const queued = review.status === "queued";
  return (
    <form
      className="mt-4 space-y-4 rounded-lg border border-border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          if (!(await checkGh())) return;
          const config = {
            models,
            fix_mode: mode,
            min_rounds: Number(min),
            max_rounds: Number(max),
            effort,
            tolerance,
          };
          await queueMcp("take_review", {
            organization_id: org,
            review_id: review.id,
            config: queued ? config : {},
          });
          try {
            const params = await openReviewThread(review.id);
            await navigate({ to: "/$environmentId/$threadId", params });
          } finally {
            onClaimed();
          }
        });
      }}
    >
      {queued && (
        <>
          <fieldset disabled={action.busy}>
            <legend className="mb-2 text-sm font-medium">
              <T>Council models</T> ({models.length}/3)
            </legend>
            {options.length ? (
              <div className="grid max-h-44 gap-1 overflow-auto sm:grid-cols-2">
                {options.map(({ key: value, label }) => (
                  <label key={value} className="flex items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      disabled={!models.includes(value) && models.length >= 3}
                      checked={models.includes(value)}
                      onChange={(e) =>
                        choose(
                          e.target.checked
                            ? [...models, value]
                            : models.filter((model) => model !== value),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            ) : (
              <Link className="text-sm underline" to="/settings/providers">
                <T>Connect a Codex or Claude subscription in provider settings</T>
              </Link>
            )}
          </fieldset>
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <T>Minimum rounds</T>
              <Input
                type="number"
                min={1}
                max={20}
                required
                value={min}
                onChange={(e) => setMin(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <T>Maximum rounds</T>
              <Input
                type="number"
                min={Number(min) || 1}
                max={20}
                required
                value={max}
                onChange={(e) => setMax(e.target.value)}
              />
            </label>
            <label className="grid gap-1">
              <T>Fix destination</T>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="new_pr">{gt`New pull request`}</option>
                <option
                  value="same_pr"
                  disabled={review.pr_state !== "open"}
                >{gt`Same pull request`}</option>
                <option value="none">{gt`Review only`}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <T>Effort</T>
              <select value={effort} onChange={(e) => setEffort(e.target.value)}>
                <option value="medium">{gt`Medium`}</option>
                <option value="high">{gt`High`}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <T>Score tolerance</T>
              <select value={tolerance} onChange={(e) => setTolerance(e.target.value)}>
                <option value="low">{gt`Low`} (0.5)</option>
                <option value="medium">{gt`Medium`} (1)</option>
                <option value="high">{gt`High`} (2)</option>
              </select>
            </label>
          </div>
        </>
      )}
      <Notice>{action.error}</Notice>
      <Button type="submit" disabled={action.busy || (queued && models.length === 0)}>
        <T>Open review thread</T>
      </Button>
    </form>
  );
}
