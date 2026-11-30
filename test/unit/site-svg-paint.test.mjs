// SVG paint coverage, derived from built outputs: every drawn SVG shape gets its fill or stroke
// from a rule in the stylesheet its page links, and no rule paints a <g>. A shape without a rule
// is drawn black, and a fill on a <g> passes down to the text inside it (white node titles on
// white boxes in site bundles, fixed with this test).
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildPacket } from '../../src/packet/build.mjs';
import { RENDER_POLICIES } from '../../src/policy.mjs';
import { buildSiteBundle } from '../../src/site/build.mjs';
import { REPO, tempDir } from '../helpers.mjs';

const REPORTS = [
  'fixtures/report/phase1-review.report.json',
  'fixtures/report/views-demo.report.json',
  'fixtures/specimen-v2/canon-specimen-v2.report.json',
];
const SITES = [
  'fixtures/site/first-slice.site-input.json',
  'fixtures/site/views-demo.site-input.json',
  'fixtures/specimen-sitrep-v2/canon-specimen-sitrep-v2.site-input.json',
];
const DRAWN = new Set(['rect', 'text', 'line', 'path', 'polygon', 'polyline', 'circle', 'ellipse', 'tspan']);

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else out.push(p);
  }
  return out;
}

// Flat rules with comments removed; at-rule preludes (@media, @layer) are dropped and their
// inner rules kept, so a rule inside @media still counts.
export function cssRules(text) {
  const out = [];
  const stack = [];
  let buf = '';
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') { stack.push(buf.trim()); buf = ''; }
    else if (ch === '}') {
      const prelude = stack.pop() ?? '';
      if (!prelude.startsWith('@')) out.push({ selector: prelude, body: buf });
      buf = '';
    } else if (ch === ';' && stack.length === 0) buf = '';
    else buf += ch;
  }
  return out;
}

const paints = (body) => /(?:^|[;\s])(?:fill|stroke)\s*:/.test(body);
// The classes of a selector's subject: its last compound selector.
const subjectClasses = (sel) => [...(sel.trim().split(/\s*[\s>+~]\s*/).pop() ?? '').matchAll(/\.([\w-]+)/g)].map((m) => m[1]);

// Returns the defects of one page: drawn shapes no rule paints, and rules that paint a <g>.
export function paintDefects(html, css) {
  const rules = cssRules(css + [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n'));
  const painted = new Set();
  for (const r of rules) if (paints(r.body)) for (const sel of r.selector.split(',')) for (const c of subjectClasses(sel)) painted.add(c);
  const unpainted = [];
  const groupClasses = new Set();
  const drawnClasses = new Set();
  let drawnCount = 0;
  for (const svg of html.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    for (const m of svg[0].matchAll(/<([a-z]+)\b([^>]*)>/g)) {
      const [, tag, attrs] = m;
      const classes = (attrs.match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean);
      if (tag === 'g') { classes.forEach((c) => groupClasses.add(c)); continue; }
      if (!DRAWN.has(tag)) continue;
      drawnCount += 1;
      classes.forEach((c) => drawnClasses.add(c));
      const attrPaint = /\b(?:fill|stroke)="(?!none")/.test(attrs);
      if (!attrPaint && !classes.some((c) => painted.has(c))) unpainted.push(`<${tag} class="${classes.join(' ')}">`);
    }
  }
  const groupPaint = [...groupClasses].filter((c) => painted.has(c) && !drawnClasses.has(c)).map((c) => `.${c} on <g>`);
  return { drawnCount, unpainted: [...new Set(unpainted)], groupPaint };
}

async function pagesOf(dir) {
  const all = await files(dir);
  const pages = [];
  for (const f of all.filter((p) => p.endsWith('.html'))) {
    const html = await readFile(f, 'utf8');
    let css = '';
    for (const m of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) css += await readFile(join(dirname(f), m[1]), 'utf8');
    pages.push({ file: f.slice(dir.length + 1), html, css });
  }
  return pages;
}

async function builtOutputs(t) {
  const root = await tempDir(t, 'svg-paint');
  const out = [];
  for (const rel of REPORTS) {
    for (const renderPolicy of RENDER_POLICIES) {
      const outDir = join(root, `${rel.replace(/\W+/g, '-')}-${renderPolicy.replace(/\W+/g, '-')}`);
      await buildPacket({ reportPath: join(REPO, rel), outDir, renderPolicy });
      out.push({ name: `${rel} (${renderPolicy})`, dir: outDir });
    }
  }
  for (const rel of SITES) {
    const outDir = join(root, rel.replace(/\W+/g, '-'));
    await buildSiteBundle({ sitePath: join(REPO, rel), outDir });
    out.push({ name: rel, dir: outDir });
  }
  return out;
}

test('[SVG-PAINT] every drawn SVG shape in every built output has a fill or stroke rule, and no rule paints a <g>', async (t) => {
  let drawn = 0;
  for (const { name, dir } of await builtOutputs(t)) {
    const pages = await pagesOf(dir);
    assert.ok(pages.length > 0, `${name}: no HTML page`);
    for (const page of pages) {
      assert.ok(page.css.length > 0, `${name} ${page.file}: no linked stylesheet`);
      const d = paintDefects(page.html, page.css);
      drawn += d.drawnCount;
      assert.deepEqual(d.unpainted, [], `${name} ${page.file}: drawn shapes without a fill or stroke rule`);
      assert.deepEqual(d.groupPaint, [], `${name} ${page.file}: rules that paint a <g> and so its text`);
    }
  }
  assert.ok(drawn > 500, `only ${drawn} drawn shapes: the fixtures no longer exercise the renderers`);
});

test('[SVG-PAINT] the check detects an unpainted shape and a painted <g>', () => {
  const html = '<svg><g class="n"><rect class="box"/><text class="title">A</text></g><path class="edge" fill="none"/></svg>';
  assert.deepEqual(paintDefects(html, '.box{fill:#fff}.title{fill:#000}.edge{stroke:#000}'), { drawnCount: 3, unpainted: [], groupPaint: [] });
  assert.deepEqual(paintDefects(html, '.box{fill:#fff}').unpainted, ['<text class="title">', '<path class="edge">'], 'fill="none" alone does not paint a shape');
  assert.deepEqual(paintDefects(html, '.box{fill:#fff}.title{fill:#000}.n{fill:#fff}').groupPaint, ['.n on <g>']);
  assert.deepEqual(paintDefects(html, '@media print{.box{fill:#fff}.title{fill:#000}.edge{stroke:#000}}').unpainted, []);
  assert.deepEqual(paintDefects(html, '.n .title{fill:#000}.box{stroke:#000}.edge{stroke:#000}').unpainted, [], 'a descendant selector paints its subject');
});
