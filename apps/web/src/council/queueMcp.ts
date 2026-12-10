import { database } from "./client";

const protocol = "2025-11-25";

export async function queueMcp(
  name: "take_review" | "list_reviews",
  args: Record<string, unknown>,
) {
  const { data, error } = await database().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("Your GitHub session has expired.");
  const headers = {
    Authorization: "Bearer " + data.session.access_token,
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "MCP-Protocol-Version": protocol,
  };
  async function send(method: string, params: Record<string, unknown>, id?: number) {
    const response = await fetch("/api/council/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (response.status === 202 && id === undefined) return;
    const packet = await response.json().catch(() => null);
    if (!response.ok || packet?.error) {
      const message = typeof packet?.error === "string" ? packet.error : packet?.error?.message;
      throw new Error(message ?? "The review queue is unavailable.");
    }
    if (!packet || packet.id !== id || packet.jsonrpc !== "2.0")
      throw new Error("Unexpected response from the review queue.");
    return packet.result;
  }
  await send(
    "initialize",
    {
      protocolVersion: protocol,
      capabilities: {},
      clientInfo: { name: "CouncilBase", version: "1" },
    },
    1,
  );
  await send("notifications/initialized", {});
  const result = await send("tools/call", { name, arguments: args }, 2);
  const text = result?.content?.[0]?.text;
  if (typeof text !== "string" || result.isError)
    throw new Error(text ?? "The queue tool returned no result.");
  return JSON.parse(text) as unknown;
}
