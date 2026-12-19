# The graph editor

`@n3rdw1z4rd/core/smoke-ui/node-graph` is an editor for [graph documents](/graph/): nodes as DOM, wires as SVG, inline widgets, selection, groups, subgraphs, a code editor for every node, undo and redo, autosave, and evaluation in a Web Worker. It's the editor from [apparatus](https://github.com/n3rdw1z4rd/apparatus), pulled out so other projects can use it.

<iframe class="playground" src="/core/playground/graph-editor.html" title="the graph editor"></iframe>

<p class="playground-link"><a href="/core/playground/graph-editor.html" target="_blank">Open it on its own page</a>. Double-click the canvas to add a node; ✎ on a node shows its code.</p>

```bash
npm install @n3rdw1z4rd/core codemirror @codemirror/lang-javascript @codemirror/theme-one-dark @codemirror/view
```

The code panel uses CodeMirror, an optional peer dependency, loaded only when a code panel opens. Without it the rest of the editor works, and the panel says what to install. The editor is plain function calls, so your app doesn't need JSX set up.

## Setting it up

Three files: the page, the worker that evaluates the graph, and your node types, which both of them register. This is the source of the editor above:

::: code-group

<<< @/playground/graph-editor.ts [main.ts]

<<< @/playground/eval.worker.ts [eval.worker.ts]

<<< @/playground/my-nodes.ts [my-nodes.ts]

:::

Script nodes (the ones written in the editor) only ever run in the worker, so one stuck in a loop can't freeze the page: after 3 s without an answer the worker is replaced and script nodes are paused.

## What you get

- **Canvas:** pan (drag empty space, scroll), zoom (pinch, ⌘ / Ctrl + scroll), wire by dragging from a pin (drop on empty space to add a node there), box-select (Shift + drag), copy, cut, paste and duplicate (across tabs too), delete, enable and disable (`m`), per-node animation (⟳), resize.
- **Node states:** borders show ok, error, slow and skipped. Errors stay local, and a node's footer previews its output.
- **Selection:** the chain through the selection lights up both ways, nodes and wires.
- **Groups** (⌘ / Ctrl + G) and **subgraphs:** collapse a selection into a reusable node, go inside, edit it (every instance follows), come back out, expand it again.
- **Code:** ✎ on any node shows its source. Save a built-in as a custom version, or write new node types. Graphs carry their own scripts, and an imported graph's scripts wait until you trust them.
- **Undo and redo**, **autosave** (localStorage), **import and export** as JSON.

## Configuration

`configure(config)`, once, before anything else (one editor per page):

| Option | What it is |
|---|---|
| `worker` | starts the evaluation worker: `() => new Worker(…, { type: "module" })` |
| `register(registry)` | registers your node types (besides core's built-ins) |
| `initial(registry)` | the document to start with when nothing is saved, and what reset loads (default: empty) |
| `storageKey` | the localStorage key it autosaves under (`null`: no autosave) |
| `exportName` | the file name export saves as |

In the worker, `serveGraphEvaluation({ register, kinds })`. `kinds` are the [module kinds](/graph/#script-nodes) your script nodes may be, besides `run` nodes.

`createGraphEditor(options)`:

| Option | What it is |
|---|---|
| `brand` | `{ label, href?, title? }`: the name at the left of the toolbar |
| `toolbarEnd()` | your own toolbar items, at the right end |
| `plugins` | node body plugins (below) |
| `categoryColors` | header tints for your node categories (`{ physics: "#e8554e" }`) |
| `keys` | where its shortcuts (Delete, undo, <kbd>A</kbd> to add a node…) come from: `'page'` (the default), any key typed on the page outside a text field; or `'focus'`, only keys typed while the graph has the focus (a click gives it), for a graph that shares the page with other shortcuts |
| `resetTitle`, `help` | the reset button's tooltip; the help bar's text |

It returns `{ el, canvas, start(), settle() }`. `settle()` tidies and frames a freshly loaded graph.

## Extending it

**Node body plugins** draw something under a node's pins: a live view, a chart. apparatus's Viewport (a running physics scene) is one:

```ts
const chart: NodeBodyPlugin = {
    types: ["output/chart"],
    body: (node) => chartFor(node.id),   // keep it per node id: it's mounted again on rebuilds
    sized: (id) => chartFor(id),          // gets a resize grip; shown in a floating preview inside subgraphs
    defaultSize: [360, 240],
    refresh() { /* after every evaluation and selection change: read `results`, `selection`, … */ },
    dispose(id) { /* the node is gone */ },
};
createGraphEditor({ plugins: [chart] });
```

Give elements that handle their own pointer and wheel input the `graph-interactive` class, and the editor leaves those events alone.

**Previews** for your own value types (node footers, pin tooltips): `addPreviewer((value, preview) => isMyThing(value) ? "my thing" : undefined)`.

**State:** the editor's state is exported as `Signal`s and functions: `results`, `selection`, `status`, `runtimeErrors` (errors you report for nodes while running something), `picked` (`{ node, index }`: which item of a list node to name in its footer), `rootDoc()`, `edit(label, change)`, `undo()`, `openDocument(doc)`, `evaluateFrame(frame)` (per-frame evaluation of animated nodes), and more.

The stylesheet is `@n3rdw1z4rd/core/css/node-graph.css`. It includes core's reset and sets `:root` variables, so it's meant for a page that is the editor.
