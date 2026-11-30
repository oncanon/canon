// render-policy-2.md R11: verify = independent rules + reproduction.
//
// verify.mjs checks a packet against rules it derives on its own and imports nothing from
// the builder or renderer. It cannot tell whether the page's words are report.json's words.
// For a render-policy/2 packet this module closes that gap: it validates report.json as
// report/v1, rebuilds the packet from it (evidence bytes from the packet's own evidence
// files, renderer inputs from the shipped defaults, tool values from manifest.build) and
// requires every file and the manifest identity to be byte-identical. A packet verifies
// only when both pass. So, once released, render-policy/2's output for a given source is
// frozen: a rendering change needs render-policy/3.
//
// A render-policy/1 packet carries no source, so verify alone cannot compare its words with
// anything (render-policy-2.md "Known limits"). `canon verify <packet> --source <report.json>`
// closes that gap on request for a packet sealed from the shipped stylesheet and fonts:
// verifyPacketWithSource rebuilds the policy/1 packet from the given source, the evidence
// files beside it and those inputs, and requires the same byte identity. It reads no rule into verify.mjs, so the
// frozen policy/1 rules and content IDs stay as they are.
//
// This module may import the builder and renderer; verify.mjs must not.
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { canonicalBytes } from '../canonical-json.mjs';
import { sha256Hex } from '../hash.mjs';
import { RENDER_POLICY_1, RENDER_POLICY_2 } from '../policy.mjs';
import { parseReportText, validateReport } from '../report/validate.mjs';
import { verifySiteBundle } from '../site/verify.mjs';
import { assemblePacket, BuildError, fontFacePrefix, loadEvidence, policy1ReproductionInputs, reproductionRenderInputs } from './build.mjs';
import { reissueRelationFindings, verifyPacket } from './verify.mjs';

const finding = (path, message) => ({ code: 'reproduction', path, message });

async function readJson(dir, name) {
  return JSON.parse(await readFile(join(dir, name), 'utf8'));
}

// Rebuild a render-policy/2 packet and compare. Returns { ok, errors, output } where
// output is the rebuilt path -> bytes map (null when the rebuild could not run). Reports
// the first differing file only: one difference already means the packet is not what its
// source renders to.
export async function reproducePacket(packetDir) {
  const fail = (path, message) => ({ ok: false, errors: [finding(path, message)], output: null });
  let manifest;
  try {
    manifest = await readJson(packetDir, 'manifest.json');
  } catch (err) {
    return fail('manifest.json', `manifest.json is unreadable: ${err.message}`);
  }
  const build = manifest.build ?? {};
  if (build.renderPolicy !== RENDER_POLICY_2) return fail('manifest.json#/build/renderPolicy', `reproduction applies to ${RENDER_POLICY_2} packets only`);

  let report;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(join(packetDir, 'report.json')));
    report = validateReport(parseReportText(text, { label: 'report.json' }));
  } catch (err) {
    return fail('report.json', `report.json is not a valid report/v1 source: ${err.message}`);
  }

  const evidence = await packetEvidenceBytes(packetDir, manifest, report);
  if (evidence.error) return fail(evidence.error.path, evidence.error.message);

  let rebuilt;
  try {
    const inputs = reproductionRenderInputs();
    rebuilt = assemblePacket(report, {
      evidenceBytes: evidence.bytes,
      stylesheetBytes: inputs.stylesheetBytes,
      fontAssets: inputs.fontAssets,
      lockups: inputs.lockups,
      renderPolicy: RENDER_POLICY_2,
      reissueOf: manifest.report?.reissueOf ?? null,
      tool: { name: build.tool, version: build.version, securityPolicy: build.securityPolicy },
    });
  } catch (err) {
    return fail('report.json', `report.json does not rebuild: ${err.message}`);
  }
  return compareRebuild(packetDir, manifest, rebuilt, 'report.json');
}

// The packet's evidence files for the source's file evidence, by the manifest's relations.
// Returns { bytes } or { error: { path, message } }.
async function packetEvidenceBytes(packetDir, manifest, report) {
  const relations = new Map((Array.isArray(manifest.evidence) ? manifest.evidence : []).map((r) => [r?.id, r]));
  const bytes = new Map();
  for (const item of report.evidence) {
    if (item.kind !== 'file') continue;
    const path = relations.get(item.id)?.path;
    if (typeof path !== 'string' || !/^evidence\/[0-9a-f]{64}\.(?:txt|csv|json)$/.test(path)) {
      return { error: { path: 'manifest.json#/evidence', message: `no packet evidence file for source evidence ${JSON.stringify(item.id)}` } };
    }
    try {
      bytes.set(item.id, await readFile(join(packetDir, path)));
    } catch (err) {
      return { error: { path, message: `evidence file for ${JSON.stringify(item.id)} is unreadable: ${err.message}` } };
    }
  }
  return { bytes };
}

