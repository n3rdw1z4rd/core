import type { GraphDoc } from '../graph';
import { visualNodes } from '../engine/visual';

type NodeGraph = typeof import('../smoke-ui/node-graph');

/** a worker that answers the node graph editor without evaluating anything (the graph is turned into code instead) */
const IDLE_WORKER = `postMessage({ t: 'ready' });
onmessage = (e) => {
    const m = e.data;
    if (m.t === 'eval') postMessage({ t: 'result', id: m.id, order: [], results: [] });
    else if (m.t === 'compile') postMessage({ t: 'compiled', id: m.id, type: m.type, error: 'not in the graph view' });
};`;

// the node graph editor is one per page: it's set up once, with the graph view's nodes only
let setup: Promise<NodeGraph> | null = null;
let actionsNow: string[] = [];

function nodeGraph(): Promise<NodeGraph> {
    setup ??= import('../smoke-ui/node-graph').then((ng) => {
        ng.configure({
            register(registry) {
                for (const def of registry.all()) registry.unregister(def.type);
                for (const spec of visualNodes(actionsNow)) registry.register(spec);
            },
            worker: () => new Worker(URL.createObjectURL(new Blob([IDLE_WORKER], { type: 'text/javascript' }))),
            storageKey: null,
        });
        return ng;
    });
    return setup;
}

/**
 * The graph view of a script component, in the script editor: core's node graph editor showing
 * the graph view's nodes (see `visualNodes`). Each change to the graph is passed to
 * {@link onChange}, which turns it into the script's code.
 *
 * The node graph editor's styles are in `@n3rdw1z4rd/core/css/node-graph.css`, which the page
 * has to load.
 *
 * @category Editor
 */
export class GraphView {
    readonly node: HTMLElement;
    /** called with the graph after each change you make in it (not after {@link show}) */
    onChange: ((graph: GraphDoc) => void) | null = null;

    private ng: NodeGraph | null = null;
    private canvas: InstanceType<NodeGraph['GraphCanvas']> | null = null;
    private showing = false;
    // set while the view puts a graph in, so that isn't taken as an edit
    private loading = false;
    private stop: (() => void) | null = null;
    private disposed = false;

    constructor() {
        this.node = <div className="editor-graph" hidden /> as HTMLElement;
    }

    /** Shows a graph, with `actions` (the project's input actions) in the Input node's list. */
    async show(graph: GraphDoc, actions: readonly string[]): Promise<void> {
        const ng = await this.load();
        if (!ng || this.disposed) return;
        this.setActions(actions, graph);
        this.loading = true;
        ng.replace(structuredClone(graph));
        ng.selection.set(new Set());
        this.loading = false;
        this.showing = true;
        this.node.hidden = false;
        // once drawn: move nodes that overlap apart (a graph made from code is laid out by
        // guessing their sizes) and frame them. That's not an edit: the code stays as it is
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        this.loading = true;
        this.canvas?.unstack();
        this.loading = false;
        this.canvas?.fit();
    }

    /** Lets go of the node graph editor (which is one per page and stays loaded). */
    dispose(): void {
        this.disposed = true;
        this.hide();
        this.stop?.();
        this.stop = null;
        this.canvas?.el.remove();
    }

    /** Hides the view (the graph stays in the node graph editor until another is shown). */
    hide(): void {
        this.showing = false;
        this.node.hidden = true;
    }

    /** Whether nodes are selected in the graph (Escape clears them first). */
    hasSelection(): boolean {
        return !!this.ng && this.showing && this.ng.selection.get().size > 0;
    }

    /** The graph as it is now in the view. */
    current(): GraphDoc | null {
        return this.ng ? structuredClone(this.ng.rootDoc()) : null;
    }

    /** Updates the Input node's list of actions (keeping any the graph already uses). */
    setActions(actions: readonly string[], graph: GraphDoc | null = this.current()): void {
        const used = graph ? graph.nodes.filter((n) => n.type === 'game/input').map((n) => String(n.values.action ?? '')) : [];
        const next = [...new Set([...actions, ...used].filter(Boolean))];
        if (next.join('\n') === actionsNow.join('\n')) return;
        actionsNow = next;
        const ng = this.ng;
        if (!ng) return;
        const input = visualNodes(actionsNow).find((s) => s.type === 'game/input')!;
        ng.registry.unregister(input.type);
        ng.registry.register(input);
        ng.typesRevision.set(ng.typesRevision.get() + 1);
    }

    private async load(): Promise<NodeGraph | null> {
        if (this.ng) return this.ng;
        let ng: NodeGraph;
        try {
            ng = await nodeGraph();
        } catch (error) {
            console.error(error);
            this.node.textContent = 'The graph view could not be loaded.';
            return null;
        }
        if (this.ng) return this.ng;
        this.ng = ng;
        this.canvas = new ng.GraphCanvas({
            keys: 'focus',
            categoryColors: { value: '#4a5a78', field: '#7a5a2a', game: '#2f6b5a', math: '#4f4f6b', logic: '#6b3f5a', do: '#7a3a3a' },
        });
        this.node.append(this.canvas.el);
        this.stop = ng.docRevision.subscribe(() => {
            if (this.loading || !this.showing) return;
            this.onChange?.(structuredClone(ng.rootDoc()));
        });
        return ng;
    }
}
