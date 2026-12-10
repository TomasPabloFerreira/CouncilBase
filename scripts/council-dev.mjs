import { homedir } from "node:os";
import { join } from "node:path";

const mode = process.argv[2] ?? "dev";
if (!["dev", "dev:web", "dev:server", "dev:desktop"].includes(mode))
  throw new Error("Unknown CouncilBase launch mode.");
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
  new URL("./dev-runner.ts", import.meta.url).pathname,
  mode,
  "--home-dir",
  join(homedir(), ".councilbase", "t3"),
  ...process.argv.slice(3),
);
await import("./dev-runner.ts");
