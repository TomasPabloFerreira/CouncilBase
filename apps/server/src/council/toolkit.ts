import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { homedir } from "node:os";
import { join } from "node:path";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as Access from "../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { callReviewTool } from "./reviewTools.ts";
import { prepareFix } from "./reviewWorkspace.ts";
import { reviewPanel } from "./panel.ts";

const id = { review_id: Schema.String };
const base = Schema.Struct(id);
const definition = <const Name extends string, Fields extends Schema.Struct.Fields>(
  name: Name,
  description: string,
  parameters: Schema.Struct<Fields>,
) =>
  Tool.make(name, {
    description,
    parameters,
    success: Schema.Unknown,
    failure: OrchestratorMcpFailure,
    dependencies: [
      McpInvocationContext.McpInvocationContext,
      ThreadManagementService,
      ProjectService,
    ],
  }).annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const CouncilToolkit = Toolkit.make(
  definition(
    "list_reviews",
    "List review queue metadata in the current CouncilBase organization.",
    base,
  ),
  definition("take_review", "Resume the review assigned to this CouncilBase thread.", base),
  definition(
    "review_context",
    "Read pinned PR evidence, selected models, effort and fix mode.",
    base,
  ),
  definition(
    "read_file",
    "Read a text file within the reviewed PR scope.",
    Schema.Struct({ ...id, path: Schema.String }),
  ),
  definition("prepare_fix", "Prepare the isolated Git worktree for editing a scoped fix.", base),
  definition(
    "review_panel",
    "Run available read-only subscription delegates on the pinned review or proposed fix.",
    Schema.Struct({ ...id, phase: Schema.Literals(["review", "critique"]) }),
  ),
  definition(
    "log_round",
    "Submit the returned critique scores. Follow the server's continue decision.",
    Schema.Struct({
      ...id,
      request_id: Schema.String,
      agree: Schema.Boolean,
      summary: Schema.optionalKey(Schema.String),
      scores: Schema.Array(
        Schema.Struct({ model: Schema.String, score: Schema.NullOr(Schema.Number) }),
      ),
    }),
  ),
  definition(
    "close_review",
    "Publish the final verdict or isolated fix and link it to the original PR.",
    base,
  ),
);

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
function invoke(
  name: string,
  args: { readonly review_id: string; readonly [key: string]: unknown },
) {
  return Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const thread = scope.thread;
    if (!thread || thread.subagent || scope.client || thread.threadId !== args.review_id) {
      return yield* refused("A council tool requires its assigned review thread.");
    }
    const threads = yield* ThreadManagementService;
    const shell = yield* threads
      .getThreadShell(thread.threadId)
      .pipe(Effect.mapError(() => refused("Review thread unavailable.")));
    if (
      !shell ||
      shell.projectId.toString() !== args.review_id ||
      shell.deletedAt ||
      shell.worktreePath
    ) {
      return yield* refused("Review thread workspace mismatch.");
    }
    const projects = yield* ProjectService;
    const project = yield* projects
      .getById(shell.projectId)
      .pipe(Effect.mapError(() => refused("Review workspace unavailable.")));
    if (
      Option.isNone(project) ||
      project.value.workspaceRoot !==
        join(homedir(), ".councilbase", "reviews", args.review_id, "thread")
    ) {
      return yield* refused("Review project workspace mismatch.");
    }
    return yield* Effect.tryPromise({
      try: async () => {
        if (name !== "prepare_fix" && name !== "review_panel")
          return callReviewTool(thread.threadId, name, args);
        const ctx = await callReviewTool(thread.threadId, "review_context", {
          review_id: args.review_id,
        });
        if (name === "review_panel")
          return reviewPanel(args.review_id, args.phase === "review" ? "review" : "critique", ctx);
        if (ctx.fix_mode === "none") throw new Error("This review is read-only.");
        return {
          worktree: await prepareFix(
            args.review_id,
            ctx.fix_repository,
            ctx.fix_ref,
            ctx.target_head,
          ),
        };
      },
      catch: (e) => refused(e instanceof Error ? e.message : "Council operation failed."),
    });
  });
}

export const councilHandlers = Access.toLayer(CouncilToolkit, {
  list_reviews: Access.readsAsCaller((p) => invoke("list_reviews", p)),
  take_review: Access.actsAsCaller((p) => invoke("take_review", p)),
  review_context: Access.readsAsCaller((p) => invoke("review_context", p)),
  read_file: Access.readsAsCaller((p) => invoke("read_file", p)),
  prepare_fix: Access.actsAsCaller((p) => invoke("prepare_fix", p)),
  review_panel: Access.actsAsCaller((p) => invoke("review_panel", p)),
  log_round: Access.actsAsCaller((p) => invoke("log_round", p)),
  close_review: Access.actsAsCaller((p) => invoke("close_review", p)),
});
