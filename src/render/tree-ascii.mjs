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
// so a citation renders as its literal "[label]" text rather than a link.
export function plainTextInline(value, evidence) {
  if (typeof value === 'string') return value;
  return value.map((seg) => {
    if (typeof seg === 'string') return seg;
    if (Object.hasOwn(seg, 'text')) return seg.text;
    if (Object.hasOwn(seg, 'code')) return seg.code;
    if (Object.hasOwn(seg, 'em')) return seg.em;
    if (Object.hasOwn(seg, 'strong')) return seg.strong;
    if (Object.hasOwn(seg, 'cite')) return `[${evidence.get(seg.cite).label}]`;
    if (Object.hasOwn(seg, 'link')) return seg.link.text;
    throw new Error('unreachable: validated inline segment');
  }).join('');
}

export function renderTreeAscii(block, evidence) {
  const lines = [];
  const extend = { '├── ': '│   ', '└── ': '    ', '': '' };
  const renderNode = (node, prefix, connector) => {
    const glyph = CHANGE_GLYPH[node.change] ?? ' ';
    const note = node.note ? ` — ${plainTextInline(node.note, evidence)}` : '';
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
