import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

function entrypoint() {
  for (const start of [process.cwd(), dirname(fileURLToPath(import.meta.url))]) {
    let dir = start;
    for (;;) {
      const file = join(dir, "tools/council-review-mcp/server.mjs");
      if (existsSync(file)) return file;
      if (dirname(dir) === dir) break;
      dir = dirname(dir);
    }
  }
  throw new Error("CouncilBase GitHub MCP is missing from this checkout.");
}

export async function github(name: string, args: Record<string, unknown>) {
  const child = spawn(process.execPath, [entrypoint()], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const stream = createInterface({ input: child.stdout });
  const lines = stream[Symbol.asyncIterator]();
  child.on("error", () => stream.close());
  child.stdin.on("error", () => stream.close());
  const timer = setTimeout(() => child.kill(), 180_000);
  const send = (message: object) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  async function response() {
    const line = await lines.next();
    if (line.done) throw new Error("GitHub MCP disconnected.");
    const packet = JSON.parse(line.value);
    if (packet.error) throw new Error(packet.error.message);
    return packet.result;
  }
  try {
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "CouncilBase", version: "1" },
      },
    });
    await response();
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name, arguments: args } });
    const result = await response();
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    stream.close();
    child.kill();
  }
}
