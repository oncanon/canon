// Runs the shell blocks of one Self-hosting guide section, in order, through
// scripts/record-run.mjs, so the test-run log holds each block's exact text.
// It stops at the first block that fails.
//
//   node scripts/run-guide.mjs --section <section-id> --where <host label> --run <run-id> \
//     --cwd <dir> [--secret-env NAME]... [--guide <doc.json>] [--log <file.jsonl>]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const pass = [];
let section;
let guide = join(WEB, "content/canon/guide-self-hosting.doc.json");
let log = join(WEB, "content/runs/self-hosting.jsonl");
for (let i = 0; i < argv.length; i += 2) {
  const [k, v] = [argv[i], argv[i + 1]];
  if (v === undefined) usage();
  if (k === "--section") section = v;
  else if (k === "--guide") guide = resolve(v);
  else if (k === "--log") log = resolve(v);
  else if (["--where", "--run", "--cwd", "--secret-env"].includes(k)) pass.push(k, v);
  else usage();
}
function usage() {
  process.stderr.write("usage: run-guide.mjs --section <id> --where <label> --run <id> --cwd <dir> [--secret-env NAME]...\n");
  process.exit(2);
}
if (!section) usage();
const s = JSON.parse(readFileSync(guide, "utf8")).sections.find((x) => x.id === section);
if (!s) {
  process.stderr.write(`run-guide: no section ${section}\n`);
  process.exit(2);
}
for (const block of s.blocks.filter((b) => b.type === "code" && b.language === "shell")) {
  process.stderr.write(`run-guide: ${section}: ${block.source.split("\n")[0]}\n`);
  const r = spawnSync(process.execPath, [join(WEB, "scripts/record-run.mjs"), "--log", log, ...pass, "--", block.source], { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
