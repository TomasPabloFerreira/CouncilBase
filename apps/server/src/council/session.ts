import { councilProject } from "../../../../tools/council-project.ts";
import { github } from "./github.ts";

const project = process.env.SUPABASE_URL ?? councilProject.url;
const key =
  process.env.SUPABASE_ANON_KEY ??
  process.env.VITE_SUPABASE_ANON_KEY ??
  councilProject.publishableKey;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class RequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Identity {
  provider: string;
  id?: string;
  identity_data?: { sub?: string };
}

export async function sessionFor(authorization: string | undefined) {
  if (!authorization?.startsWith("Bearer "))
    throw new RequestError(401, "GitHub sign-in required.");
  const headers = { authorization, apikey: key, "content-type": "application/json" };
  async function api(endpoint: string, data?: unknown) {
    const response = await fetch(project + endpoint, {
      method: data === undefined ? "GET" : "POST",
      headers,
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = "Supabase request failed.";
      try {
        message = JSON.parse(text).message ?? message;
      } catch {}
      throw new RequestError(response.status, message);
    }
    return text ? JSON.parse(text) : null;
  }
  const user = await api("/auth/v1/user");
  const identity = (user.identities as Identity[] | undefined)?.find(
    (item) => item.provider === "github",
  );
  if (!identity) throw new RequestError(403, "A GitHub identity is required.");
  const gh = await github("gh_status", {});
  const matches =
    !!gh.authenticated &&
    [identity.id, identity.identity_data?.sub].some(
      (id) => id !== undefined && String(id) === String(gh.id),
    );
  const ready = !!gh.installed && !!gh.authenticated && matches;
  const checklist = {
    installed: !!gh.installed,
    authenticated: !!gh.authenticated,
    matches,
    ready,
    login: gh.login,
    ...(!ready && {
      error: !gh.installed
        ? "GitHub CLI is unavailable."
        : !gh.authenticated
          ? "GitHub CLI authentication is unavailable."
          : "The local gh account must match the signed-in GitHub account.",
    }),
  };
  return {
    userId: String(user.id),
    api,
    checklist,
    rpc: (name: string, data: unknown) => api("/rest/v1/rpc/" + name, data),
  };
}

export type CouncilSession = Awaited<ReturnType<typeof sessionFor>>;
