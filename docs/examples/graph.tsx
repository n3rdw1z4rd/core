import { addNode, connect, createGraph, createNodeRegistry, defineNode, GraphEvaluator } from "@n3rdw1z4rd/core/graph";

export default async (el: HTMLElement) => {
    const nodes = createNodeRegistry(); // the built-ins
    nodes.register(defineNode({
        type: "math/double",
        inputs: { value: { type: "number", default: 1 } },
        outputs: { value: "number" },
        run: ({ value }) => ({ value: value * 2 }),
    }));

    const graph = createGraph();
    const range = addNode(graph, nodes.get("list/range")!, [0, 0], { end: 5 });
    const double = addNode(graph, nodes.get("math/double")!, [240, 0]);
    connect(graph, nodes, { node: range.id, port: "numbers" }, { node: double.id, port: "value" });

    // a list wired into a single-number input broadcasts: double runs once per number
    const { results } = await new GraphEvaluator(nodes).evaluate(graph);

    el.append(
        <pre style={{ margin: 0 }}>{[
            `range  → ${JSON.stringify(results.get(range.id)!.outputs.numbers)}`,
            `double → ${JSON.stringify(results.get(double.id)!.outputs.value)}`,
        ].join("\n")}</pre>,
    );
};
