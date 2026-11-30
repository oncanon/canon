// report/v1 views (p18): tree block, diagram kind "state", and code language
// "pseudocode". Validation must fail closed; HTML and Markdown must agree.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assemblePacket } from '../../src/packet/build.mjs';
import { Context, checkBlock, validateReport } from '../../src/report/validate.mjs';
import { renderTreeAscii } from '../../src/render/tree-ascii.mjs';
import { renderStateDiagram } from '../../src/render/svg-diagram.mjs';
import { FIXTURE } from '../helpers.mjs';

function errorsFor(block) {
  const ctx = new Context();
  checkBlock(ctx, '/b', block);
  return ctx.errors;
}

function codesFor(block) {
  return errorsFor(block).map((e) => e.code);
}

const validTree = {
  type: 'tree', id: 'tr-1', title: 'Module layout', kind: 'file',
  root: {
    label: 'src/',
    children: [
      { label: 'index.mjs', note: 'entry point', change: 'added' },
      { label: 'lib/', children: [{ label: 'util.mjs', change: 'removed' }] },
    ],
  },
};

const validState = {
  type: 'diagram', id: 'dg-1', title: 'Lifecycle', kind: 'state', caption: 'States for a job',
  states: [
    { id: 's1', label: 'Idle', initial: true },
    { id: 's2', label: 'Running' },
    { id: 's3', label: 'Done', final: true },
  ],
  transitions: [
    { from: 's1', to: 's2', label: 'start' },
    { from: 's2', to: 's3', label: 'finish' },
  ],
};

test('[P18] a valid tree block passes validation', () => {
  assert.deepEqual(errorsFor(validTree), []);
});

test('[P18] a valid state diagram block passes validation', () => {
  assert.deepEqual(errorsFor(validState), []);
});

test('[P18] a valid pseudocode code block passes validation', () => {
  const block = { type: 'code', id: 'c-1', title: 'Outline', language: 'pseudocode', source: 'for each x in xs:\n  visit(x)' };
  assert.deepEqual(errorsFor(block), []);
});

test('[P18] an unknown tree kind is rejected', () => {
  const block = { ...validTree, kind: 'nonsense' };
  const before = codesFor(validTree);
  assert.deepEqual(before, []);
  const after = codesFor(block);
  assert.ok(after.includes('enum'), `expected an enum error, got ${JSON.stringify(after)}`);
});

test('[P18] an unknown tree node change value is rejected', () => {
  const block = { ...validTree, root: { ...validTree.root, children: [{ label: 'x', change: 'sideways' }] } };
  const codes = codesFor(block);
  assert.ok(codes.includes('enum'), `expected an enum error, got ${JSON.stringify(codes)}`);
});

test('[P18] a tree deeper than the depth limit is rejected', () => {
  let node = { label: 'leaf' };
  for (let i = 0; i < 10; i += 1) node = { label: `n${i}`, children: [node] };
  const block = { ...validTree, root: node };
  const codes = codesFor(block);
  assert.ok(codes.includes('limit'), `expected a limit error, got ${JSON.stringify(codes)}`);
});

test('[P18] a tree node with too many children is rejected', () => {
  const children = Array.from({ length: 20 }, (_, i) => ({ label: `c${i}` }));
  const block = { ...validTree, root: { label: 'root', children } };
  const codes = codesFor(block);
  assert.ok(codes.includes('limit'), `expected a limit error, got ${JSON.stringify(codes)}`);
});

test('[P18] a tree with more total nodes than the limit is rejected', () => {
  // 250 siblings under the root exceeds LIMITS.treeNodes (200), regardless of fan-out limits.
  const children = Array.from({ length: 15 }, (_, g) => ({
    label: `g${g}`,
    children: Array.from({ length: 15 }, (_, i) => ({ label: `g${g}-${i}` })),
  }));
  const block = { ...validTree, root: { label: 'root', children } };
  const codes = codesFor(block);
  assert.ok(codes.includes('limit'), `expected a limit error, got ${JSON.stringify(codes)}`);
});

test('[P18] an unknown diagram kind is still rejected (state is additive, not exclusive)', () => {
  const block = { ...validState, kind: 'nonsense' };
  const codes = codesFor(block);
  assert.ok(codes.includes('enum'), `expected an enum error, got ${JSON.stringify(codes)}`);
});

test('[P18] a state diagram with zero initial states is rejected', () => {
  const block = { ...validState, states: validState.states.map((s) => (s.id === 's1' ? { id: s.id, label: s.label } : s)) };
  const codes = codesFor(block);
  assert.ok(codes.includes('consistency'), `expected a consistency error, got ${JSON.stringify(codes)}`);
});

test('[P18] a state diagram with two initial states is rejected', () => {
  const block = { ...validState, states: validState.states.map((s) => (s.id === 's2' ? { ...s, initial: true } : s)) };
  const codes = codesFor(block);
  assert.ok(codes.includes('consistency'), `expected a consistency error, got ${JSON.stringify(codes)}`);
});

