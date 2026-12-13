import { addNode, connect, createGraph } from "@n3rdw1z4rd/core/graph";
import { configure, createGraphEditor } from "@n3rdw1z4rd/core/smoke-ui/node-graph";
import "@n3rdw1z4rd/core/css/node-graph.css";
import { registerMyNodes } from "./my-nodes";

configure({
    register: registerMyNodes,
    worker: () => new Worker(new URL("./eval.worker.ts", import.meta.url), { type: "module" }),
    storageKey: null, // a fresh graph on every visit
    // what it starts with (and what reset loads): a range of numbers, doubled
    initial: (nodes) => {
        const graph = createGraph();
        const range = addNode(graph, nodes.get("list/range")!, [0, 0]);
        const double = addNode(graph, nodes.get("math/double")!, [300, 40]);
        connect(graph, nodes, { node: range.id, port: "numbers" }, { node: double.id, port: "value" });
        return graph;
    },
});

const editor = createGraphEditor({ brand: { label: "core", href: "../../graph/editor" } });
document.body.append(editor.el);
editor.start();
