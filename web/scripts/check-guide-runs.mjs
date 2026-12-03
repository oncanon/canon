// The Self-hosting guide may show only commands that were run on a clean
// test setup. This check fails the site build when:
//   - a shell block in content/canon/guide-self-hosting.doc.json has no entry
//     in content/runs/self-hosting.jsonl with the same text, exit 0, and a
//     host label of the section's family (cloudflare-* sections need a
//     "cloudflare:" run, vps-* sections a "vps:" run; a "stand-in:" run on
//     another kind of host never counts);
//   - a line of the "text" block that follows a shell block (its expected
//     output) is not in that run's stdout or stderr;
//   - the deploy token table does not list exactly the granted permissions of
//     infra/cloudflare/deploy-token-scopes-public.json, in that order;
//   - the guide page is missing from the doc set or from the guide nav
//     (src/pages/guide/index.astro, and dist/guide/index.html with --dist).
// The log is written only by scripts/record-run.mjs.
//
//   node scripts/check-guide-runs.mjs [--dist <dir>] [--guide <doc.json>] [--log <file.jsonl>]
//
// Exit: 0 every command was run and the page is in the nav, 1 otherwise, 2 usage.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_ID = "guide-self-hosting";
const PAGE_PATH = "/guide/self-hosting/";
const FAMILIES = [["cloudflare-", "cloudflare:"], ["vps-", "vps:"]];

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  if (i < 0) return fallback;
  if (!argv[i + 1]) {
    process.stderr.write(`usage: check-guide-runs.mjs [--dist <dir>] [--guide <doc.json>] [--log <file.jsonl>]\n`);
    process.exit(2);
  }
  return resolve(argv[i + 1]);
};
const guidePath = opt("--guide", join(WEB, "content/canon/guide-self-hosting.doc.json"));
const logPath = opt("--log", join(WEB, "content/runs/self-hosting.jsonl"));
const dist = opt("--dist", null);

const failures = [];
const guide = JSON.parse(readFileSync(guidePath, "utf8"));
const log = existsSync(logPath)
  ? readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line, i) => {
      try {
        return JSON.parse(line);
      } catch {
        failures.push(`${logPath}:${i + 1}: not JSON`);
        return null;
      }
    }).filter(Boolean)
  : [];

let blocks = 0;
let proven = 0;
for (const section of guide.sections) {
  const family = FAMILIES.find(([prefix]) => section.id.startsWith(prefix));
  section.blocks.forEach((block, i) => {
    if (block.type !== "code" || block.language !== "shell") return;
    blocks += 1;
    const where = `${section.id} block ${i}`;
    if (!family) {
      failures.push(`${where}: section belongs to no host family (${FAMILIES.map(([p]) => `${p}*`).join(", ")})`);
      return;
    }
    const runs = log.filter((e) => e.command === block.source && e.exit === 0 && typeof e.where === "string" && e.where.startsWith(family[1]));
    if (runs.length === 0) {
      const near = log.filter((e) => e.command === block.source);
      const why = near.length ? `logged only as ${near.map((e) => `${e.where} exit ${e.exit}`).join("; ")}` : "never logged";
      failures.push(`${where}: no ${family[1]} run with exit 0 (${why}): ${block.source.split("\n")[0]}`);
      return;
    }
    const next = section.blocks[i + 1];
    if (next?.type === "code" && next.language === "text") {
      const run = runs[runs.length - 1];
      const output = `${run.stdout}\n${run.stderr}`;
      const missing = next.source.split("\n").map((l) => l.trim()).filter(Boolean).filter((l) => !output.includes(l));
      if (missing.length) {
        failures.push(`${where}: expected output not in run ${run.run} (${run.where}): ${missing.map((l) => JSON.stringify(l)).join(", ")}`);
        return;
      }
    }
    proven += 1;
  });
}

const scopes = JSON.parse(readFileSync(join(WEB, "../infra/cloudflare/deploy-token-scopes-public.json"), "utf8")).granted.map((g) => g.permission);
const table = guide.sections.flatMap((s) => s.blocks).find((b) => b.type === "table" && b.id === "deploy-token-scopes");
const listed = table ? table.rows.map((r) => (typeof r.permission === "string" ? r.permission : JSON.stringify(r.permission))) : [];
if (!table) failures.push("guide: no table deploy-token-scopes");
else if (JSON.stringify(listed) !== JSON.stringify(scopes)) failures.push(`guide: deploy token table lists ${JSON.stringify(listed)}, the scopes file grants ${JSON.stringify(scopes)}`);

const docSet = JSON.parse(readFileSync(join(WEB, "content/canon/docs.doc-set.json"), "utf8"));
if (!docSet.pages.some((p) => p.id === PAGE_ID && p.path === PAGE_PATH)) failures.push(`docs.doc-set.json: no page ${PAGE_ID} at ${PAGE_PATH}`);
const navSource = readFileSync(join(WEB, "src/pages/guide/index.astro"), "utf8");
if (!navSource.includes("`${BASE}guide/self-hosting/`")) failures.push(`src/pages/guide/index.astro: the guide nav does not link ${PAGE_PATH}`);
if (dist) {
  const indexHtml = join(dist, "guide/index.html");
  const pageHtml = join(dist, "guide/self-hosting/index.html");
  if (!existsSync(pageHtml)) failures.push(`${pageHtml}: missing`);
  if (!existsSync(indexHtml) || !/href="[^"]*\/guide\/self-hosting\/"/.test(readFileSync(indexHtml, "utf8"))) failures.push(`${indexHtml}: the built guide nav does not link ${PAGE_PATH}`);
}

for (const f of failures) console.error(`check-guide-runs: ${f}`);
console.log(`check-guide-runs: ${proven} of ${blocks} shell blocks proven by ${logPath.replace(`${WEB}/`, "")}${dist ? "; nav checked in dist" : ""}`);
if (failures.length) process.exit(1);