test('[P18] a state transition referencing an undeclared state is rejected', () => {
  const block = { ...validState, transitions: [...validState.transitions, { from: 's3', to: 'ghost', label: 'vanish' }] };
  const codes = codesFor(block);
  assert.ok(codes.includes('unknown-ref'), `expected an unknown-ref error, got ${JSON.stringify(codes)}`);
});

const validPseudocode = {
  type: 'code', id: 'c-1', title: 'Outline', language: 'pseudocode', source: 'for each x in xs:\n  visit(x)',
};

test('[P18] tree ASCII rendering carries every node label and note, with diff glyphs for change markers', () => {
  const ascii = renderTreeAscii(validTree, new Map());
  assert.match(ascii, /src\//);
  assert.match(ascii, /index\.mjs/);
  assert.match(ascii, /entry point/);
  assert.match(ascii, /util\.mjs/);
  assert.match(ascii, /^\+ /m, 'added node gets a "+" gutter glyph');
  assert.match(ascii, /^- /m, 'removed node gets a "-" gutter glyph');
  assert.match(ascii, /[│├└]/, 'uses box-drawing branch glyphs');
});

test('[P18] the state diagram SVG canvas wraps in the shared diagram-canvas contract', () => {
  const svg = renderStateDiagram(validState);
  assert.match(svg, /^<div class="diagram-canvas">/);
  assert.match(svg, /<\/svg>\n<\/div>\n/);
  assert.ok(svg.includes('aria-hidden="true"'));
});

// --- HTML/Markdown parity on a real, fully-valid report: every source element must
// appear in both built artifacts. The golden fixture is read but never mutated on disk;
// a parsed copy is extended in memory with a section carrying the three new blocks.

let fixtureReport;
test.before(async () => { fixtureReport = JSON.parse(await readFile(FIXTURE, 'utf8')); });

function withNewViews() {
  const report = JSON.parse(JSON.stringify(fixtureReport));
  report.sections.push({ id: 'p18-views', title: 'New report views', blocks: [validTree, validState, validPseudocode] });
  return report;
}

function buildFixtureVariant(report) {
  validateReport(report);
  const evidenceBytes = new Map(report.evidence.filter((e) => e.kind === 'file').map((e) => [e.id, Buffer.from('x')]));
  return assemblePacket(report, { evidenceBytes, stylesheetBytes: Buffer.from('body{}') });
}

test('[P18] a report extended with the three new views still validates (additive, not breaking)', () => {
  assert.doesNotThrow(() => validateReport(withNewViews()));
});

test('[P18] markdown and HTML both carry every tree node label and note', () => {
  const { output } = buildFixtureVariant(withNewViews());
  const md = output.get('report.md').toString('utf8');
  const html = output.get('index.html').toString('utf8');
  const ascii = renderTreeAscii(validTree, new Map());
  assert.ok(md.includes(ascii), 'report.md must embed the exact tree-ascii bytes');
  assert.match(md, /\[tree-tr-1\]: #tree-tr-1/);
  assert.match(html, /id="tree-tr-1"/);
  assert.match(html, /id="tree-tr-1-t"/);
  for (const needle of ['src/', 'index.mjs', 'entry point', 'util.mjs']) {
    assert.ok(md.includes(needle), `markdown missing ${needle}`);
    assert.ok(html.includes(needle), `html missing ${needle}`);
  }
});

test('[P18] markdown and HTML both carry every state and transition label', () => {
  const { output } = buildFixtureVariant(withNewViews());
  const md = output.get('report.md').toString('utf8');
  const html = output.get('index.html').toString('utf8');
  assert.match(md, /\[diagram-dg-1\]: #diagram-dg-1/);
  assert.match(html, /id="diagram-dg-1"/);
  for (const s of validState.states) {
    assert.ok(md.includes(s.label), `markdown missing state ${s.label}`);
    assert.ok(html.includes(s.label), `html missing state ${s.label}`);
  }
  for (const t of validState.transitions) {
    assert.ok(md.includes(t.label), `markdown missing transition ${t.label}`);
    assert.ok(html.includes(t.label), `html missing transition ${t.label}`);
  }
});

test('[P18] markdown and HTML both carry the pseudocode source with no syntax-highlight spans', () => {
  const { output } = buildFixtureVariant(withNewViews());
  const md = output.get('report.md').toString('utf8');
  const html = output.get('index.html').toString('utf8');
  assert.ok(md.includes('for each x in xs:'));
  assert.ok(html.includes('for each x in xs:'));
  const htmlBlockStart = html.indexOf('for each x in xs:');
  const htmlBlockSlice = html.slice(Math.max(0, htmlBlockStart - 400), htmlBlockStart + 60);
  assert.ok(!/class="hl-/.test(htmlBlockSlice), 'pseudocode must render as plain monospace, no highlight spans');
});
