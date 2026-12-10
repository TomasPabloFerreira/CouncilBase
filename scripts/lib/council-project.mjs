import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const projectFile = fileURLToPath(
  new URL("../../.councilbase/project.local.json", import.meta.url),
);
export const validRef = (value) => typeof value === "string" && /^[a-z0-9]{20}$/.test(value);
export const validKey = (value) =>
  typeof value === "string" && /^sb_publishable_[A-Za-z0-9_-]+$/.test(value);

export async function readLocalProject() {
  let raw;
  try {
    raw = await readFile(projectFile, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let project;
  try {
    project = JSON.parse(raw);
  } catch {}
  if (!validRef(project?.projectRef) || !validKey(project?.publishableKey)) {
    throw new Error(
      "Invalid .councilbase/project.local.json. Expected projectRef and publishableKey.",
    );
  }
  return project;
}

export function projectUrl(projectRef) {
  return "https://" + projectRef + ".supabase.co";
}

export function adminUrl(projectRef) {
  const url = new URL("https://mcp.supabase.com/mcp");
  url.searchParams.set("project_ref", projectRef);
  url.searchParams.set("features", "docs,database,development");
  return url.href;
}
