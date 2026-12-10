import { expect, it } from "vitest";
import { formatCouncilTable } from "./reviewTools.ts";

it("publishes only the participating models and keeps an explicit zero distinct from no score", () => {
  const table = formatCouncilTable([
    { round_number: 1, scores: { "codex/model-b": 0, "claude/model-a": null } },
    { round_number: 2, scores: { "claude/model-a": 8.5 } },
  ]);

  expect(table.split("\n")).toEqual([
    "| Round | Model | Score |",
    "| --- | --- | --- |",
    "| 1 | claude/model-a | no score |",
    "| 1 | codex/model-b | 0 |",
    "| 2 | claude/model-a | 8.5 |",
  ]);
});
