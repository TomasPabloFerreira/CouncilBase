import { rpc, type PullRequest } from "./client";

export function proposePull(org: string, repository: string, pr: PullRequest) {
  return rpc<string>("propose_review", {
    p_organization_id: org,
    p_repository: repository,
    p_pr_number: pr.number,
    p_head_sha: pr.headRefOid,
    p_pr_title: pr.title,
    p_pr_url: pr.url,
    p_pr_author: pr.author?.login ?? null,
    p_pr_state: pr.state,
  });
}