// Every file, the manifest identity and checksums.json of the packet must equal the rebuild.
// Reports the first differing file only: one difference already means the packet is not
// what its source renders to. `source` names the source in the messages.
async function compareRebuild(packetDir, manifest, rebuilt, source) {
  // Files in the packet's own inventory order, then any the rebuild adds, then the
  // manifest identity (everything but contentId) and checksums.json.
  const stored = (Array.isArray(manifest.files) ? manifest.files : []).map((f) => f?.path).filter((p) => typeof p === 'string');
  const paths = [...new Set([...stored, ...[...rebuilt.output.keys()].filter((p) => p !== 'manifest.json' && p !== 'checksums.json')])];
  for (const path of paths) {
    const want = rebuilt.output.get(path);
    if (!want) return { ok: false, errors: [finding(path, `${path} is not produced by rebuilding ${source}`)], output: rebuilt.output };
    const have = await readFile(join(packetDir, path)).catch(() => null);
    if (!have || !have.equals(want)) {
      return { ok: false, errors: [finding(path, `${path} differs from the rebuild of ${source} (first differing file)`)], output: rebuilt.output };
    }
  }
  const { contentId: _stored, ...storedIdentity } = manifest;
  const { contentId: _rebuilt, ...rebuiltIdentity } = rebuilt.manifest;
  if (!canonicalBytes(storedIdentity).equals(canonicalBytes(rebuiltIdentity))) {
    return { ok: false, errors: [finding('manifest.json', `the manifest identity differs from the rebuild of ${source}`)], output: rebuilt.output };
  }
  const checksums = await readFile(join(packetDir, 'checksums.json')).catch(() => null);
  if (!checksums || !checksums.equals(rebuilt.output.get('checksums.json'))) {
    return { ok: false, errors: [finding('checksums.json', `checksums.json differs from the rebuild of ${source}`)], output: rebuilt.output };
  }
  return { ok: true, errors: [], output: rebuilt.output };
}

// The renderer inputs a render-policy/1 packet is rebuilt from: the shipped ones
// (policy1ReproductionInputs), never the packet's own. A stylesheet can add text through
// `content` and a font can show other glyphs than the page's characters, so a packet whose
// stylesheet asset (the @font-face lines, fontFacePrefix, then the stylesheet) is not the
// shipped one cannot be vouched for by its source, and is refused with that reason.
async function policy1RenderInputs(packetDir, manifest) {
  const css = (Array.isArray(manifest.files) ? manifest.files : []).filter((f) => typeof f?.path === 'string' && /^assets\/[0-9a-f]{64}\.css$/.test(f.path));
  if (css.length !== 1) return { error: { path: 'manifest.json#/files', message: `expected one stylesheet asset, found ${css.length}` } };
  const bytes = await readFile(join(packetDir, css[0].path));
  const shipped = policy1ReproductionInputs();
  if (!bytes.equals(Buffer.concat([fontFacePrefix(shipped.fontAssets), shipped.stylesheetBytes]))) {
    return { error: { path: css[0].path, message: `the stylesheet and fonts are not the ones canon ships for ${RENDER_POLICY_1}; a stylesheet can add words and a font can change glyphs, so the source cannot vouch for this page` } };
  }
  return shipped;
}

// Check a packet against a report/v1 source the caller gives: the packet must be what
// `canon build <source>` produces. The source must be the one the packet was sealed from: its
// canonical bytes hash to manifest.report.sourceSha256. A report/v1 file evidence item records
// no digest, so each evidence file is read beside the source as the build reads it (baseDir,
// loadEvidence) and must equal the packet's evidence file. A
// render-policy/1 packet carries no source, so it is then rebuilt from this one and
// compared. A render-policy/2 packet carries its source, and verifyPacketFull has already
// rebuilt it from that, so the digest is the whole check: a store of mixed policies can
// take --source on every packet. That makes this safe only after verifyPacketFull, so it is
// not exported: verifyPacketWithSource is the entry point. Same result shape as reproducePacket.
async function reproduceFromSource(packetDir, sourceBytes, { label = 'the source', baseDir }) {
  const fail = (path, message) => ({ ok: false, errors: [finding(path, message)], output: null });
  let manifest;
  try {
    manifest = await readJson(packetDir, 'manifest.json');
  } catch (err) {
    return fail('manifest.json', `manifest.json is unreadable: ${err.message}`);
  }
  const build = manifest.build ?? {};
  if (build.renderPolicy !== RENDER_POLICY_1 && build.renderPolicy !== RENDER_POLICY_2) return fail('manifest.json#/build/renderPolicy', `--source knows ${RENDER_POLICY_1} and ${RENDER_POLICY_2} packets, not ${JSON.stringify(build.renderPolicy)}`);

  let report;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes);
    report = validateReport(parseReportText(text, { label }));
  } catch (err) {
    return fail('source', `${label} is not a valid report/v1 source: ${err.message}`);
  }
  const digest = sha256Hex(canonicalBytes(report));
  if (digest !== manifest.report?.sourceSha256) {
    return fail('manifest.json#/report/sourceSha256', `${label} is not this packet's source: its canonical SHA-256 is ${digest}, the packet records ${manifest.report?.sourceSha256}`);
  }

  let sourceEvidence;
  try {
    sourceEvidence = await loadEvidence(report, baseDir);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return fail('source', `the evidence of ${label} does not load as canon build loads it: ${err.message}`);
  }
  const evidence = await packetEvidenceBytes(packetDir, manifest, report);
  if (evidence.error) return fail(evidence.error.path, evidence.error.message);
  for (const item of report.evidence) {
    if (item.kind === 'file' && !evidence.bytes.get(item.id).equals(sourceEvidence.get(item.id))) {
      return fail(`evidence ${item.id}`, `the packet's evidence file for ${JSON.stringify(item.id)} differs from ${item.path} beside ${label}`);
    }
  }
  if (build.renderPolicy === RENDER_POLICY_2) return { ok: true, errors: [], output: null };
  const inputs = await policy1RenderInputs(packetDir, manifest);
  if (inputs.error) return fail(inputs.error.path, inputs.error.message);

  let rebuilt;
  try {
    rebuilt = assemblePacket(report, {
      evidenceBytes: evidence.bytes,
      stylesheetBytes: inputs.stylesheetBytes,
      fontAssets: inputs.fontAssets,
      renderPolicy: RENDER_POLICY_1,
      tool: { name: build.tool, version: build.version, securityPolicy: build.securityPolicy },
    });
  } catch (err) {
    return fail('source', `${label} does not rebuild: ${err.message}`);
  }
  return compareRebuild(packetDir, manifest, rebuilt, label);
}

