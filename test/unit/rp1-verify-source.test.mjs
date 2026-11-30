// `canon verify <packet> --source <report.json>` for render-policy/1 packets. A policy/1 packet
// carries no source, so verify's independent rules cannot tell whether index.html and report.md
// say the source's words (render-policy-2.md "Known limits"). Each defect below is resealed
// (inventory, content ID, checksums) so the plain verify passes, and the test requires that only
// the rebuild from the given source refuses it. The red controls RV126-RV134 disable each part.
import assert from 'node:assert/strict';
import { cp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import test from 'node:test';
import { assemblePacket, buildPacket, loadRenderInputs } from '../../src/packet/build.mjs';
import { verifyPacketFull, verifyPacketWithSource } from '../../src/packet/reproduce.mjs';
import { sha256Hex } from '../../src/hash.mjs';
import { TOOL } from '../../src/policy.mjs';
import { FIXTURE, REPO, resealBundle, runCli, tempDir } from '../helpers.mjs';

const P1 = 'render-policy/1';
const SOURCES = [
  FIXTURE,
  join(REPO, 'fixtures/report/views-demo.report.json'),
  join(REPO, 'fixtures/specimen-v2/canon-specimen-v2.report.json'),
];
const fmt = (errors) => errors.map((e) => `${e.code} ${e.path}: ${e.message}`).join('\n');

async function build(t, source = FIXTURE, options = {}) {
  const out = join(await tempDir(t, 'canon-rv-src'), 'p');
  await buildPacket({ reportPath: source, outDir: out, renderPolicy: P1, ...options });
  return out;
}

// A copy of the packet with the first `from` in `file` replaced by `to`, resealed.
async function resealedChange(t, packet, file, from, to) {
  const dir = join(await tempDir(t, 'canon-rv-src-mut'), 'p');
  await cp(packet, dir, { recursive: true });
  const text = await readFile(join(dir, file), 'utf8');
  assert.ok(text.includes(from), `${file} must contain ${JSON.stringify(from)}`);
  await writeFile(join(dir, file), text.replace(from, to));
  await resealBundle(dir);
  return dir;
}

test('[RV-SRC] render-policy/1 packets rebuild from their source (three fixtures)', async (t) => {
  for (const source of SOURCES) {
    const r = await verifyPacketWithSource(await build(t, source), source);
    assert.equal(r.ok, true, `${relative(REPO, source)}:\n${fmt(r.errors)}`);
  }
});

// The programmatic API accepts a policy/1 stylesheet override. The policy/1 CSS rules allow
// `content` text and local() fonts, so a stylesheet can add words the source does not have;
// --source refuses every stylesheet but the shipped one, even a harmless comment.
for (const [name, extra] of [
  ['a comment', '/* house stylesheet */'],
  ['content text', '.title-meta dt::after{content:" (REVOKED) "}'],
  ['a local() font', '@font-face{font-family:"Libron";src:local("Wingdings");font-style:normal;font-weight:400;font-display:swap}'],
]) {
  test(`[RV-SRC] a packet with a stylesheet override (${name}) passes verify and fails --source`, async (t) => {
    const house = Buffer.concat([(await loadRenderInputs(P1)).stylesheetBytes, Buffer.from(`\n${extra}\n`)]);
    const packet = await build(t, FIXTURE, { stylesheetBytes: house });
    assert.equal((await verifyPacketFull(packet)).ok, true, fmt((await verifyPacketFull(packet)).errors));
    const r = await verifyPacketWithSource(packet, FIXTURE);
    assert.equal(r.ok, false);
    assert.equal(r.errors.length, 1, fmt(r.errors));
    assert.match(r.errors[0].path, /^assets\/[0-9a-f]{64}\.css$/);
    assert.match(r.errors[0].message, /the source cannot vouch for this page/);
  });
}

for (const file of ['index.html', 'report.md']) {
  test(`[RV-SRC] a resealed word change in ${file} passes verify and fails --source`, async (t) => {
    const dir = await resealedChange(t, await build(t), file, 'immutable', 'mutable');
    assert.equal((await verifyPacketFull(dir)).ok, true, 'the independent rules alone must not see the change');
    const r = await verifyPacketWithSource(dir, FIXTURE);
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors.map((e) => [e.code, e.path]), [['reproduction', file]], fmt(r.errors));
  });
}

