// report/v1 views (p18), second half: the tree block's own evidence, the stricter
// tree and state-diagram validation, and the three views inside site-bundle/v1
// (build, independent verify, and HTML/Markdown parity under a resealed tamper).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { Context, checkBlock, validateReport } from '../../src/report/validate.mjs';
import { buildSiteBundle } from '../../src/site/build.mjs';
import { verifySiteBundle } from '../../src/site/verify.mjs';
import { REPO, resealBundle, runCli } from '../helpers.mjs';

const SITE_FIXTURE = join(REPO, 'fixtures/site/views-demo.site-input.json');
const REPORT_FIXTURE = join(REPO, 'fixtures/report/views-demo.report.json');
const ITEM_MD = 'item/views-demo/index.md';
const ITEM_HTML = 'item/views-demo/index.html';

function codesFor(block) {
  const ctx = new Context();
  checkBlock(ctx, '/b', block);
  return ctx.errors.map((e) => e.code);
}

const tree = (root, extra = {}) => ({ type: 'tree', id: 'tr-x', title: 'T', kind: 'file', root, ...extra });
const state = (states, transitions) => ({ type: 'diagram', id: 'dg-x', title: 'S', kind: 'state', caption: 'c', states, transitions });

// --- validation -------------------------------------------------------------------

test('[P18] a tree note rejects "cite" and "link" segments (ASCII art cannot host them)', () => {
  assert.ok(codesFor(tree({ label: 'a', note: [{ cite: 'E1' }] })).includes('kind'));
  assert.ok(codesFor(tree({ label: 'a', note: [{ link: { href: 'https://example.com/', text: 'x' } }] })).includes('kind'));
  assert.deepEqual(codesFor(tree({ label: 'a', note: ['plain ', { code: 'x()' }, { em: 'e' }, { strong: 's' }] })), []);
});

test('[P18] box-drawing characters in a tree label or note are rejected (no forged branches)', () => {
  assert.ok(codesFor(tree({ label: 'a', children: [{ label: '├── fake' }] })).includes('forbidden-character'));
  assert.ok(codesFor(tree({ label: 'a', note: 'x│y' })).includes('forbidden-character'));
  assert.ok(codesFor(tree({ label: 'a', note: [{ code: '└──' }] })).includes('forbidden-character'));
  assert.deepEqual(codesFor(tree({ label: 'a', note: 'arrows -> and | pipes are fine' })), []);
});

test('[P18] a tree block cites evidence only through ids the report declares', async () => {
  const report = JSON.parse(await readFile(REPORT_FIXTURE, 'utf8'));
  const treeBlock = report.sections.flatMap((s) => s.blocks).find((b) => b.type === 'tree');
  assert.ok(treeBlock?.evidence?.length, 'the demo tree block must cite evidence');
  assert.doesNotThrow(() => validateReport(structuredClone(report)));
  treeBlock.evidence = ['E999'];
  assert.throws(() => validateReport(report), /E999/);
  assert.ok(codesFor(tree({ label: 'a' }, { evidence: 'E1' })).length > 0, 'evidence must be an array');
});

test('[P18] a final state cannot start a transition', () => {
  const codes = codesFor(state(
    [{ id: 'a', label: 'A', initial: true }, { id: 'b', label: 'B', final: true }],
    [{ from: 'a', to: 'b', label: 'go' }, { from: 'b', to: 'a', label: 'back' }],
  ));
  assert.ok(codes.includes('consistency'));
});

test('[P18] a repeated state transition (same from, to and label) is rejected', () => {
  const codes = codesFor(state(
    [{ id: 'a', label: 'A', initial: true }, { id: 'b', label: 'B' }],
    [{ from: 'a', to: 'b', label: 'go' }, { from: 'a', to: 'b', label: 'go' }],
  ));
  assert.ok(codes.includes('duplicate-transition'));
  assert.deepEqual(codesFor(state(
    [{ id: 'a', label: 'A', initial: true }, { id: 'b', label: 'B' }],
    [{ from: 'a', to: 'b', label: 'go' }, { from: 'a', to: 'b', label: 'other' }],
  )), []);
});

