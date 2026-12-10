import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const bundleId = "dev.councilbase.checkout-launcher";
const root = await NodeFSP.realpath(NodePath.join(import.meta.dirname, ".."));
const run = (tool, args, options = {}) =>
  NodeChildProcess.execFileSync(tool, args, { encoding: "utf8", ...options });
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const info = (app) => NodePath.join(app, "Contents", "Info.plist");
const register =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const applet = `on launchCouncil()
  try
    set executablePath to POSIX path of (path to resource "open.command")
    do shell script (quoted form of executablePath)
  on error errorMessage
    display alert "CouncilBase" message errorMessage
  end try
end launchCouncil

on run
  my launchCouncil()
end run

on reopen
  my launchCouncil()
end reopen

on open location targetURL
  if targetURL is "councilbase://open" or targetURL is "councilbase://open/" then my launchCouncil()
end open location`;

async function verifyDestination(app) {
  let stat;
  try {
    stat = await NodeFSP.lstat(app);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (stat.isDirectory()) {
    try {
      const value = (key) => run("/usr/bin/plutil", ["-extract", key, "raw", info(app)]).trimEnd();
      if (value("CFBundleIdentifier") === bundleId && value("CouncilBaseCheckout") === root)
        return true;
    } catch {}
  }
  throw new Error("An existing application already occupies " + app + ".");
}

async function makeIcon(directory, destination) {
  const set = NodePath.join(directory, "CouncilBase.iconset");
  await NodeFSP.mkdir(set);
  for (const base of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const side = String(base * scale);
      const name = "icon_" + base + "x" + base + (scale === 2 ? "@2x" : "") + ".png";
      run("/usr/bin/sips", [
        "-z",
        side,
        side,
        NodePath.join(root, "assets/councilbase/macos-1024.png"),
        "--out",
        NodePath.join(set, name),
      ]);
    }
  }
  run("/usr/bin/iconutil", ["--convert", "icns", "--output", destination, set]);
}

async function install() {
  if (!NodeFS.existsSync(register)) throw new Error("The CouncilBase launcher requires macOS.");
  const pathEntries = process.env.PATH.split(NodePath.delimiter).filter(NodePath.isAbsolute);
  let pnpm;
  for (const directory of pathEntries) {
    const path = NodePath.join(directory, "pnpm");
    try {
      await NodeFSP.access(path, NodeFS.constants.X_OK);
      pnpm = path;
      break;
    } catch {}
  }
  if (!pnpm) throw new Error("The local pnpm executable was not found.");
  const apps = NodePath.join(NodeOS.homedir(), "Applications");
  const app = NodePath.join(apps, "CouncilBase.app");
  await NodeFSP.mkdir(apps, { recursive: true });
  const upgrade = await verifyDestination(app);
  const staging = await NodeFSP.mkdtemp(NodePath.join(apps, ".councilbase-install-"));
  let keepBackup = false;
  try {
    const built = NodePath.join(staging, "CouncilBase.app");
    const resources = NodePath.join(built, "Contents", "Resources");
    run("/usr/bin/osacompile", ["-o", built], { input: applet });
    const plist = info(built);
    run("/usr/bin/plutil", ["-replace", "CFBundleIdentifier", "-string", bundleId, plist]);
    run("/usr/bin/plutil", ["-insert", "CouncilBaseCheckout", "-string", root, plist]);
    run("/usr/bin/plutil", [
      "-replace",
      "CFBundleURLTypes",
      "-json",
      JSON.stringify([{ CFBundleURLName: bundleId, CFBundleURLSchemes: ["councilbase"] }]),
      plist,
    ]);
    run("/usr/bin/plutil", ["-replace", "CFBundleIconFile", "-string", "CouncilBase.icns", plist]);
    await makeIcon(staging, NodePath.join(resources, "CouncilBase.icns"));
    const path = [NodePath.dirname(process.execPath), NodePath.dirname(pnpm), ...pathEntries].join(
      NodePath.delimiter,
    );
    const prefix = "#!/bin/sh\nset -e\nexport PATH=" + quote(path) + "\ncd " + quote(root) + "\n";
    await NodeFSP.writeFile(
      NodePath.join(resources, "open.command"),
      prefix +
        "exec " +
        quote(process.execPath) +
        " " +
        quote(NodePath.join(root, "scripts/lib/council-launcher.mjs")) +
        ' "$0"\n',
      { mode: 0o755 },
    );
    const offset = process.env.COUNCILBASE_PORT_OFFSET;
    const portEnvironment =
      offset === undefined ? "" : "export COUNCILBASE_PORT_OFFSET=" + quote(offset) + "\n";
    await NodeFSP.writeFile(
      NodePath.join(resources, "start.command"),
      prefix +
        portEnvironment +
        `trap '/bin/rm -f "$HOME/.councilbase/launcher-starting"' EXIT\n` +
        quote(pnpm) +
        " dev --browser\n",
      { mode: 0o755 },
    );
    run("/usr/bin/codesign", ["--force", "--sign", "-", built]);
    const backup = NodePath.join(staging, "previous.app");
    if (upgrade) {
      await verifyDestination(app);
      await NodeFSP.rename(app, backup);
      keepBackup = true;
    }
    try {
      await NodeFSP.rename(built, app);
    } catch (error) {
      if (keepBackup) {
        await NodeFSP.rename(backup, app);
        keepBackup = false;
      }
      throw error;
    }
    keepBackup = false;
    run(register, ["-f", app]);
    console.log("Registered " + app + " for councilbase://open.");
  } finally {
    if (!keepBackup) await NodeFSP.rm(staging, { recursive: true, force: true });
  }
}

try {
  await install();
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
