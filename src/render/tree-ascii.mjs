// Shared ASCII box-drawing renderer for the `tree` block (report/v1). Both
// render/markdown.mjs (fenced code block) and render/html.mjs/html-v2.mjs
// (<pre><code>) embed the exact same bytes this module produces, so HTML/Markdown
// parity for a tree block holds by construction rather than by convention.
//
// Layout: a 2-column change gutter ("+ "/"- "/"~ "/"  ") precedes the usual
// `│ ├── └──` branch glyphs, so a tree with `change` markers reads as a
// diff-shaped refactor view without any colour.

const CHANGE_GLYPH = { added: '+', removed: '-', changed: '~' };

// Flatten an Inline value to plain text: a tree row is monospace box-drawing art,
// which can never host a real link or citation, so report/v1 validation rejects
// "cite"/"link" segments in a tree node's note (src/report/validate.mjs
// TREE_NOTE_KINDS). A tree block cites evidence through its own top-level
// `evidence` array instead (same convention as chart/diagram).
export function plainTextInline(value) {
  if (typeof value === 'string') return value;
  return value.map((seg) => {
    if (typeof seg === 'string') return seg;
    if (Object.hasOwn(seg, 'text')) return seg.text;
    if (Object.hasOwn(seg, 'code')) return seg.code;
    if (Object.hasOwn(seg, 'em')) return seg.em;
    if (Object.hasOwn(seg, 'strong')) return seg.strong;
    throw new Error('unreachable: validated inline segment');
  }).join('');
}

export function renderTreeAscii(block) {
  const lines = [];
  const extend = { '├── ': '│   ', '└── ': '    ', '': '' };
  const renderNode = (node, prefix, connector) => {
    const glyph = CHANGE_GLYPH[node.change] ?? ' ';
    const note = node.note ? ` — ${plainTextInline(node.note)}` : '';
    lines.push(`${glyph} ${prefix}${connector}${node.label}${note}`);
    const children = node.children ?? [];
    const childPrefix = prefix + extend[connector];
    children.forEach((child, i) => {
      const last = i === children.length - 1;
      renderNode(child, childPrefix, last ? '└── ' : '├── ');
    });
  };
  renderNode(block.root, '', '');
  return lines.join('\n');
}
