import { randomUUID } from "node:crypto";
import { link, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import {
  adminUrl,
  projectFile,
  projectUrl,
  readLocalProject,
  validKey,
  validRef,
} from "./lib/council-project.mjs";

function showProject(projectRef) {
  const offset = Number(process.env.COUNCILBASE_PORT_OFFSET ?? 127);
  const local = "http://127.0.0.1:" + (5733 + offset) + "/";
  console.log(
    [
      "Supabase dashboard    https://supabase.com/dashboard/project/" + projectRef,
      "GitHub OAuth callback " + projectUrl(projectRef) + "/auth/v1/callback",
      "Local web / redirect  " + local,
      "Administration MCP    " + adminUrl(projectRef),
      "Administration client pnpm mcp:admin claude  |  pnpm mcp:admin codex",
      "Launch                pnpm dev",
    ].join("\n"),
  );
}

async function setup() {
  const existing = await readLocalProject();
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    crlfDelay: Infinity,
  });
  const lines = input[Symbol.asyncIterator]();
  const ask = async (prompt) => {
    process.stdout.write(prompt);
    const answer = await lines.next();
    if (answer.done) throw new Error("Project setup was cancelled.");
    return answer.value.trim();
  };
  try {
    if (existing) {
      showProject(existing.projectRef);
      if ((await ask("Reconfigure this checkout? [y/N] ")).toLowerCase() !== "y") return;
    }
    let projectRef;
    do {
      projectRef = await ask(
        "Supabase project ref" + (existing ? " [" + existing.projectRef + "]" : "") + ": ",
      );
      if (!projectRef && existing) projectRef = existing.projectRef;
      if (!validRef(projectRef))
        console.log("The ref contains exactly 20 lowercase letters or digits.");
    } while (!validRef(projectRef));
    const reuse = existing?.projectRef === projectRef;
    let publishableKey;
    do {
      publishableKey = await ask(
        "Public sb_publishable_ key" + (reuse ? " [Enter keeps current key]" : "") + ": ",
      );
      if (!publishableKey && reuse) publishableKey = existing.publishableKey;
      if (!validKey(publishableKey))
        console.log("A public key beginning with sb_publishable_ is required.");
    } while (!validKey(publishableKey));
    const project = { ...existing, projectRef, publishableKey };
    await mkdir(dirname(projectFile), { recursive: true, mode: 0o700 });
    const temp = projectFile + "." + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(project, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      if (existing) await rename(temp, projectFile);
      else await link(temp, projectFile);
    } finally {
      await rm(temp, { force: true });
    }
    console.log("Saved .councilbase/project.local.json");
    showProject(projectRef);
  } finally {
    input.close();
  }
}

try {
  await setup();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
