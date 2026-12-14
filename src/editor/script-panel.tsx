import { Signal } from '../signal';
import { onCleanup } from '../smoke-ui/cleanup';
import { Icon } from '../smoke-ui/components/Icon';
import { ask } from '../smoke-ui/components/Sheet';
import type { EditorSession } from './session';
import type { ProjectStore } from './store';

type View = import('codemirror').EditorView;

/**
 * The script editor: a script component's source in CodeMirror, in the half of the screen the
 * inspector uses. It compiles as you type (after a short pause): if the source compiles, the
 * component is redefined at once, in the running game, keeping its components' values; if it
 * doesn't, the error shows and the last version that compiled keeps running. The source is saved
 * with the project (Save).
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

    private readonly host: HTMLElement;
    private readonly title: HTMLElement;
    private readonly status: HTMLElement;
    private view: View | null = null;
    private loading: Promise<View | null> | null = null;
    private timer = 0;
    // set while the panel puts a script's source into the view, so that isn't taken as an edit
    private loadingSource = false;
    private store: ProjectStore | null = null;

    constructor(private readonly session: EditorSession) {
        this.title = <strong className="editor-script-title" /> as HTMLElement;
        this.status = <div className="editor-script-status" role="status" /> as HTMLElement;
        this.host = <div className="editor-script-code" /> as HTMLElement;
        this.node = (
            <aside className="editor-script" aria-label="Script editor">
                <div className="editor-script-head">
                    <Icon name="code" />
                    {this.title}
                    <button type="button" className="editor-icon-button" title="Delete this component from the project" onClick={() => void this.deleteCurrent()}>
                        <Icon name="trash" />
                    </button>
                    <button type="button" className="editor-icon-button" title="Close (Esc)" onClick={() => this.close()}>
                        <Icon name="close" />
                    </button>
                </div>
                {this.host}
                {this.status}
            </aside>
        ) as HTMLElement;
        this.node.addEventListener('keydown', (e) => {
            // (CodeMirror takes Escape itself to close its pop-ups)
            if (e.key === 'Escape' && !e.defaultPrevented) {
                e.preventDefault();
                e.stopPropagation();
                this.close();
            }
            // keys typed here are for the code, not the editor's shortcuts
            e.stopPropagation();
        });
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
        this.script.set(name);
        this.title.textContent = `${name}.js`;
        const known = this.session.scriptErrors.get().find((e) => e.component === name);
        this.error.set(known ? known.message : '');
        this.showStatus();
        const view = await this.editorView();
        if (!view || this.script.get() !== name) return;
        this.loadingSource = true;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source }, selection: { anchor: 0 } });
        this.loadingSource = false;
        view.focus();
    }

    /** Closes the panel, compiling first what was typed. */
    close(): void {
        this.flush();
        this.script.set(null);
    }

    /** Compiles now what's waiting to be compiled. */
    flush(): void {
        if (!this.timer) return;
        clearTimeout(this.timer);
        this.timer = 0;
        void this.compile();
    }

    dispose(): void {
        clearTimeout(this.timer);
        this.view?.destroy();
    }

    private async compile(): Promise<void> {
        const name = this.script.get();
        if (!name || !this.view) return;
        const source = this.view.state.doc.toString();
        const error = await this.session.editScript(name, source);
        if (this.script.get() !== name) return;
        this.error.set(error ? error.message : '');
        this.showStatus();
    }

    private changed(): void {
        if (this.loadingSource) return;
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
        if (this.view) return Promise.resolve(this.view);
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
            this.view = new EditorView({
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
            return this.view;
        })();
        return this.loading;
    }
}
