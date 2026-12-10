import * as NodeURL from "node:url";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { projectUrl, readLocalProject } from "./lib/council-project.mjs";

const mode = process.argv[2] ?? "dev";
if (!["dev", "dev:web", "dev:server", "dev:desktop"].includes(mode))
  throw new Error("Unknown CouncilBase launch mode.");
const project = await readLocalProject();
if (project) {
  const url = projectUrl(project.projectRef);
  process.env.SUPABASE_URL = process.env.VITE_SUPABASE_URL = url;
  process.env.SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY = project.publishableKey;
  process.env.VITE_COUNCILBASE_AUTH_STORAGE_KEY = "councilbase-session-" + project.projectRef;
}
process.env.T3CODE_PORT_OFFSET = process.env.COUNCILBASE_PORT_OFFSET ?? "127";
process.env.COUNCILBASE_TELEMETRY_ENABLED = "false";
process.env.T3CODE_TELEMETRY_ENABLED = "false";
process.env.T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD = "false";
process.env.T3CODE_DEV_SEED = "false";
for (const key of Object.keys(process.env)) {
  if (/^(?:OTEL_EXPORTER_OTLP|T3CODE_(?:OTLP|RELAY_CLIENT_OTLP)|VITE_RELAY_OTLP)/.test(key))
    delete process.env[key];
}
process.argv.splice(
  1,
  process.argv.length - 1,
  NodeURL.fileURLToPath(new URL("./dev-runner.ts", import.meta.url)),
  mode,
  "--home-dir",
  NodePath.join(NodeOS.homedir(), ".councilbase", "t3"),
  ...process.argv.slice(3),
);
const { runDevRunnerCli } = await import("./dev-runner.ts");
runDevRunnerCli();