test('[RV-SRC] a packet sealed by another canon version rebuilds with its recorded manifest.build values', async (t) => {
  // Build in a private copy whose package.json carries another version, so that version is
  // rendered into index.html by the real renderer, not patched in afterwards.
  const other = TOOL.version === '9.9.9' ? '9.9.8' : '9.9.9';
  const tree = await tempDir(t, 'canon-rv-src-version');
  await cp(join(REPO, 'src'), join(tree, 'src'), { recursive: true });
  const pkg = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
  await writeFile(join(tree, 'package.json'), `${JSON.stringify({ ...pkg, version: other }, null, 2)}\n`);
  await writeFile(join(tree, 'run.mjs'), "import { buildPacket } from './src/packet/build.mjs';\nawait buildPacket({ reportPath: process.argv[2], outDir: process.argv[3], renderPolicy: 'render-policy/1' });\n");
  const out = join(tree, 'p');
  const run = spawnSync(process.execPath, [join(tree, 'run.mjs'), FIXTURE, out], { cwd: tree, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.build.version, other);
  assert.ok((await readFile(join(out, 'index.html'), 'utf8')).includes(`canon ${other}`), 'the other version must be in the page');
  const r = await verifyPacketWithSource(out, FIXTURE);
  assert.equal(r.ok, true, fmt(r.errors));
});

// A font swapped for other bytes and resealed (new font asset name, its @font-face url, new
// stylesheet asset name, the page's href). Policy/1 verify does not read font contents, and a
// crafted font can show other glyphs than the page's characters, so --source must refuse it.
test('[RV-SRC] a resealed packet that embeds another font passes verify and fails --source', async (t) => {
  const dir = join(await tempDir(t, 'canon-rv-src-font'), 'p');
  await cp(await build(t), dir, { recursive: true });
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  const font = manifest.files.find((f) => f.path.endsWith('.woff2')).path;
  const css = manifest.files.find((f) => f.path.endsWith('.css')).path;
  const bytes = Buffer.concat([await readFile(join(dir, font)), Buffer.from([0])]);
  const swapped = `assets/${sha256Hex(bytes)}.woff2`;
  await writeFile(join(dir, swapped), bytes);
  await rm(join(dir, font));
  const sheet = (await readFile(join(dir, css), 'utf8')).replace(font.slice('assets/'.length), swapped.slice('assets/'.length));
  const newCss = `assets/${sha256Hex(Buffer.from(sheet))}.css`;
  await writeFile(join(dir, newCss), sheet);
  await rm(join(dir, css));
  const page = await readFile(join(dir, 'index.html'), 'utf8');
  assert.ok(page.includes(css));
  await writeFile(join(dir, 'index.html'), page.replaceAll(css, newCss));
  const renamed = { [font]: swapped, [css]: newCss };
  manifest.files = manifest.files.map((f) => ({ ...f, path: renamed[f.path] ?? f.path })).sort((a, b) => (a.path < b.path ? -1 : 1));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  await resealBundle(dir);
  assert.equal((await verifyPacketFull(dir)).ok, true, fmt((await verifyPacketFull(dir)).errors));
  const r = await verifyPacketWithSource(dir, FIXTURE);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), [newCss], fmt(r.errors));
  assert.match(r.errors[0].message, /the source cannot vouch for this page/);
});

// The recorded tool a reproduction passes is held to the policy/2 build-metadata rules, so
// no manifest.build value reaches index.html unchecked.
test('[RV-SRC] a recorded render-policy/1 tool with an invalid version is refused before rendering', async () => {
  const inputs = await loadRenderInputs(P1);
  const report = JSON.parse(await readFile(FIXTURE, 'utf8'));
  assert.throws(
    () => assemblePacket(report, { evidenceBytes: new Map(), ...inputs, renderPolicy: P1, tool: { ...TOOL, version: '1.0.0<b>' } }),
    (err) => err.code === 'build-metadata',
  );
});

