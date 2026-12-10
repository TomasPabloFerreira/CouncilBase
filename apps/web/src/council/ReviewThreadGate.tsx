import { useCallback, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { usePrimaryEnvironmentId } from "../state/environments";
import { bridge, database, useRecords } from "./client";
import { Notice } from "./Notice";
import { useCouncilAccount } from "./Session";

export function ReviewThreadGate({
  thread,
  children,
}: {
  thread: ScopedThreadRef;
  children: ReactNode;
}) {
  const { userId, accessToken } = useCouncilAccount();
  const localEnvironment = usePrimaryEnvironmentId();
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!accessToken || thread.environmentId !== localEnvironment) return false;
      const { data, error } = await database()
        .from("reviews")
        .select("claimed_by,status")
        .eq("id", thread.threadId)
        .eq("claimed_by", userId)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw error;
      if (!data) return false;
      if (data.status === "running" || data.status === "publishing")
        await bridge("thread?reviewId=" + encodeURIComponent(thread.threadId), undefined, signal);
      return true;
    },
    [accessToken, localEnvironment, thread.threadId, thread.environmentId, userId],
  );
  const access = useRecords(load, 4 * 60_000);
  if (access.result && !access.error) return children;
  return (
    <SidebarInset className="grid h-dvh place-items-center">
      <div className="space-y-3 p-5 text-center">
        <Notice>{access.error}</Notice>
        {access.result === undefined && !access.error ? (
          <p role="status">
            <T>Loading reviews…</T>
          </p>
        ) : (
          <>
            <p>
              <T>No reviews in this view.</T>
            </p>
            <Button variant="outline" onClick={access.refresh}>
              <T>Refresh</T>
            </Button>
            <Button render={<Link to="/" />}>
              <T>Review queue</T>
            </Button>
          </>
        )}
      </div>
    </SidebarInset>
  );
}
