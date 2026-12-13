const cleanupRegistry = new WeakMap<Node, Set<() => void>>();

/** Registers `cleanup` to run when `node` (or an ancestor) is passed to {@link unmount}. */
export function onCleanup(node: Node, cleanup: () => void): void {
    let callbacks = cleanupRegistry.get(node);

    if (!callbacks) {
        callbacks = new Set();
        cleanupRegistry.set(node, callbacks);
    }

    callbacks.add(cleanup);
}

/** Runs the cleanups registered on `node` and everything under it, then removes it from the DOM. */
export function unmount(node: Node): void {
    for (const child of Array.from(node.childNodes)) {
        unmount(child);
    }

    const callbacks = cleanupRegistry.get(node);

    if (callbacks) {
        for (const cleanup of callbacks) {
            cleanup();
        }

        cleanupRegistry.delete(node);
    }

    if (node.parentNode) {
        node.parentNode.removeChild(node);
    }
}
