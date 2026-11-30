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

test('[P18] a state or transition label with leading or trailing whitespace is rejected', () => {
  const ok = [{ id: 'a', label: 'A', initial: true }, { id: 'b', label: 'B' }];
  for (const bad of ['A ', ' A', 'A\u00a0']) {
    const codes = codesFor(state([{ ...ok[0], label: bad }, ok[1]], [{ from: 'a', to: 'b', label: 'go' }]));
    assert.ok(codes.includes('pattern'), `state label ${JSON.stringify(bad)} was accepted`);
  }
  for (const bad of ['go ', ' go']) {
    assert.ok(codesFor(state(ok, [{ from: 'a', to: 'b', label: bad }])).includes('pattern'), `transition label ${JSON.stringify(bad)} was accepted`);
  }
  assert.deepEqual(codesFor(state([{ ...ok[0], label: 'A b' }, ok[1]], [{ from: 'a', to: 'b', label: 'g o' }])), []);
});

// A label that ends in " (final)" must not read as a final state in the Markdown.
test('[P18] a state labelled "B (final)" is not shown as final in the Markdown', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'canon-p18-fakefinal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const site = JSON.parse(await readFile(SITE_FIXTURE, 'utf8'));
  const block = site.items[0].blocks.find((b) => b.type === 'diagram' && b.kind === 'state');
  block.states[2].label = 'Retrying (final)';
  const sitePath = join(root, 'site.json');
  await writeFile(sitePath, JSON.stringify(site));
  const variant = await buildSiteBundle({ sitePath });
  const md = variant.output.get(ITEM_MD).toString('utf8');
  assert.match(md, /\*\*Retrying \(final\)\*\*(?! \(final\))/, 'the fake marker must stay inside the bold label');
  assert.match(md, /\*\*Done\*\* \(final\)/, 'the real marker must sit outside the bold label');
  const dir = join(root, 'bundle');
  for (const [rel, bytes] of variant.output) {
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel), bytes);
  }
  assert.equal((await verifySiteBundle(dir)).ok, true);
  await edit(dir, ITEM_MD, '**Retrying (final)**', '**Retrying** (final)');
  await resealBundle(dir);
  assert.equal((await verifySiteBundle(dir)).ok, false, 'a Markdown that marks the wrong state final was accepted');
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
  ['final marker in the Markdown state list', ITEM_MD, '**Done** (final)', '**Done**'],
  ['initial marker in the Markdown state list', ITEM_MD, '**Idle** (initial)', '**Idle**'],
  ['final marker moved into the bold label', ITEM_MD, '**Done** (final)', '**Done (final)**'],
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

// A harder valid state diagram: a self-loop, a two-line state name, two final states,
// back edges and a skip edge, so both side lanes are used. The exact SVG check must
// accept what the renderer draws for it, and still reject a moved edge in either route.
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
  assert.equal(bad.ok, false, 'a moved straight edge was accepted');
  await edit(dir, ITEM_HTML, `<line class="svg-edge" x1="${(Number(firstLine[1]) + 1).toFixed(1)}"`, `<line class="svg-edge" x1="${firstLine[1]}"`);
  await resealBundle(dir);
  assert.equal((await verifySiteBundle(dir)).ok, true, 'restoring the straight edge must verify again');
  const lane = html.match(/<path class="svg-edge" d="M ([0-9.]+) ([0-9.]+) H ([0-9.]+)/);
  assert.ok(lane, 'expected a lane edge');
  await edit(dir, ITEM_HTML, lane[0], `<path class="svg-edge" d="M ${lane[1]} ${lane[2]} H ${Number(lane[3]) + 4}`);
  await resealBundle(dir);
  assert.equal((await verifySiteBundle(dir)).ok, false, 'a moved lane edge was accepted');
});

