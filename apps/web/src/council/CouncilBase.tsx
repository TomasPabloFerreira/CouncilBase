import { useCallback, useState } from "react";
import { GitPullRequest, Layers3, LogOut, Users } from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import {
  bridge,
  database,
  rpc,
  useAction,
  useRecords,
  type Member,
  type Organization,
} from "./client";
import { ProposeReview, ReviewQueue } from "./Reviews";
import { Notice } from "./Notice";

export function CouncilBase() {
  return (
    <SidebarInset className="h-dvh min-w-0 overflow-auto">
      <WorkspacePageHeader electron={isElectron} />
      <div className="mx-auto w-full max-w-6xl px-5 py-5 lg:px-8">
        <Workspace />
      </div>
    </SidebarInset>
  );
}

function Workspace() {
  const gt = useGT();
  const [selected, select] = useState("");
  const [view, setView] = useState<"pulls" | "queue" | "access">("queue");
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
  const organizationId = org?.id;
  const roleLoad = useCallback(async () => {
    if (!organizationId) return null;
    const value = await rpc<string | null>("organization_role", {
      p_organization_id: organizationId,
    });
    return { organizationId, value };
  }, [organizationId]);
  const role = useRecords(roleLoad, 30000);
  const isAdmin = role.result?.organizationId === organizationId && role.result?.value === "admin";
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
                setView("queue");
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
        <div className="ml-auto">
          <Button
            variant="ghost-muted"
            size="sm"
            onClick={() =>
              void action.run(async () => {
                const { error } = await database().auth.signOut({ scope: "local" });
                if (error) throw error;
              })
            }
          >
            <LogOut />
            <T>Sign out</T>
          </Button>
        </div>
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
      <Notice>{orgs.error || role.error || action.error}</Notice>
      {!orgs.result && !orgs.error && (
        <p role="status">
          <T>Loading organizations…</T>
        </p>
      )}
      {org && (
        <div key={org.id}>
          <nav className="my-6 flex flex-wrap items-center gap-2 border-b border-border pb-4">
            <Button
              variant={view === "queue" ? "secondary" : "ghost-muted"}
              onClick={() => setView("queue")}
            >
              <Layers3 />
              <T>Review queue</T>
            </Button>
            <Button
              variant={view === "pulls" ? "secondary" : "ghost-muted"}
              onClick={() => setView("pulls")}
            >
              <GitPullRequest />
              <T>Propose a pull request</T>
            </Button>
            {isAdmin && (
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
          ) : view === "access" && isAdmin ? (
            <TeamAccess org={org.id} />
          ) : (
            <ProposeReview org={org.id} onQueued={() => setView("queue")} />
          )}
        </div>
      )}
    </>
  );
}

function TeamAccess({ org }: { org: string }) {
  const gt = useGT();
  const action = useAction();
  const [login, setLogin] = useState("");
  const [role, setRole] = useState("member");
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { data, error } = await database()
        .from("organization_members")
        .select("github_id,github_login,role")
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
              p_role: role,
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
        <label className="grid gap-1 text-sm">
          <T>Role</T>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="member">{gt`Member`}</option>
            <option value="admin">{gt`Admin`}</option>
          </select>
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
          <div>
            <span>@{member.github_login}</span>
            <small className="ml-2 text-muted-foreground">{member.github_id}</small>
          </div>
          <select
            aria-label={member.github_login}
            value={member.role}
            disabled={action.busy}
            onChange={(e) => {
              const role = e.target.value;
              void action.run(async () => {
                await rpc("grant_review_access", {
                  p_organization_id: org,
                  p_github_id: member.github_id,
                  p_github_login: member.github_login,
                  p_role: role,
                });
                members.refresh();
              });
            }}
          >
            <option value="member">{gt`Member`}</option>
            <option value="admin">{gt`Admin`}</option>
          </select>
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
      {members.result && (
        <details className="mt-5">
          <summary className="cursor-pointer font-mono text-sm">.councilbase.json</summary>
          <pre className="mt-2 overflow-auto rounded-lg bg-muted p-3 text-xs">
            {JSON.stringify({ organization_id: org, members: members.result }, null, 2)}
          </pre>
        </details>
      )}
    </section>
  );
}
