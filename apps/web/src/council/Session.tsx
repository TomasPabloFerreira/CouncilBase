import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { CheckCircle2, Circle, Github } from "lucide-react";
import { T } from "gt-react";
import { Button } from "../components/ui/button";
import { bridge, database, message, useAction } from "./client";
import { Notice } from "./Notice";

interface GhStatus {
  ready: boolean;
  installed: boolean;
  authenticated: boolean;
  matches: boolean;
  login?: string;
  error?: string;
}
const account = createContext<{
  userId: string;
  accessToken: string;
  checkGh: () => Promise<boolean>;
} | null>(null);
export function useCouncilAccount() {
  const value = useContext(account);
  if (!value) throw new Error("GitHub login required.");
  return value;
}

export function CouncilSessionGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>();
  const [error, setError] = useState("");
  const action = useAction();
  useEffect(() => {
    const subscription = database().auth.onAuthStateChange((_event, next) => setSession(next));
    void database()
      .auth.getSession()
      .then(({ error: problem }) => {
        if (problem) setError(problem.message);
      })
      .catch((problem: unknown) => setError(message(problem)));
    return () => subscription.data.subscription.unsubscribe();
  }, []);
  if (session)
    return (
      <DeviceGate key={session.user.id} userId={session.user.id} accessToken={session.access_token}>
        {children}
      </DeviceGate>
    );
  return (
    <section className="grid h-dvh place-items-center overflow-auto bg-background p-5 text-foreground">
      <div className="w-full max-w-md rounded-xl border border-border p-8">
        <div className="mb-8 flex items-center gap-2 font-semibold">
          <img alt="" width={26} height={26} src="/councilbase.svg" />
          CouncilBase
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">
          <T>Review queue</T>
        </h1>
        <p className="mb-6 mt-2 text-sm text-muted-foreground">
          <T>Connect your GitHub account to review pull requests with your team.</T>
        </p>
        <Notice>{error || action.error}</Notice>
        {session === undefined ? (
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
                  options: { redirectTo: new URL("/", location.href).href },
                });
                if (error) throw error;
              })
            }
          >
            <Github />
            <T>Continue with GitHub</T>
          </Button>
        )}
      </div>
    </section>
  );
}

function DeviceGate({
  userId,
  accessToken,
  children,
}: {
  userId: string;
  accessToken: string;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<GhStatus>();
  const [error, setError] = useState("");
  const action = useAction();
  const checkGh = useCallback(async () => {
    try {
      const next = await bridge<GhStatus>("gh");
      setStatus(next);
      setError("");
      return next.ready;
    } catch (failure) {
      setError(message(failure));
      setStatus(undefined);
      return false;
    }
  }, []);
  useEffect(() => {
    void checkGh();
  }, [checkGh]);
  if (status?.ready)
    return <account.Provider value={{ userId, accessToken, checkGh }}>{children}</account.Provider>;
  const steps = [
    { ok: status?.installed, title: <T>GitHub CLI installed</T> },
    { ok: status?.authenticated, title: <T>GitHub CLI authenticated</T> },
    { ok: status?.matches, title: <T>CLI account matches your GitHub sign-in</T> },
  ];
  return (
    <main className="grid h-dvh place-items-center overflow-auto bg-background p-5 text-foreground">
      <div className="w-full max-w-md rounded-xl border border-border p-8">
        <h1 className="text-2xl font-semibold">
          <T>GitHub connection</T>
        </h1>
        {status?.login && <p className="mt-2 text-sm text-muted-foreground">@{status.login}</p>}
        <ul className="my-5 space-y-3">
          {steps.map((step, i) => (
            <li key={i} className="flex items-center gap-3 text-sm">
              {step.ok ? (
                <CheckCircle2 aria-label="OK" className="size-4 text-emerald-600" />
              ) : (
                <Circle className="size-4 text-muted-foreground" />
              )}
              {step.title}
            </li>
          ))}
        </ul>
        <Notice>{error || status?.error || action.error}</Notice>
        <div className="flex gap-2">
          <Button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await checkGh();
              })
            }
          >
            <T>Check again</T>
          </Button>
          <Button
            variant="ghost"
            onClick={() =>
              void action.run(async () => {
                const { error } = await database().auth.signOut({ scope: "local" });
                if (error) throw error;
              })
            }
          >
            <T>Sign out</T>
          </Button>
        </div>
      </div>
    </main>
  );
}
