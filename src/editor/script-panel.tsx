import { Signal } from '../signal';
import { onCleanup } from '../smoke-ui/cleanup';
import { Icon } from '../smoke-ui/components/Icon';
import { ask } from '../smoke-ui/components/Sheet';
import type { GraphDoc } from '../graph';
import { GraphConversionError, graphOfScript, graphToScript, keepGraph, splitScript } from '../engine/visual';
import { GraphView } from './graph-view';
import type { EditorSession } from './session';
import type { ProjectStore } from './store';

type View = import('codemirror').EditorView;

/** the two ways to see a script */
export type ScriptView = 'code' | 'graph';

const VIEW_KEY = 'core-editor-script-view';

/**
 * The script editor: a script component's source in CodeMirror, in the half of the screen the
 * inspector uses. It compiles as you type (after a short pause): if the source compiles, the
 * component is redefined at once, in the running game, keeping its components' values; if it
 * doesn't, the error shows and the last version that compiled keeps running. The source is saved
 * with the project (Save).
 *
 * Code | Graph in its header switches to the graph view, the same script as a node graph (see
 * `visualNodes`): each change there is turned into the script's code. A script made in the graph
 * keeps its graph in a comment at its end, which the code view doesn't show; code written or
 * edited by hand is turned into a graph if the graph can show it (see `codeToGraph`).
 *
 * CodeMirror is an optional peer dependency of core: the panel loads it when it first opens and
 * says what to install if it isn't there.
 *
 * @category Editor
 */
export class ScriptPanel {
    readonly node: HTMLElement;
    /** the script being edited, or null when the panel is closed */
    readonly script = new Signal<string | null>(null);
    /** what the last compile said: '' for fine, else the error */
    readonly error = new Signal('');
    /** called for Ctrl+S in the code (the editor saves the project) */
    onSave: (() => void) | null = null;
    /** called after the script is deleted from the panel */
    onDelete: ((name: string) => void) | null = null;
    /** ms to wait after typing stops before compiling */
    delay = 400;
    /** which view the panel shows: the code or the graph (remembered for next time) */
    readonly view = new Signal<ScriptView>(readView());
    /** the graph view (its node graph editor loads the first time it's shown) */
    readonly graph = new GraphView();

    private readonly host: HTMLElement;
    private readonly title: HTMLElement;
    private readonly status: HTMLElement;
    private codeView: View | null = null;
    private loading: Promise<View | null> | null = null;
    private timer = 0;
    // set while the panel puts a script's source into the view, so that isn't taken as an edit
    private loadingSource = false;
    private store: ProjectStore | null = null;
    /** the script's whole source as it is now: what the views show and what's compiled */
    private source = '';
    private readonly codeButton: HTMLButtonElement;
    private readonly graphButton: HTMLButtonElement;

    constructor(private readonly session: EditorSession) {
        this.title = <strong className="editor-script-title" /> as HTMLElement;
        this.status = <div className="editor-script-status" role="status" /> as HTMLElement;
        this.host = <div className="editor-script-code" /> as HTMLElement;
        this.codeButton = <button type="button" title="Show the script as code" onClick={() => void this.setView('code')}>Code</button> as HTMLButtonElement;
        this.graphButton = <button type="button" title="Show the script as a node graph" onClick={() => void this.setView('graph')}>Graph</button> as HTMLButtonElement;
        this.graph.onChange = (graph) => this.graphChanged(graph);
        this.node = (
            <aside className="editor-script" aria-label="Script editor">
                <div className="editor-script-head">
                    <Icon name="code" />
                    {this.title}
                    <div className="editor-script-views" role="group" aria-label="View">
                        {this.codeButton}
                        {this.graphButton}
                    </div>
                    <button type="button" className="editor-icon-button" title="Delete this component from the project" onClick={() => void this.deleteCurrent()}>
                        <Icon name="trash" />
                    </button>
                    <button type="button" className="editor-icon-button" title="Close (Esc)" onClick={() => this.close()}>
                        <Icon name="close" />
                    </button>
                </div>
                {this.host}
                {this.graph.node}
                {this.status}
            </aside>
        ) as HTMLElement;
        this.node.addEventListener('keydown', (e) => {
            const inGraph = this.graph.node.contains(e.target as Node);
            // (CodeMirror takes Escape itself to close its pop-ups; in the graph, Escape first
            // clears the selection)
            if (e.key === 'Escape' && !e.defaultPrevented && !(inGraph && this.graph.hasSelection())) {
                e.preventDefault();
                e.stopPropagation();
                this.close();
                return;
            }
            // keys typed in the code are for the code, not the editor's shortcuts; the graph's
            // shortcuts listen on the page, so its keys go on (the editor leaves keys from the
            // panel alone)
            if (!inGraph) e.stopPropagation();
        });
        onCleanup(this.node, this.view.subscribe((v) => {
            this.codeButton.setAttribute('aria-pressed', String(v === 'code'));
            this.graphButton.setAttribute('aria-pressed', String(v === 'graph'));
            this.host.hidden = v !== 'code';
            if (v === 'code') this.graph.hide();
            try { localStorage.setItem(VIEW_KEY, v); } catch { /* not kept */ }
        }));
        // the project's input actions are the Input node's choices
        onCleanup(this.node, session.project.subscribe(() => this.graph.setActions(this.actions())));
        onCleanup(this.node, this.script.subscribe((name) => this.node.classList.toggle('editor-script-open', name !== null)));
        onCleanup(this.node, this.error.subscribe(() => this.showStatus()));
        // another project opened, or the script deleted elsewhere: close
        onCleanup(this.node, session.project.subscribe((p) => {
            const name = this.script.get();
            if (!name) return;
            if (p?.store !== this.store) {
                clearTimeout(this.timer);
                this.timer = 0;
                this.script.set(null);
            } else if (!session.scripts().includes(name)) this.close();
        }));
    }

