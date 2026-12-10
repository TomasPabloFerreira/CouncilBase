import { bindReview, listReviews } from "./reviewTools.ts";
import { uuid, type CouncilSession } from "./session.ts";

const protocol = "2025-11-25";
const uuidField = { type: "string", format: "uuid" };
const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const tools = [
  {
    name: "list_reviews",
    description:
      "List review queue metadata for an organization available to the signed-in developer.",
    inputSchema: schema({ organization_id: uuidField, page: { type: "integer", minimum: 1 } }, [
      "organization_id",
    ]),
  },
  {
    name: "take_review",
    description:
      "Claim a review using the local developer’s GitHub identity and council configuration.",
    inputSchema: schema(
      {
        organization_id: uuidField,
        review_id: uuidField,
        config: schema(
          {
            models: {
              type: "array",
              minItems: 1,
              maxItems: 3,
              uniqueItems: true,
              items: { type: "string" },
            },
            fix_mode: { enum: ["new_pr", "same_pr", "none"] },
            min_rounds: { type: "integer", minimum: 1, maximum: 20 },
            max_rounds: { type: "integer", minimum: 1, maximum: 20 },
            effort: { enum: ["medium", "high"] },
            tolerance: { enum: ["low", "medium", "high"] },
          },
          [],
        ),
      },
      ["organization_id", "review_id", "config"],
    ),
  },
];

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function queueMcp(session: CouncilSession, bearer: string, input: unknown) {
  const request = object(input) ? input : {};
  const id = typeof request.id === "string" || typeof request.id === "number" ? request.id : null;
  const ok = (result: unknown) => ({ status: 200, data: { jsonrpc: "2.0", id, result } });
  const fail = (code: number, message: string) => ({
    status: 400,
    data: { jsonrpc: "2.0", id, error: { code, message } },
  });
  if (request.jsonrpc !== "2.0" || typeof request.method !== "string")
    return fail(-32600, "Invalid MCP request.");
  if (id === null) {
    if (request.id === undefined && request.method.startsWith("notifications/"))
      return { status: 202, data: null };
    return fail(-32600, "A request ID is required.");
  }
  const params = object(request.params) ? request.params : {};
  switch (request.method) {
    case "initialize":
      return ok({
        protocolVersion:
          params.protocolVersion === "2025-06-18" ? params.protocolVersion : protocol,
        capabilities: { tools: {} },
        serverInfo: { name: "councilbase-queue", version: "1" },
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools });
    case "tools/call":
      break;
    default:
      return fail(-32601, "Unknown MCP method.");
  }
  if (!tools.some((tool) => tool.name === params.name)) return fail(-32602, "Unknown queue tool.");
  const args = object(params.arguments) ? params.arguments : {};
  if (typeof args.organization_id !== "string" || !uuid.test(args.organization_id))
    return fail(-32602, "Invalid organization.");
  try {
    let result;
    if (params.name === "list_reviews") {
      const page = args.page ?? 1;
      if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 1_000_000)
        return fail(-32602, "Invalid page.");
      result = await listReviews(session, args.organization_id, page);
    } else {
      if (typeof args.review_id !== "string" || !uuid.test(args.review_id) || !object(args.config))
        return fail(-32602, "Invalid review or council configuration.");
      result = await bindReview(session, bearer, args.review_id, args.organization_id, args.config);
    }
    return ok({ content: [{ type: "text", text: JSON.stringify(result) }] });
  } catch (error) {
    return ok({
      isError: true,
      content: [
        { type: "text", text: error instanceof Error ? error.message : "Queue operation failed." },
      ],
    });
  }
}
