/**
 * Runs the Test Cases of this track against a running stack.
 *   node run.mjs                         all cases, no video        → /tmp/e2e
 *   node run.mjs --gif                   all cases, one GIF each    → ../evidence/results.json + ../../evidence/gif/
 *   node run.mjs --only "^TC-R"          some cases
 *   node run.mjs --out DIR --gif-dir DIR other output folders
 * Env: BASE_URL · COMPOSE_PROJECT · COMPOSE_FILES · NGINX_LOG · BUG_BASE_URL · ML_CHECK
 */
import path from "node:path";
import { run } from "./lib.mjs";
import "./cases.mjs";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const here = path.dirname(new URL(import.meta.url).pathname);
const gif = args.includes("--gif");
const only = opt("--only");
const summary = await run({
  outDir: opt("--out") || (gif ? path.join(here, "../evidence") : "/tmp/e2e"),
  gifDir: gif ? opt("--gif-dir") || path.join(here, "../../evidence/gif") : null,
  only: only ? new RegExp(only) : null,
});
const broken = summary.results.filter((r) => !r.ok);
console.log(`FAILED=${broken.map((r) => r.id).join(",")}`);
process.exit(broken.length ? 1 : 0);
