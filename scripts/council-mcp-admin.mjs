import { spawn } from "node:child_process";
import * as Effect from "effect/Effect";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { adminUrl, readLocalProject } from "./lib/council-project.mjs";

async function run() {
  const [client, action, ...extra] = process.argv.slice(2);
  if (
    !["codex", "claude"].includes(client) ||
    extra.length ||
    (action && !(client === "codex" && action === "--login"))
  ) {
    throw new Error("Usage: pnpm mcp:admin claude | pnpm mcp:admin codex [--login]");
  }
  const project = await readLocalProject();
  if (!project)
    throw new Error(
      "The administration client requires a project selected with pnpm setup:project.",
    );
  const url = adminUrl(project.projectRef);
  const args =
    client === "claude"
      ? [
          "--strict-mcp-config",
          "--mcp-config",
          JSON.stringify({ mcpServers: { supabase: { type: "http", url } } }),
        ]
      : [
          "-c",
          "mcp_servers={supabase={url=" + JSON.stringify(url) + "}}",
          ...(action ? ["mcp", "login", "supabase"] : []),
        ];
  const resolved = await Effect.runPromise(
    resolveSpawnCommand(client, args, { bypassNpmShim: true }),
  );
  console.log("Supabase administration project " + project.projectRef);
  const child = spawn(resolved.command, resolved.args, { stdio: "inherit", shell: resolved.shell });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

try {
  process.exitCode = await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
