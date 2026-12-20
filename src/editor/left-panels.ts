// The editor's left side: the scene hierarchy above the project's files, with a divider to drag
// between them, and a title on each that folds it. The split and what's folded are kept.

const KEY = 'n3rdw1z4rd-editor-left';

interface LeftPrefs {
    /** the hierarchy's share of the height, 0..1 */
    split: number;
    sceneFolded: boolean;
    filesFolded: boolean;
}

const DEFAULTS: LeftPrefs = { split: 0.5, sceneFolded: false, filesFolded: false };
const MIN = 0.15;

function load(): LeftPrefs {
    try {
        const p = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as LeftPrefs;
        p.split = Math.min(1 - MIN, Math.max(MIN, Number(p.split) || DEFAULTS.split));
        return p;
    } catch {
        return { ...DEFAULTS };
    }
}

function store(p: LeftPrefs): void {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* not kept */ }
}

function pane(title: string, body: HTMLElement, onFold: () => void): { node: HTMLElement; button: HTMLButtonElement } {
    const node = document.createElement('section');
    node.className = 'editor-pane';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'editor-pane-title';
    button.innerHTML = `<span class="editor-pane-caret" aria-hidden="true">▾</span>`;
    button.append(title);
    button.addEventListener('click', onFold);
    const content = document.createElement('div');
    content.className = 'editor-pane-body';
    content.append(body);
    node.append(button, content);
    return { node, button };
}

/**
 * Puts `scene` above `files` in one panel, split by a divider; returns the panel. The panel's
 * `data-scene-folded` / `data-files-folded` attributes say what's folded.
 */
export function leftPanels(scene: HTMLElement, files: HTMLElement): HTMLElement {
    const prefs = load();
    const node = document.createElement('div');
    node.className = 'editor-left';

    const apply = () => {
        const both = !prefs.sceneFolded && !prefs.filesFolded;
        top.node.style.flex = prefs.sceneFolded ? '0 0 auto' : both ? `${prefs.split} 1 0` : '1 1 0';
        bottom.node.style.flex = prefs.filesFolded ? '0 0 auto' : both ? `${1 - prefs.split} 1 0` : '1 1 0';
        node.toggleAttribute('data-scene-folded', prefs.sceneFolded);
        node.toggleAttribute('data-files-folded', prefs.filesFolded);
        top.button.setAttribute('aria-expanded', String(!prefs.sceneFolded));
        bottom.button.setAttribute('aria-expanded', String(!prefs.filesFolded));
        splitter.hidden = !both;
        splitter.setAttribute('aria-valuenow', String(Math.round(prefs.split * 100)));
    };
    const change = (p: Partial<LeftPrefs>) => {
        Object.assign(prefs, p);
        store(prefs);
        apply();
    };

    const top = pane('Scene', scene, () => change({ sceneFolded: !prefs.sceneFolded }));
    const bottom = pane('Files', files, () => change({ filesFolded: !prefs.filesFolded }));
    top.node.classList.add('editor-pane-scene');
    bottom.node.classList.add('editor-pane-files');

    const splitter = document.createElement('div');
    splitter.className = 'editor-splitter';
    splitter.tabIndex = 0;
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-orientation', 'horizontal');
    splitter.setAttribute('aria-label', 'Resize the scene and files');
    splitter.setAttribute('aria-valuemin', String(MIN * 100));
    splitter.setAttribute('aria-valuemax', String((1 - MIN) * 100));
    const setSplit = (v: number) => change({ split: Math.min(1 - MIN, Math.max(MIN, v)) });
    splitter.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        splitter.setPointerCapture(e.pointerId);
        const r = node.getBoundingClientRect();
        const move = (ev: PointerEvent) => setSplit((ev.clientY - r.top) / Math.max(1, r.height));
        const up = () => {
            splitter.removeEventListener('pointermove', move);
            splitter.removeEventListener('pointerup', up);
            splitter.removeEventListener('pointercancel', up);
        };
        splitter.addEventListener('pointermove', move);
        splitter.addEventListener('pointerup', up);
        splitter.addEventListener('pointercancel', up);
    });
    splitter.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 0.1 : 0.03;
        if (e.key === 'ArrowUp') setSplit(prefs.split - step);
        else if (e.key === 'ArrowDown') setSplit(prefs.split + step);
        else return;
        e.preventDefault();
    });

    node.append(top.node, splitter, bottom.node);
    apply();
    return node;
}
