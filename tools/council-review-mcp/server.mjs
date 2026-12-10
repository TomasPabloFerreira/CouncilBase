import { createInterface } from "node:readline";
import { callTool, toolDefinitions } from "./github.mjs";

const latestVersion = "2025-11-25";
const supportedVersions = ["2024-11-05", "2025-03-26", "2025-06-18", latestVersion];

function write(response) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...response }) + "\n");
}

async function handle(line) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return write({ id: null, error: { code: -32700, message: "Invalid JSON" } });
  }
  if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return write({ id: request?.id ?? null, error: { code: -32600, message: "Invalid request" } });
  }
  const { id, method, params } = request;
  if (id === undefined) return;
  switch (method) {
    case "initialize":
      return write({ id, result: {
        protocolVersion: supportedVersions.includes(params?.protocolVersion) ? params.protocolVersion : latestVersion,
        capabilities: { tools: {} }, serverInfo: { name: "councilbase-github", version: "0.1.0" },
      } });
    case "ping":
      return write({ id, result: {} });
    case "tools/list":
      return write({ id, result: { tools: toolDefinitions } });
    case "tools/call":
      if (!toolDefinitions.some(tool => tool.name === params?.name)) {
        return write({ id, error: { code: -32602, message: "Unknown tool" } });
      }
      try {
        const result = await callTool(params.name, params.arguments ?? {});
        return write({ id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
      } catch (failure) {
        return write({ id, result: { isError: true, content: [{ type: "text", text: failure.message }] } });
      }
    default:
      return write({ id, error: { code: -32601, message: "Unknown method" } });
  }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (line.trim()) await handle(line);
}
