import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { GitPullRequest, Github, Layers3, LogOut, Users } from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  bridge,
  database,
  message,
  rpc,
  supabase,
  useAction,
  useRecords,
  type Member,
  type Organization,
} from "./client";
import { PullRequests, ReviewQueue } from "./Reviews";

import { Notice } from "./Notice";

export function CouncilBase() {
  const [session, setSession] = useState<Session | null | undefined>();
  const [authError, setAuthError] = useState("");
  const action = useAction();
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    void supabase.auth
      .getSession()
      .then(({ error }) => {
        if (error) setAuthError(error.message);
      })
      .catch((err: unknown) => setAuthError(message(err)));
    return () => data.subscription.unsubscribe();
  }, []);
  return (
    <main className="h-dvh overflow-auto bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 md:px-10">
          <div className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <img alt="" src="/councilbase.svg" width="29" height="29" />
            CouncilBase
          </div>
          {session && (
            <Button
              variant="ghost-muted"
              onClick={() =>
                void action.run(async () => {
                  const { error } = await database().auth.signOut({
                    scope: "local",
                  });
                  if (error) throw error;
                })
              }
            >
              <LogOut />
              <T>Sign out</T>
            </Button>
          )}
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-5 py-8 md:px-10 md:py-12">
        <Notice>{authError || action.error}</Notice>
        {session ? (
          <Workspace key={session.user.id} userId={session.user.id} />
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight">
              <T>Pull requests</T>
            </h1>
            <section className="mt-8 rounded-xl border border-border p-8 text-center md:py-16">
              <GitPullRequest className="mx-auto mb-4 size-8 text-emerald-600" />
              <h2 className="text-lg font-semibold">
                <T>Team reviews</T>
              </h2>
              <p className="mx-auto mb-5 mt-2 max-w-md text-sm text-muted-foreground">
                <T>Connect your GitHub account to review pull requests with your team.</T>
              </p>
              {!supabase ? (
                <Notice>
                  <T>The server needs a Supabase publishable key to enable sign-in.</T>
                </Notice>
              ) : session === undefined ? (
                <p role="status">
                  <T>Loading account…</T>
                </p>
              ) : (
                <Button
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      const { error } = await database().auth.signInWithOAuth({
                        provider: "github",
                        options: {
                          redirectTo: new URL("/", window.location.href).href,
                        },
                      });
                      if (error) throw error;
                    })
                  }
                >
                  <Github />
                  <T>Continue with GitHub</T>
                </Button>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Workspace({ userId }: { userId: string }) {
  const gt = useGT();
  const [selected, select] = useState("");
  const [view, setView] = useState<"pulls" | "queue" | "access">("pulls");
  const [creating, setCreating] = useState(false);
  const action = useAction();
  const load = useCallback(async (signal: AbortSignal) => {
    const { data, error } = await database()
      .from("organizations")
      .select("id,name,owner_id")
      .order("name")
      .abortSignal(signal);
    if (error) throw error;
    return data as Organization[];
  }, []);
  const orgs = useRecords(load);
  const org = orgs.result?.find((o) => o.id === selected) ?? orgs.result?.[0];
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {org && (
          <label className="flex items-center gap-2 text-sm">
            <Layers3 size={16} />
            <select
              aria-label={gt`Organization`}
              value={org.id}
              onChange={(e) => {
                select(e.target.value);
                setView("pulls");
              }}
            >
              {orgs.result?.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {org && (
          <Button variant="ghost-muted" size="sm" onClick={() => setCreating(!creating)}>
            {creating ? gt`Cancel` : gt`New organization`}
          </Button>
        )}
      </div>
      {((orgs.result && !org) || creating) && (
        <form
          className="my-4 flex max-w-md items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get("name")).trim();
            void action.run(async () => {
              const id = await rpc<string>("create_organization", {
                p_name: name,
              });
              select(id);
              orgs.refresh();
              setCreating(false);
            });
          }}
        >
          <label className="grow text-sm">
            <T>Organization name</T>
            <Input name="name" required maxLength={80} />
          </label>
          <Button type="submit" disabled={action.busy}>
            <T>Create organization</T>
          </Button>
        </form>
      )}
      <Notice>{orgs.error || action.error}</Notice>
      {!orgs.result && !orgs.error && (
        <p role="status">
          <T>Loading organizations…</T>
        </p>
      )}
      {org && (
        <div key={org.id}>
          <nav className="my-6 flex flex-wrap items-center gap-2 border-b border-border pb-4">
            <Button
              variant={view === "pulls" ? "secondary" : "ghost-muted"}
              onClick={() => setView("pulls")}
            >
              <GitPullRequest />
              <T>Pull requests</T>
            </Button>
            <Button
              variant={view === "queue" ? "secondary" : "ghost-muted"}
              onClick={() => setView("queue")}
            >
              <Layers3 />
              <T>Review queue</T>
            </Button>
            {org.owner_id === userId && (
              <Button
                variant={view === "access" ? "secondary" : "ghost-muted"}
                onClick={() => setView("access")}
              >
                <Users />
                <T>Team access</T>
              </Button>
            )}
          </nav>
          {view === "queue" ? (
            <ReviewQueue org={org.id} />
          ) : view === "access" && org.owner_id === userId ? (
            <TeamAccess org={org.id} />
          ) : (
            <PullRequests org={org.id} onQueued={() => setView("queue")} />
          )}
        </div>
      )}
    </>
  );
}

function TeamAccess({ org }: { org: string }) {
  const action = useAction();
  const [login, setLogin] = useState("");
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { data, error } = await database()
        .from("organization_members")
        .select("github_id,github_login")
        .eq("organization_id", org)
        .order("github_login")
        .abortSignal(signal);
      if (error) throw error;
      return data as Member[];
    },
    [org],
  );
  const members = useRecords(load);
  return (
    <section className="max-w-xl">
      <h1 className="text-3xl font-semibold tracking-tight">
        <T>Team access</T>
      </h1>
      <form
        className="my-5 flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            const user = await bridge<{ id: number; login: string }>(
              `user?${new URLSearchParams({ org, login: login.trim().replace(/^@/, "") })}`,
            );
            await rpc("grant_review_access", {
              p_organization_id: org,
              p_github_id: String(user.id),
              p_github_login: user.login,
            });
            setLogin("");
            members.refresh();
          });
        }}
      >
        <label className="grow text-sm">
          <T>GitHub username</T>
          <Input value={login} onChange={(e) => setLogin(e.target.value)} required />
        </label>
        <Button type="submit" disabled={action.busy}>
          <T>Grant access</T>
        </Button>
      </form>
      <Notice>{members.error || action.error}</Notice>
      {members.result?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          <T>Only the organization owner has access.</T>
        </p>
      )}
      {members.result?.map((member) => (
        <div
          key={member.github_id}
          className="flex items-center justify-between border-b border-border py-3"
        >
          <span>@{member.github_login}</span>
          <Button
            variant="destructive-outline"
            size="sm"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await rpc("revoke_review_access", {
                  p_organization_id: org,
                  p_github_id: member.github_id,
                });
                members.refresh();
              })
            }
          >
            <T>Revoke access</T>
          </Button>
        </div>
      ))}
    </section>
  );
}