test('[P18] two states with the same label are rejected (the outputs name states by label)', () => {
  const codes = codesFor(state(
    [{ id: 'a', label: 'Same', initial: true }, { id: 'b', label: 'Same' }],
    [{ from: 'a', to: 'b', label: 'go' }],
  ));
  assert.ok(codes.includes('duplicate-label'));
});

test('[P18] a state that is both initial and final, with no transitions out, is valid', () => {
  assert.deepEqual(codesFor(state(
    [{ id: 'a', label: 'A', initial: true, final: true }, { id: 'b', label: 'B' }],
    [{ from: 'b', to: 'a', label: 'end' }],
  )), []);
});

// --- report packet: the demo fixture builds and verifies under both render policies ----

test('[P18] the views-demo report builds and verifies under render policy 1 and 2', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'canon-p18-report-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const policy of ['1', '2']) {
    const out = join(root, `p${policy}`);
    const build = runCli(['build', REPORT_FIXTURE, '--out', out, '--render-policy', policy]);
    assert.equal(build.status, 0, build.stderr);
    const verify = runCli(['verify', out]);
    assert.equal(verify.status, 0, verify.stderr);
    const md = await readFile(join(out, 'report.md'), 'utf8');
    assert.match(md, /^#+ Tree: /m);
    assert.match(md, /^```pseudocode$/m);
  }
});

// --- site bundle: build, verify, and parity under resealed tampering --------------------

let built;
test.before(async () => { built = await buildSiteBundle({ sitePath: SITE_FIXTURE }); });

async function writeBundle(mutate = async () => {}) {
  const root = await mkdtemp(join(tmpdir(), 'canon-p18-site-'));
  const dir = join(root, 'bundle');
  for (const [rel, bytes] of built.output) {
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel), bytes);
  }
  await mutate(dir);
  return { root, dir };
}

async function edit(dir, rel, from, to) {
  const p = join(dir, rel);
  const cur = await readFile(p, 'utf8');
  assert.ok(cur.includes(from), `tamper anchor not found in ${rel}: ${JSON.stringify(from)}`);
  await writeFile(p, cur.replace(from, to));
}

test('[P18] the views-demo site carries all three views and passes the independent verifier', async () => {
  const html = built.output.get(ITEM_HTML).toString('utf8');
  const md = built.output.get(ITEM_MD).toString('utf8');
  assert.match(html, /class="figure tree tree--file"/);
  assert.match(html, /diagram--state/);
  assert.match(md, /^### Tree: Module layout$/m);
  assert.match(md, /^States: /m);
  assert.match(md, /^```pseudocode$/m);
  for (const [rel, bytes] of built.output) {
    if (!rel.endsWith('.html')) continue;
    const page = bytes.toString('utf8');
    assert.ok(!/<script\b/i.test(page), `${rel} must not load scripts`);
    assert.ok(!/\b(?:src|href)="https?:/i.test(page), `${rel} must not load from outside the bundle`);
  }
  const { root, dir } = await writeBundle();
  try {
    const res = await verifySiteBundle(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.contentId, built.contentId);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const TAMPERS = [
  ['tree body in Markdown', ITEM_MD, '+ ├── index.mjs — entry point', '+ ├── index.mjs — entry pointX'],
  ['tree change marker in Markdown', ITEM_MD, '~     ├── util.mjs', '+     ├── util.mjs'],
  ['tree evidence suffix in Markdown', ITEM_MD, 'call targets. Evidence: [E1].', 'call targets.'],
  ['tree body in HTML', ITEM_HTML, 'entry point', 'entry pointX'],
  ['state list in Markdown', ITEM_MD, '**Done (final)**', '**Done**'],
  ['state transition row in Markdown', ITEM_MD, '| Retrying | Running | retry |', '| Retrying | Done | retry |'],
  ['state transition in the HTML ledger', ITEM_HTML, '<span>transient failure</span>', '<span>transient failureX</span>'],
  ['transition label drawn in the SVG', ITEM_HTML, 'text-anchor="middle">transient failure</text>', 'text-anchor="middle">transient failureX</text>'],
  ['state name drawn in the SVG', ITEM_HTML, 'text-anchor="middle">Retrying</text>', 'text-anchor="middle">Retryin</text>'],
  ['final-state shape in the SVG', ITEM_HTML, 'rx="28"', 'rx="7"'],
  ['initial-state marker in the SVG', ITEM_HTML, 'class="svg-msg__origin" cx="', 'class="svg-msg__origin" cx="1'],
  ['pseudocode fence language in Markdown', ITEM_MD, '```pseudocode\nfor each job', '```\nfor each job'],
  ['pseudocode source in Markdown', ITEM_MD, 'mark_failed(job)', 'mark_failed(jobX)'],
];

for (const [name, rel, from, to] of TAMPERS) {
  test(`[P18] a resealed site with a tampered ${name} fails verification`, async () => {
    const { root, dir } = await writeBundle(async (d) => {
      await edit(d, rel, from, to);
      await resealBundle(d);
    });
    try {
      const res = await verifySiteBundle(dir);
      assert.equal(res.ok, false, `tampered ${name} was accepted`);
      assert.ok(!res.errors.some((e) => e.code === 'checksum'), 'reseal must isolate the parity check from the hash check');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

// A harder valid state diagram: two rows (the second runs right to left), a self-loop,
// a two-line state name, several final states and a back edge. The exact SVG check
// must accept what the renderer draws for it, and still reject a moved edge.
test('[P18] a 7-state diagram with a self-loop and a wrapped name builds, verifies, and rejects a moved edge', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'canon-p18-state7-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const site = JSON.parse(await readFile(SITE_FIXTURE, 'utf8'));
  const block = site.items[0].blocks.find((b) => b.type === 'diagram' && b.kind === 'state');
  block.states = [
    { id: 'idle', label: 'Idle', initial: true },
    { id: 'queued', label: 'Queued' },
    { id: 'running', label: 'Running the long-named job step' },
    { id: 'backoff', label: 'Backoff' },
    { id: 'retrying', label: 'Retrying' },
    { id: 'done', label: 'Done', final: true },
    { id: 'failed', label: 'Failed', final: true },
  ];
  block.transitions = [
    { from: 'idle', to: 'queued', label: 'submit' },
    { from: 'queued', to: 'running', label: 'pick' },
    { from: 'running', to: 'running', label: 'heartbeat' },
    { from: 'running', to: 'backoff', label: 'transient failure' },
    { from: 'backoff', to: 'retrying', label: 'timer' },
    { from: 'retrying', to: 'queued', label: 'requeue' },
    { from: 'running', to: 'done', label: 'finish' },
    { from: 'retrying', to: 'failed', label: 'give up' },
  ];
  const sitePath = join(root, 'site.json');
  await writeFile(sitePath, JSON.stringify(site));
  const variant = await buildSiteBundle({ sitePath });
  const html = variant.output.get(ITEM_HTML).toString('utf8');
  assert.match(html, /<path class="svg-edge" d="M /, 'the self-loop must be drawn as a path');
  const dir = join(root, 'bundle');
  for (const [rel, bytes] of variant.output) {
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel), bytes);
  }
  const ok = await verifySiteBundle(dir);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const firstLine = html.match(/<line class="svg-edge" x1="([0-9.]+)"/);
  assert.ok(firstLine, 'expected a straight edge');
  await edit(dir, ITEM_HTML, `<line class="svg-edge" x1="${firstLine[1]}"`, `<line class="svg-edge" x1="${(Number(firstLine[1]) + 1).toFixed(1)}"`);
  await resealBundle(dir);
  const bad = await verifySiteBundle(dir);
  assert.equal(bad.ok, false, 'a moved edge was accepted');
});
