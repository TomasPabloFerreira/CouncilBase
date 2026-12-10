export interface CouncilReview {
  id: string;
  repository: string;
  pr_number: number;
  head_sha: string;
  fix_mode: "review_only" | "same_pr" | "new_pr";
  status: "running" | "publishing";
  round_count: number;
  min_rounds: number;
  max_rounds: number;
  review_rounds: ReadonlyArray<{ round_number: number; report: unknown; consensus: boolean }>;
}

export function runCouncil(options: {
  review: CouncilReview;
  lease: string;
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  github: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
}): Promise<{ status: "completed"; result: unknown } | { status: "exhausted" }>;
