import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { readLocalProject } from "./council-project.mjs";

const root = NodeFS.realpathSync(NodePath.join(import.meta.dirname, "../.."));
const state = NodePath.join(NodeOS.homedir(), ".councilbase");
const starting = NodePath.join(state, "launcher-starting");
const runner = NodePath.join(state, "t3", "userdata");

function lsof(args) {
  return (
    NodeChildProcess.spawnSync("/usr/sbin/lsof", ["-nP", ...args], { encoding: "utf8" }).stdout ||
    ""
  );
}

function hasListener(supervisor, port) {
  const sockets = lsof(["-a", "-iTCP@127.0.0.1:" + port, "-sTCP:LISTEN", "-Fp"]);
  if (!sockets) return false;
  const parents = new Map(
    NodeChildProcess.execFileSync("/bin/ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+/)),
  );
  for (const socket of sockets.matchAll(/^p(\d+)$/gm)) {
    for (let pid = socket[1]; parents.has(pid) && pid !== "0"; pid = parents.get(pid)) {
      if (pid === supervisor) return true;
    }
  }
  return false;
}

function runningInstance() {
  const lock = NodePath.join(runner, "dev-runner.sqlite");
  if (!NodeFS.existsSync(NodePath.join(runner, "dev-runner-owner.txt"))) return null;
  const text = NodeFS.readFileSync(NodePath.join(runner, "dev-runner-owner.txt"), "utf8");
  const owner =
    /^pid (\d+), (dev(?::(?:desktop|server|web))?), server port (\d+), web port (\d+)$/.exec(
      text.trim(),
    );
  if (!owner) return null;
  const [, pid, mode, , port] = owner;
  if (
    !lsof(["-a", "-p", pid, "-Fn", lock])
      .split("\n")
      .includes("n" + lock)
  )
    return null;
  if (
    !lsof(["-a", "-p", pid, "-d", "cwd", "-Fn"])
      .split("\n")
      .includes("n" + root)
  ) {
    throw new Error("Another checkout is using the CouncilBase environment.");
  }
  if (mode !== "dev") throw new Error("CouncilBase is already running in " + mode + " mode.");
  if (Number(port) < 1 || Number(port) > 65535) throw new Error("Invalid CouncilBase port.");
  return { pid, port };
}

async function launch(command) {
  if (!(await readLocalProject()))
    throw new Error(
      "This checkout needs its Supabase project. Setup is available with pnpm setup:project.",
    );
  const existing = runningInstance();
  if (existing) {
    if (hasListener(existing.pid, existing.port)) {
      NodeChildProcess.execFileSync("/usr/bin/open", ["http://127.0.0.1:" + existing.port + "/"]);
    } else {
      throw new Error(
        "The CouncilBase server is starting. Its progress and first pairing link appear in Terminal.",
      );
    }
    return;
  }
  NodeFS.mkdirSync(state, { recursive: true });
  if (NodeFS.existsSync(starting) && Date.now() - NodeFS.statSync(starting).mtimeMs >= 60_000) {
    NodeFS.rmSync(starting, { force: true });
  }
  try {
    NodeFS.writeFileSync(starting, String(Date.now()), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code === "EEXIST") return;
    throw error;
  }
  try {
    NodeChildProcess.execFileSync("/usr/bin/open", ["-b", "com.apple.Terminal", command]);
  } catch (error) {
    NodeFS.rmSync(starting, { force: true });
    throw error;
  }
}

try {
  await launch(NodePath.join(NodePath.dirname(process.argv[2]), "start.command"));
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