// Drawn geometry, read back from the SVG so the check does not depend on the layout code:
// no edge segment enters a state box, no label pill overlaps a box, and every pill is
// painted after every box (so a box can never hide a label).
function stateSvgGeometry(svg) {
  const num = (v) => Number(v);
  const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const boxes = [];
  const pills = [];
  const segments = [];
  let lastBoxAt = -1;
  let firstPillAt = Infinity;
  for (const m of svg.matchAll(/<(rect|line|path)\b[^>]*>/g)) {
    const a = attrs(m[0]);
    if (m[1] === 'rect' && a.class === 'svg-node__box') {
      boxes.push({ x: num(a.x), y: num(a.y), w: num(a.width), h: num(a.height) });
      lastBoxAt = m.index;
    } else if (m[1] === 'rect' && a.class === 'svg-edge-pill') {
      pills.push({ x: num(a.x), y: num(a.y), w: num(a.width), h: num(a.height) });
      firstPillAt = Math.min(firstPillAt, m.index);
    } else if (m[1] === 'line' && a.class === 'svg-edge') {
      segments.push([[num(a.x1), num(a.y1)], [num(a.x2), num(a.y2)]]);
    } else if (m[1] === 'path' && a.class === 'svg-edge') {
      // M/H/V/L/C commands: walk every point (curve control points included) as a polyline.
      const tokens = a.d.match(/[A-Za-z]|-?[0-9.]+/g);
      let cur = null;
      let cmd = null;
      const pts = [];
      for (let i = 0; i < tokens.length;) {
        if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i]; i += 1; continue; }
        if (cmd === 'H') cur = [num(tokens[i++]), cur[1]];
        else if (cmd === 'V') cur = [cur[0], num(tokens[i++])];
        else { cur = [num(tokens[i]), num(tokens[i + 1])]; i += 2; }
        pts.push(cur);
      }
      for (let i = 1; i < pts.length; i += 1) segments.push([pts[i - 1], pts[i]]);
    }
  }
  return { boxes, pills, segments, pillsAfterBoxes: firstPillAt > lastBoxAt };
}

function segmentEntersBox([[x1, y1], [x2, y2]], b) {
  // Liang-Barsky clip against the open box interior, shrunk by 0.5px so a segment that
  // only touches a box side (a port) does not count.
  const e = 0.5;
  const [minX, maxX, minY, maxY] = [b.x + e, b.x + b.w - e, b.y + e, b.y + b.h - e];
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dy, y1 - minY], [dy, maxY - y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 1e-9;
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('[P18] a state diagram never draws an edge through a box or a label under a box', async () => {
  const { renderStateDiagram } = await import('../../src/render/svg-diagram.mjs');
  const site = JSON.parse(await readFile(SITE_FIXTURE, 'utf8'));
  const demo = site.items[0].blocks.find((b) => b.type === 'diagram' && b.kind === 'state');
  const seven = state([
    { id: 'idle', label: 'Idle', initial: true },
    { id: 'queued', label: 'Queued' },
    { id: 'running', label: 'Running the long-named job step' },
    { id: 'backoff', label: 'Backoff' },
    { id: 'retrying', label: 'Retrying' },
    { id: 'done', label: 'Done', final: true },
    { id: 'failed', label: 'Failed', final: true },
  ], [
    { from: 'idle', to: 'queued', label: 'submit' },
    { from: 'queued', to: 'running', label: 'pick' },
    { from: 'running', to: 'running', label: 'heartbeat' },
    { from: 'running', to: 'backoff', label: 'transient failure' },
    { from: 'backoff', to: 'retrying', label: 'timer' },
    { from: 'retrying', to: 'queued', label: 'requeue' },
    { from: 'running', to: 'done', label: 'finish' },
    { from: 'retrying', to: 'failed', label: 'give up' },
    { from: 'idle', to: 'idle', label: 'poll' },
  ]);
  for (const [name, block] of [['views-demo', demo], ['7-state', seven]]) {
    const g = stateSvgGeometry(renderStateDiagram(block));
    assert.equal(g.boxes.length, block.states.length, `${name}: one box per state`);
    assert.equal(g.pills.length, block.transitions.length, `${name}: one pill per transition`);
    const coords = [...g.segments.flat(2), ...[...g.boxes, ...g.pills].flatMap((r) => [r.x, r.y, r.w, r.h])];
    assert.ok(g.segments.length >= block.transitions.length && coords.every(Number.isFinite), `${name}: the SVG geometry must parse`);
    assert.ok(g.pillsAfterBoxes, `${name}: pills must be painted after every box`);
    for (const [si, seg] of g.segments.entries()) {
      for (const [bi, box] of g.boxes.entries()) {
        assert.ok(!segmentEntersBox(seg, box), `${name}: edge segment ${si} ${JSON.stringify(seg)} enters box ${bi}`);
      }
    }
    for (const [pi, pill] of g.pills.entries()) {
      for (const [bi, box] of g.boxes.entries()) {
        assert.ok(!overlaps(pill, box), `${name}: pill ${pi} overlaps box ${bi}`);
      }
    }
  }
});
