// Records one guide command into a test-run log, so the Self-hosting guide
// can show only commands that were run (scripts/check-guide-runs.mjs).
//
//   node web/scripts/record-run.mjs --log <file.jsonl> --run <run-id> --where <host label> \
//     [--cwd <dir>] [--secret-env NAME]... -- '<command, exactly as the guide gives it>'
//
// The command (one guide code block) runs through `bash -e -o pipefail -c` in --cwd, and its environment is the
// caller's. One JSON line goes to the log: the command text, the run ID, the
// host label, the time (UTC), the exit code, and stdout and stderr. Before
// anything is written, the value of every --secret-env variable is replaced
// with <redacted:NAME> in both streams, and a line that still looks like a
// credential (a long base64url or hex run) is refused: the log is committed.
// The recorder exits with the command's own exit code.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
if (sep < 0 || sep === argv.length - 1) usage();
const opts = { secretEnv: [] };
for (let i = 0; i < sep; i += 2) {
  const [k, v] = [argv[i], argv[i + 1]];
  if (v === undefined || i + 1 >= sep) usage();
  if (k === "--log") opts.log = resolve(v);
  else if (k === "--run") opts.run = v;
  else if (k === "--where") opts.where = v;
  else if (k === "--cwd") opts.cwd = resolve(v);
  else if (k === "--secret-env") opts.secretEnv.push(v);
  else usage();
}
if (!opts.log || !opts.run || !opts.where) usage();
const command = argv.slice(sep + 1).join(" ");

function usage() {
  process.stderr.write("usage: record-run.mjs --log <file> --run <id> --where <label> [--cwd <dir>] [--secret-env NAME]... -- '<command>'\n");
  process.exit(2);
}

const r = spawnSync("bash", ["-e", "-o", "pipefail", "-c", command], { cwd: opts.cwd ?? process.cwd(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let { stdout = "", stderr = "" } = r;
for (const name of opts.secretEnv) {
  const value = process.env[name];
  if (value && value.length >= 8) {
    stdout = stdout.split(value).join(`<redacted:${name}>`);
    stderr = stderr.split(value).join(`<redacted:${name}>`);
  }
}
// A credential-shaped value: a run of 32 or more base64url characters with letters
// and digits and at most two hyphens. Content IDs, digests and public keys are
// removed first; dashed names (receipt files, resource names) are not credentials.
const PUBLIC_SHAPES = /sha256-[0-9a-f]{64}|canon-ed25519-pk:[A-Za-z0-9_-]{43}|[0-9a-f]{64}/g;
const credentialIn = (text) => (text.replace(PUBLIC_SHAPES, "").match(/[A-Za-z0-9_-]{32,}/g) ?? [])
  .find((run) => /[A-Za-z]/.test(run) && /[0-9]/.test(run) && (run.match(/-/g) ?? []).length <= 2);
for (const [label, text] of [["stdout", stdout], ["stderr", stderr]]) {
  const hit = credentialIn(text);
  if (hit) {
    process.stderr.write(`record-run: ${label} holds a credential-shaped value (${hit.length} chars); not logged. Name its variable with --secret-env or check the output by hand.\n`);
    process.exit(3);
  }
}
const status = r.status ?? (r.signal ? 128 : 1);
const entry = { command, run: opts.run, where: opts.where, at: new Date().toISOString(), exit: status, stdout, stderr };
appendFileSync(opts.log, `${JSON.stringify(entry)}\n`);
process.stdout.write(stdout);
process.stderr.write(stderr);
process.stderr.write(`record-run: exit ${status} logged to ${opts.log}\n`);
process.exit(status);