// A report/v1 file evidence item records no digest, so a packet built from the same source
// beside other evidence bytes has the same sourceSha256. --source reads the evidence beside the
// given source, as canon build does, and refuses the packet, for either policy.
for (const policy of [P1, 'render-policy/2']) {
  test(`[RV-SRC] a ${policy} packet built beside other evidence fails --source`, async (t) => {
    const copy = await tempDir(t, 'canon-rv-src-ev');
    await cp(join(REPO, 'fixtures/report'), copy, { recursive: true });
    const report = JSON.parse(await readFile(FIXTURE, 'utf8'));
    const item = report.evidence.find((e) => e.kind === 'file' && e.mediaType === 'text/plain');
    await writeFile(join(copy, item.path), 'FORGED: other evidence bytes\n');
    const out = join(await tempDir(t, 'canon-rv-src-ev-out'), 'p');
    await buildPacket({ reportPath: join(copy, relative(join(REPO, 'fixtures/report'), FIXTURE)), outDir: out, renderPolicy: policy });
    assert.equal((await verifyPacketFull(out)).ok, true);
    assert.equal((await verifyPacketWithSource(out, join(copy, relative(join(REPO, 'fixtures/report'), FIXTURE)))).ok, true, 'beside its own evidence it passes');
    const r = await verifyPacketWithSource(out, FIXTURE);
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors.map((e) => e.path), [`evidence ${item.id}`], fmt(r.errors));
  });
}

test('[RV-SRC] a source whose evidence files are not beside it is refused', async (t) => {
  const packet = await build(t);
  const lone = join(await tempDir(t, 'canon-rv-src-lone'), 'source.report.json');
  await cp(FIXTURE, lone);
  const r = await verifyPacketWithSource(packet, lone);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), ['source'], fmt(r.errors));
  assert.match(r.errors[0].message, /does not load as canon build loads it/);
});

test('[RV-SRC] a symlinked source is refused, as canon build refuses it', async (t) => {
  const packet = await build(t);
  const dir = await tempDir(t, 'canon-rv-src-link');
  await cp(join(REPO, 'fixtures/report/evidence'), join(dir, 'evidence'), { recursive: true });
  const link = join(dir, 'source.report.json');
  await symlink(FIXTURE, link);
  const r = await verifyPacketWithSource(packet, link);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), ['source'], fmt(r.errors));
  assert.match(r.errors[0].message, /symbolic links are not followed/);
});

test('[RV-SRC] a source that is not the packet\'s source is refused by its digest', async (t) => {
  const r = await verifyPacketWithSource(await build(t), SOURCES[1]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), ['manifest.json#/report/sourceSha256'], fmt(r.errors));
  assert.match(r.errors[0].message, /views-demo\.report\.json is not this packet's source/);
});

test('[RV-SRC] --source checks a render-policy/2 packet by its source digest, and is refused together with --reissue-of', async (t) => {
  const p2 = join(await tempDir(t, 'canon-rv-src-p2'), 'p');
  await buildPacket({ reportPath: FIXTURE, outDir: p2, renderPolicy: 'render-policy/2' });
  const own = await verifyPacketWithSource(p2, FIXTURE);
  assert.equal(own.ok, true, fmt(own.errors));
  const other = await verifyPacketWithSource(p2, SOURCES[1]);
  assert.equal(other.ok, false);
  assert.deepEqual(other.errors.map((e) => e.path), ['manifest.json#/report/sourceSha256'], fmt(other.errors));
  const both = runCli(['verify', p2, '--source', FIXTURE, '--reissue-of', p2]);
  assert.equal(both.status, 2, both.stderr);
  assert.match(both.stderr, /--source and --reissue-of are separate checks/);
});

test('[RV-SRC] canon verify --source exits 0 on a match and 1 on a resealed change', async (t) => {
  const packet = await build(t);
  const ok = runCli(['verify', packet, '--source', FIXTURE]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^OK sha256-[0-9a-f]{64} .*; rebuilds from /);
  const changed = await resealedChange(t, packet, 'index.html', 'immutable', 'mutable');
  assert.equal(runCli(['verify', changed]).status, 0, 'plain verify passes the resealed change');
  const bad = runCli(['verify', changed, '--source', FIXTURE]);
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stderr, /^FAIL reproduction index\.html: index\.html differs from the rebuild of /);
});
