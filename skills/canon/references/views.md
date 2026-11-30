# Choosing a View

Explain with the smallest view that makes the point. A view is a picture of the code or the
system: a tree, a diagram, a diff, a table, a chart. Prose supports the view. It does not replace it.

These rules apply in a chat reply and in a Canon brief. The same question gets the same view in both.

## Rules

1. Answer the current question only. Keep only the files, calls, states, fields and boundaries that the
   answer needs. Leave out the rest, even when it is correct.
2. Put each view next to the one or two sentences it supports. Do not collect views at the end.
3. Use one view when one view is enough. Use several only when each answers a different part of the
   question. Never use every view type.
4. Use real names, real paths and real values. Do not invent sample labels.
5. When the point is what changes, show the change (a diff, or a tree with change markers), not the
   whole result.
6. Show the whole code only when most of it is new, when a part left out would hide order or ownership,
   or when the reader needs a target to copy.

## Pick the View

| The question is about | In a chat reply | In a brief (`report/v1` block) |
| --- | --- | --- |
| Logic or an algorithm | Fenced `text` block with pseudocode | `code` with `"language": "pseudocode"` |
| Which function calls which, in what order | Indented call tree | `tree` with `"kind": "call"` |
| UI structure, state owners, module boundaries | Indented component tree with notes | `tree` with `"kind": "component"` |
| Which file owns what; the shape of a refactor | Shallow file tree with `# notes` | `tree` with `"kind": "file"`, plus `change` markers for a refactor |
| Messages between services or actors over time | Numbered message list | `diagram` with `"kind": "sequence"` |
| States and the transitions between them | Transition table | `diagram` with `"kind": "state"` |
| A pipeline, with its gates | Numbered steps | `diagram` with `"kind": "flow"` |
| Layers and what each layer contains | Nested list | `diagram` with `"kind": "topology"` |
| What changes in existing code | Fenced `diff` block | `diff` |
| Old against new, side by side | Two short blocks | `comparison` |
| Numbers against a baseline or a budget | Small table | `chart` (`bar`, `comparison`, `quantiles`) or `metrics` |
| Facts across several items | Table | `table` |
| A choice between options | Short list of options with a recommendation | `decision` |

A tree in chat uses `├──`, `└──` and `│`, with a short `# note` on the rows that matter:

```text
src/render/
├── markdown.mjs   # agent artifact (report.md)
├── html.mjs       # human artifact, render policy 1
└── html-v2.mjs    # human artifact, render policy 2 (edition 2.1)
```

In a brief, a `tree` row's `note` is plain text: it cannot cite or link. Cite evidence with the tree
block's own `evidence` array.

## Chat or Brief

Answer in chat when one or two small views answer the question. Publish a brief when any of these is true:

- The answer needs more than about 30 lines, or more than three views.
- The reader needs to come back to it later, or share it, under a stable name.
- The views cite evidence, or the claims need verification bands.
- The answer is a design proposal, an audit, a root-cause analysis or a verification proof.

Do not write HTML by hand for a view that does not fit in chat. Publish a brief: it gives the reader a
checked page and the agent the same content as Markdown.
