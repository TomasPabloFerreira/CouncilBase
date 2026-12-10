export function pullHeadKey(repository: string, number: number, head: string) {
  return `${repository.toLowerCase()}#${number}@${(head || "").toLowerCase()}`;
}

export function recentPullAction(
  review:
    | { status: string; claimed_by: string | null; lease_expires_at: string | null }
    | undefined,
  userId: string,
  now: number,
): "start" | "configure" | "resume" | "busy" | "view" {
  if (!review) return "start";
  if (review.status === "queued") return "configure";
  if (review.status !== "running" && review.status !== "publishing") return "view";
  if (review.lease_expires_at && Date.parse(review.lease_expires_at) <= now) return "configure";
  return review.claimed_by === userId ? "resume" : "busy";
}
