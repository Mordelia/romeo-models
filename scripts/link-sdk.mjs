// The plugin is built against the OpenClaw SDK types. Installing the published
// `openclaw` package costs ~700 MB, so link the copy that is already on the host.
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const target = join("node_modules", "openclaw");
if (existsSync(target) && lstatSync(target).isDirectory() && !lstatSync(target).isSymbolicLink()) {
  process.exit(0); // a real install is already there
}

let root;
try {
  root = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
} catch {
  console.warn("[romeo-models] npm not found; install openclaw manually to typecheck.");
  process.exit(0);
}
const source = join(root, "openclaw");
if (!existsSync(source)) {
  console.warn(`[romeo-models] openclaw SDK not found in ${root}. Install it or set up node_modules/openclaw.`);
  process.exit(0);
}
mkdirSync("node_modules", { recursive: true });
rmSync(target, { force: true, recursive: false });
symlinkSync(source, target, "dir");
console.log(`[romeo-models] linked SDK: ${source}`);
