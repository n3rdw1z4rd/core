# Graphs and evaluation

`@n3rdw1z4rd/core/graph` is a node graph document format with typed pins, node types (built in, or written as scripts) and a lazy, memoized evaluator. It has no DOM, so it runs in a page, a worker or Node. [The graph editor](/graph/editor) edits its documents.

<Demo name="graph" height="90px" />

<<< @/examples/graph.tsx

## Pins and lists

- **Pins are typed:** `number`, `vec2`, `color`, `string`, `boolean`, `any`, or your own with `portTypes.define()`. `T[]` is a list of `T`.
- **Lists broadcast:** a list wired into a single-value input runs the node once per item. Several lists pair up, and the longest wins.
- **`multi` inputs** take any number of wires.

## Evaluation

- **Lazy and local:** only what the output nodes need is evaluated, and results are memoized between evaluations.
- **Errors stay put:** a node that throws gets an error without stopping the rest. A `multi` input leaves out a source that failed, and nodes downstream are marked `skipped`.
- **Disabled and animated nodes:** nodes can be `disabled`, and `animate` nodes run again every frame (`evaluate(graph, { frame })`).

## Node types

A node has **inputs** (wired, or set by a widget when not), **params** (widgets only) and **outputs** (what `run` returns):

```ts
import { defineNode } from "@n3rdw1z4rd/core/graph";

defineNode({
    type: "math/lerp",
    inputs: { a: "number", b: { type: "number", default: 1 } },
    params: { t: { type: "number", default: 0.5, min: 0, max: 1, step: 0.05 } },
    outputs: { value: "number" },
    run: ({ a, b }, { t }) => ({ value: a + (b - a) * t }),
});
```

### Script nodes

A node type can also be an ES module with the same exports. `compileNodeScript(type, source)` turns it into a node type, and every built-in carries an equivalent `source`, so an editor can show any node's code and let you fork it:

```js
export const title = "Double";
export const inputs = { value: { type: "number", default: 1 } };
export const outputs = { value: "number" };
export function run({ value }, params, ctx) { return { value: value * 2 }; }
```

A host can declare its own **module kinds** (`compileNodeScript(type, source, { kinds })`): a module that exports hooks instead of `run` (say, an `update(self, dt)` the host calls every frame) becomes a node whose `run` the host provides, typically one that outputs the node's params and source for the host to run later. [apparatus](https://github.com/n3rdw1z4rd/apparatus)'s behaviours (`setup`, `step`, `enter` and `exit` on a physics body) are one.

## Subgraphs

`collapseToSubgraph(graph, nodes, ids, title)` turns a selection into a reusable node type: the wires crossing the selection become its pins. `expandSubgraph()` undoes it, and `registerSubgraphs()` restores the types from a saved document.

## Documents

Documents are plain JSON (`{ format: "n3rdw1z4rd.graph", nodes, links, … }`) holding nodes, links, groups, subgraph definitions and embedded scripts. `normalizeGraph()` checks one you've loaded and fills in what's missing.
