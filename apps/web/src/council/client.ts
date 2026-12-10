import { councilProject } from "../../../../tools/council-project.ts";
import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";

const key = import.meta.env.VITE_SUPABASE_ANON_KEY || councilProject.publishableKey;
export const supabase = key
  ? createClient(import.meta.env.VITE_SUPABASE_URL || councilProject.url, key, {
      auth: {
        flowType: "pkce",
        storageKey: import.meta.env.VITE_COUNCILBASE_AUTH_STORAGE_KEY || "councilbase-session",
      },
    })
  : null;

export function database() {
  if (!supabase) throw new Error("CouncilBase needs a Supabase publishable key.");
  return supabase;
}

export interface Organization {
  id: string;
  name: string;
  owner_id: string;
}
export interface Member {
  github_id: string;
  github_login: string;
  role: "admin" | "member";
}
export interface PullRequest {
  number: number;
  title: string;
  url: string;
  headRefOid: string;
  author: { login: string; github_id: string | null; avatar_url: string | null } | null;
  state: "open" | "closed" | "merged";
}
export interface RecentPullRequest extends PullRequest {
  repository: string;
  createdAt: string;
  updatedAt: string;
}
export interface Review {
  id: string;
  repository: string;
  pr_number: number;
  lease_expires_at: string | null;
  pr_title: string;
  pr_state: string;
  pr_author: string | null;
  claimed_by: string | null;
  claimed_by_login: string | null;
  min_rounds: number;
  max_rounds: number;
  round_count: number;
  fix_mode: string;
  status: string;
  error: string | null;
  result: unknown;
  created_at: string;
}

export function message(error: unknown) {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

export async function bridge<T>(
  path: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const { data, error } = await database().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("Your GitHub session has expired.");
  const response = await fetch(`/api/council/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
    ...(signal && { signal }),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(
      problem?.error || problem?.message || `Review server returned HTTP ${response.status}.`,
    );
  }
  return response.status === 204 ? (undefined as T) : await response.json();
}

export async function rpc<T>(name: string, args: Record<string, unknown>) {
  const { data, error } = await database().rpc(name, args);
  if (error) throw error;
  return data as T;
}

export function useRecords<T>(load: (signal: AbortSignal) => Promise<T>, interval?: number) {
  const [result, setResult] = useState<T>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const value = await load(controller.signal);
        if (!controller.signal.aborted) {
          setResult(value);
          setError("");
        }
      } catch (problem) {
        if (!controller.signal.aborted) setError(message(problem));
      } finally {
        if (interval && !controller.signal.aborted) timeout = setTimeout(refresh, interval);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [load, version, interval]);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { result, error, refresh };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(message(problem));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}
