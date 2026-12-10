import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  MessageId,
  ProjectId,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readProject, readThreadShell, waitForProject } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { primaryServerProvidersAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { bridge } from "./client";
import { subscriptionModels } from "./models";

async function open(reviewId: string) {
  const environmentId = readPrimaryEnvironmentId();
  if (!environmentId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    throw new Error("The local T3 environment must be connected to open this review.");
  }
  const binding = await bridge<{
    workspaceRoot: string;
    models: string[];
    effort: "medium" | "high";
  }>("thread?reviewId=" + encodeURIComponent(reviewId));
  const threadId = ThreadId.make(reviewId);
  const projectId = ProjectId.make(reviewId);
  const projectRef = scopeProjectRef(environmentId, projectId);
  const threadRef = scopeThreadRef(environmentId, threadId);
  const route = { environmentId, threadId };
  const existing = readThreadShell(threadRef);
  if (existing) {
    if (
      existing.projectId !== projectId ||
      readProject(projectRef)?.workspaceRoot !== binding.workspaceRoot
    )
      throw new Error("Review thread workspace mismatch.");
    return route;
  }
  const available = subscriptionModels(appAtomRegistry.get(primaryServerProvidersAtom));
  const coordinator = binding.models
    .map((key) => available.find((model) => model.key === key))
    .find(Boolean);
  if (!coordinator)
    throw new Error("None of the selected subscription models is available on this device.");
  const modelSelection = {
    instanceId: coordinator.instanceId,
    model: coordinator.model,
    options: [{ id: "effort", value: binding.effort }],
  };
  let project = readProject(projectRef);
  if (!project) {
    const result = await runAtomCommand(appAtomRegistry, projectEnvironment.create, {
      environmentId,
      input: {
        projectId,
        title: "CouncilBase " + reviewId.slice(0, 8),
        workspaceRoot: binding.workspaceRoot,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: modelSelection,
      },
    });
    if (result._tag === "Failure" && !readProject(projectRef))
      throw squashAtomCommandFailure(result);
    project = await waitForProject(projectRef);
  }
  if (project.workspaceRoot !== binding.workspaceRoot)
    throw new Error("Review project workspace mismatch.");
  const createdAt = new Date().toISOString();
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
    environmentId,
    input: {
      threadId,
      modelSelection,
      createdAt,
      runtimeMode: "approval-required",
      interactionMode: "default",
      message: {
        messageId: MessageId.make(reviewId),
        role: "user",
        text: reviewId,
        attachments: [],
      },
      bootstrap: {
        createThread: {
          projectId,
          title: "Council review " + reviewId.slice(0, 8),
          branch: null,
          worktreePath: null,
          modelSelection,
          createdAt,
          runtimeMode: "approval-required",
          interactionMode: "default",
        },
      },
    },
  });
  if (result._tag === "Failure" && !readThreadShell(threadRef))
    throw squashAtomCommandFailure(result);
  return route;
}

const opening = new Map<string, Promise<{ environmentId: EnvironmentId; threadId: ThreadId }>>();
export function openReviewThread(reviewId: string) {
  const underway = opening.get(reviewId);
  if (underway) return underway;
  const result = open(reviewId).finally(() => opening.delete(reviewId));
  opening.set(reviewId, result);
  return result;
}
