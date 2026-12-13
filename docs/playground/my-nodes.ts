import { defineNode, type NodeRegistry } from "@n3rdw1z4rd/core/graph";

// registered in the page (for pins and widgets) and in the worker (where nodes run)
export function registerMyNodes(registry: NodeRegistry): void {
    registry.register(defineNode({
        type: "math/double",
        title: "Double",
        category: "math",
        inputs: { value: { type: "number", default: 1 } },
        outputs: { value: "number" },
        run: ({ value }) => ({ value: value * 2 }),
    }));
}