    private showStatus(): void {
        const msg = this.error.get();
        this.status.textContent = msg || (this.script.get() ? 'Compiled: running in the scene.' : '');
        this.status.classList.toggle('editor-script-error', !!msg);
    }

    /** Whether the panel is out. */
    get showing(): boolean {
        return this.script.get() !== null;
    }

    /** Opens a script of the open project in the panel. */
    async open(name: string): Promise<void> {
        this.flush();
        const source = await this.session.scriptSource(name);
        this.store = this.session.project.get()?.store ?? null;
        this.source = source;
        this.script.set(name);
        this.title.textContent = `${name}.js`;
        const known = this.session.scriptErrors.get().find((e) => e.component === name);
        this.error.set(known ? known.message : '');
        this.showStatus();
        if (this.view.get() === 'graph') {
            // a script the graph can't show opens as code, saying why
            const shown = await this.showGraph(false);
            if (shown || this.script.get() !== name) return;
        }
        await this.showCode(true);
    }

    /** Switches between the code and the graph of the open script. */
    async setView(view: ScriptView): Promise<void> {
        if (view === this.view.get() && (view === 'code' || !this.graph.node.hidden)) return;
        this.flush();
        if (!this.script.get()) {
            this.view.set(view);
            return;
        }
        if (view === 'graph') await this.showGraph(true);
        else await this.showCode(true);
    }

