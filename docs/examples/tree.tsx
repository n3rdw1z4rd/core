import { Signal } from "@n3rdw1z4rd/core";
import { Tree, type TreeNode } from "@n3rdw1z4rd/core/smoke-ui/components";

/** `list` with `change` applied to the node `id` */
const edit = (list: TreeNode[], id: string, change: (n: TreeNode) => TreeNode): TreeNode[] =>
    list.map((n) => (n.id === id ? change(n) : n.children ? { ...n, children: edit(n.children, id, change) } : n));

/** `list` with node `id` moved under `parent` (null: to the end of the top level) */
function move(list: TreeNode[], id: string, parent: string | null): TreeNode[] {
    let taken: TreeNode | undefined;
    const without = (l: TreeNode[]): TreeNode[] => l.flatMap((n) => {
        if (n.id === id) { taken = n; return []; }
        return [n.children ? { ...n, children: without(n.children) } : n];
    });
    const rest = without(list);
    if (!taken) return list;
    if (parent === null) return [...rest, taken];
    return edit(rest, parent, (n) => ({ ...n, children: [...(n.children ?? []), taken!] }));
}

export default (el: HTMLElement) => {
    const nodes = new Signal<TreeNode[]>([
        { id: "house", label: "House", info: "2 objects", children: [{ id: "walls", label: "Walls" }, { id: "roof", label: "Roof", hidden: true }] },
        { id: "garden", label: "Garden", children: [] },
        { id: "tree", label: "Tree" },
    ]);
    const selected = new Signal<string | null>("walls");

    el.append(
        <Tree label="Scene" nodes={nodes} selected={selected} filter
            onRename={(id, name) => nodes.set(edit(nodes.get(), id, (n) => ({ ...n, label: name })))}
            onToggleHidden={(id) => nodes.set(edit(nodes.get(), id, (n) => ({ ...n, hidden: !n.hidden })))}
            onMove={(id, parent) => nodes.set(move(nodes.get(), id, parent))} />,
        <p style={{ opacity: 0.7 }}>selected: {Signal.computed(() => selected.get() ?? "nothing")}</p>,
    );
};