// The full verify every caller uses: the independent rules, then, for a render-policy/2
// packet that passes them, reproduction. Same result shape as verifyPacket.
export async function verifyPacketFull(packetDir) {
  const result = await verifyPacket(packetDir);
  if (!result.ok) return result;
  const policy = await readJson(packetDir, 'manifest.json').then((m) => m?.build?.renderPolicy, () => null);
  if (policy !== RENDER_POLICY_2) return result;
  const repro = await reproducePacket(packetDir);
  return repro.ok ? result : { ...result, ok: false, errors: [...result.errors, ...repro.errors] };
}

// `canon verify <packet> --source <report.json>`: the full verify, then, for a packet that
// passes it, the check against the given source (reproduceFromSource). Same result shape as
// verifyPacket.
export async function verifyPacketWithSource(packetDir, sourcePath) {
  const result = await verifyPacketFull(packetDir);
  if (!result.ok) return result;
  let bytes;
  let baseDir;
  try {
    bytes = await readFile(sourcePath);
    baseDir = await realpath(dirname(resolve(sourcePath)));
  } catch (err) {
    return { ...result, ok: false, errors: [finding('source', `${sourcePath} is unreadable: ${err.message}`)] };
  }
  const repro = await reproduceFromSource(packetDir, bytes, { label: sourcePath, baseDir });
  return repro.ok ? result : { ...result, ok: false, errors: [...result.errors, ...repro.errors] };
}

// site/verify.mjs's verifyArtifact, with packets given the full verify. Site bundles are
// unchanged (verifySiteBundle).
export async function verifyArtifactFull(dir) {
  const schema = await readJson(dir, 'manifest.json').then((m) => m?.schema, () => null);
  if (schema === 'site-bundle/v1') return verifySiteBundle(dir);
  return verifyPacketFull(dir);
}

// R8: `canon verify <new> --reissue-of <old>`. Both packets pass their full verify
// (including reproduction for a policy/2 packet); the new packet's rebuilt report.md must
// equal the old packet's report.md byte for byte; reissueOf, source digests and evidence
// inventories must hold (reissueRelationFindings, shared with the build).
export async function verifyReissue(newDir, oldDir) {
  const errors = [];
  const next = await verifyPacketFull(newDir);
  const prev = await verifyPacketFull(oldDir);
  for (const e of next.errors) errors.push({ ...e, path: `new:${e.path}` });
  for (const e of prev.errors) errors.push({ ...e, path: `old:${e.path}` });
  const nm = await readJson(newDir, 'manifest.json').catch(() => null);
  const om = await readJson(oldDir, 'manifest.json').catch(() => null);
  if (!nm || !om) {
    errors.push({ code: 'reissue', path: 'manifest.json', message: 'both packets need a readable manifest.json' });
    return { ok: false, errors, contentId: nm?.contentId ?? null, reissueOf: om?.contentId ?? null };
  }
  let nmd = await readFile(join(newDir, 'report.md')).catch(() => null);
  if (nm.build?.renderPolicy === RENDER_POLICY_2) {
    const repro = await reproducePacket(newDir);
    nmd = repro.output?.get('report.md') ?? null;
  }
  const omd = await readFile(join(oldDir, 'report.md')).catch(() => null);
  errors.push(...reissueRelationFindings({ manifest: nm, reportMd: nmd }, { manifest: om, reportMd: omd }));
  return { ok: errors.length === 0, contentId: nm.contentId, reissueOf: om.contentId, errors };
}