    /** the code view, showing the code without the graph kept at its end */
    private async showCode(focus: boolean): Promise<void> {
        const name = this.script.get();
        this.view.set('code');
        const view = await this.editorView();
        if (!view || this.script.get() !== name) return;
        const { code, graph } = splitScript(this.source);
        const text = graph ? code : this.source;
        if (view.state.doc.toString() !== text) {
            this.loadingSource = true;
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 } });
            this.loadingSource = false;
        }
        if (focus) view.focus();
    }

    /**
     * The graph view. If the graph can't show the code, this asks (when `asking`) whether to keep
     * the code or go back to the graph kept from before it was edited, and returns false if the
     * code view stays.
     */
    private async showGraph(asking: boolean): Promise<boolean> {
        const name = this.script.get();
        if (!name) return false;
        let graph: GraphDoc;
        try {
            graph = graphOfScript(this.source, this.actions()).graph;
        } catch (error) {
            if (!(error instanceof GraphConversionError)) throw error;
            const kept = splitScript(this.source).graph;
            const why = `The graph can't show this code: ${error.message}.`;
            if (!asking) {
                this.error.set(this.error.get() || `Opened as code. ${why}`);
                return false;
            }
            const answer = await ask('Show as a graph?', kept
                ? `${why} You can keep the code as it is, or go back to the graph as it was before the code was edited by hand: the code's changes since then are lost.`
                : `${why} The graph view shows code that uses fields, the entity's position, rotation and scale, time, input, maths and "if".`,
                kept
                    ? [{ label: 'Keep the code', value: 'code' }, { label: 'Go back to the graph', value: 'graph', danger: true }]
                    : [{ label: 'OK', value: 'code' }]);
            if (answer !== 'graph' || !kept || this.script.get() !== name) return false;
            graph = kept;
            this.source = graphToScript(kept);
            void this.compile();
        }
        if (this.script.get() !== name) return false;
        this.view.set('graph');
        await this.graph.show(graph, this.actions());
        return true;
    }

    /** a change made in the graph: it becomes the script's code */
    private graphChanged(graph: GraphDoc): void {
        if (!this.script.get()) return;
        try {
            this.source = graphToScript(graph);
        } catch (error) {
            this.error.set(error instanceof Error ? error.message : String(error));
            return;
        }
        this.schedule();
    }

    /** the project's input actions */
    private actions(): string[] {
        return Object.keys(this.session.project.get()?.doc.settings.input ?? {});
    }

    /** Closes the panel, compiling first what was typed. */
    close(): void {
        this.flush();
        this.script.set(null);
    }

    /** Compiles now what's waiting to be compiled. */
    flush(): Promise<void> {
        if (!this.timer) return Promise.resolve();
        clearTimeout(this.timer);
        this.timer = 0;
        return this.compile();
    }

    dispose(): void {
        clearTimeout(this.timer);
        this.codeView?.destroy();
        this.graph.dispose();
    }

    private async compile(): Promise<void> {
        const name = this.script.get();
        if (!name) return;
        const source = this.source;
        const error = await this.session.editScript(name, source);
        if (this.script.get() !== name) return;
        this.error.set(error ? error.message : '');
        this.showStatus();
    }

    /** the code was edited */
    private changed(): void {
        if (this.loadingSource || !this.codeView) return;
        this.source = keepGraph(this.codeView.state.doc.toString(), this.source);
        this.schedule();
    }

    /** compiles after a short pause */
    private schedule(): void {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
            this.timer = 0;
            void this.compile();
        }, this.delay);
    }

    private async deleteCurrent(): Promise<void> {
        const name = this.script.get();
        if (!name) return;
        const users = [...this.session.world].filter((e) => name in e.userData.components).length;
        const what = users ? `${users} ${users === 1 ? 'entity in this scene has' : 'entities in this scene have'} it: those components stay, as saved, but won't run.` : 'No entity in this scene uses it.';
        const answer = await ask(`Delete ${name}?`, `This takes the ${name} component out of the project. ${what}`, [
            { label: 'Cancel', value: 'no' },
            { label: 'Delete', value: 'yes', danger: true },
        ]);
        if (answer !== 'yes' || this.script.get() !== name) return;
        clearTimeout(this.timer);
        this.timer = 0;
        this.script.set(null);
        this.session.deleteScript(name);
        this.onDelete?.(name);
    }

    private editorView(): Promise<View | null> {
        if (this.codeView) return Promise.resolve(this.codeView);
        this.loading ??= (async () => {
            this.host.textContent = 'Loading the code editor…';
            let cm;
            try {
                cm = await Promise.all([
                    import('codemirror'),
                    import('@codemirror/lang-javascript'),
                    import('@codemirror/theme-one-dark'),
                    import('@codemirror/view'),
                ]);
            } catch (error) {
                console.error(error);
                this.host.textContent = 'The script editor needs CodeMirror: npm install codemirror @codemirror/lang-javascript @codemirror/theme-one-dark @codemirror/view';
                return null;
            }
            const [{ EditorView, basicSetup }, { javascript }, { oneDark }, { keymap }] = cm;
            this.host.textContent = '';
            this.codeView = new EditorView({
                parent: this.host,
                doc: '',
                extensions: [
                    keymap.of([{ key: 'Mod-s', run: () => { this.flush(); this.onSave?.(); return true; } }]),
                    basicSetup,
                    javascript(),
                    oneDark,
                    EditorView.updateListener.of((u) => { if (u.docChanged) this.changed(); }),
                    EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, Consolas, monospace' } }),
                ],
            });
            return this.codeView;
        })();
        return this.loading;
    }
}

function readView(): ScriptView {
    try {
        return localStorage.getItem(VIEW_KEY) === 'graph' ? 'graph' : 'code';
    } catch {
        return 'code';
    }
}
