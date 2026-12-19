import { Signal } from '../signal';
import { Sheet } from '../smoke-ui/components/Sheet';
import { injectStyle } from '../smoke-ui/components/style';
import type { UnityAsset, UnityContents } from '../engine/unity';

/** What to import from a Unity package: prefabs and models, by their Unity paths. */
export interface UnityChoice {
    prefabs: string[];
    models: string[];
}

type Tab = 'prefabs' | 'models';

/** `Assets/Pack/Prefabs/Props/SM_Crate.prefab` → `Props/SM_Crate` (what's left past the kind's folder) */
function shortName(path: string): string {
    const parts = path.replace(/^Assets\//, '').split('/');
    const at = parts.findIndex((p, i) => i > 0 && /^(prefabs?|models?|meshes)$/i.test(p));
    const rest = at >= 0 ? parts.slice(at + 1) : parts.slice(1);
    return rest.join('/').replace(/\.[^./]+$/, '');
}

/**
 * Asks what to import from a Unity package: its prefabs and models, in a searchable list with a
 * tick for each. Resolves to the paths ticked, or null if cancelled. The textures and materials
 * they use come with them.
 */
export function chooseUnityImport(fileName: string, contents: UnityContents): Promise<UnityChoice | null> {
    injectStyle('n3rdw1z4rd-unity-import', UNITY_IMPORT_CSS);
    return new Promise((resolve) => {
        const open = new Signal(true);
        const tab = new Signal<Tab>(contents.prefabs.length ? 'prefabs' : 'models');
        const ticked: Record<Tab, Set<string>> = { prefabs: new Set(), models: new Set() };
        const lists: Record<Tab, UnityAsset[]> = { prefabs: contents.prefabs, models: contents.models };
        let answer: UnityChoice | null = null;

        const search = <input type="search" className="editor-unity-search" placeholder="Search" aria-label="Search" /> as HTMLInputElement;
        const list = <div className="editor-unity-list" role="list" /> as HTMLElement;
        const count = <span className="editor-unity-count" /> as HTMLElement;
        const importButton = <button type="button" className="smoke-ask-button primary">Import</button> as HTMLButtonElement;
        const tabButton = (t: Tab, label: string) => {
            const b = <button type="button" onClick={() => { tab.set(t); }}>{label} ({lists[t].length})</button> as HTMLButtonElement;
            tab.subscribe((v) => b.setAttribute('aria-pressed', String(v === t)));
            b.disabled = !lists[t].length;
            return b;
        };

        const shown = () => {
            const q = search.value.trim().toLowerCase();
            return lists[tab.get()].filter((a) => !q || a.path.toLowerCase().includes(q));
        };
        const showCount = () => {
            const p = ticked.prefabs.size;
            const m = ticked.models.size;
            count.textContent = p || m ? `${p} prefab${p === 1 ? '' : 's'}, ${m} model${m === 1 ? '' : 's'} ticked` : 'Nothing ticked';
            importButton.disabled = !p && !m;
        };
        const render = () => {
            const set = ticked[tab.get()];
            const items = shown();
            list.replaceChildren(...items.slice(0, 2000).map((a) => {
                const box = <input type="checkbox" checked={set.has(a.path)} /> as HTMLInputElement;
                box.addEventListener('change', () => {
                    if (box.checked) set.add(a.path);
                    else set.delete(a.path);
                    showCount();
                });
                return <label className="editor-unity-item" role="listitem" title={a.path}>{box}<span>{shortName(a.path)}</span></label>;
            }));
            if (!items.length) list.append(<p className="editor-unity-empty">{search.value ? 'Nothing matches.' : 'None in this package.'}</p>);
            showCount();
        };
        const tickShown = (on: boolean) => {
            const set = ticked[tab.get()];
            for (const a of shown()) {
                if (on) set.add(a.path);
                else set.delete(a.path);
            }
            render();
        };
        search.addEventListener('input', render);
        tab.subscribe(render);

        const other = contents.other.length;
        const summary = `${contents.prefabs.length} prefabs, ${contents.models.length} models, ${contents.materials.length} materials and ${contents.textures.length} textures.`
            + (other ? ` ${other} other file${other === 1 ? '' : 's'} (scenes, scripts, shaders…) can't be imported.` : '');
        importButton.addEventListener('click', () => {
            answer = { prefabs: [...ticked.prefabs], models: [...ticked.models] };
            open.set(false);
        });
        const sheet = Sheet({
            title: `Import ${fileName}`,
            open,
            width: '44rem',
            children: (
                <div className="editor-unity">
                    <p className="editor-unity-summary">{summary} Pick what to import: the textures and materials they use come with them.</p>
                    <div className="editor-unity-bar">
                        <div className="editor-unity-tabs" role="group" aria-label="Show">{tabButton('prefabs', 'Prefabs')}{tabButton('models', 'Models')}</div>
                        {search}
                        <button type="button" className="smoke-ask-button" onClick={() => tickShown(true)}>Tick all shown</button>
                        <button type="button" className="smoke-ask-button" onClick={() => tickShown(false)}>Untick</button>
                    </div>
                    {list}
                    <div className="smoke-ask-buttons editor-unity-foot">
                        {count}
                        <button type="button" className="smoke-ask-button" onClick={() => open.set(false)}>Cancel</button>
                        {importButton}
                    </div>
                </div>
            ),
        }) as HTMLDialogElement;
        open.subscribe((on) => {
            if (on) return;
            sheet.remove();
            resolve(answer);
        });
        search.focus();
    });
}

const UNITY_IMPORT_CSS = /* css */ `
.editor-unity { display: flex; flex-direction: column; gap: 10px; height: min(70vh, 640px); }
.editor-unity-summary { margin: 0; color: var(--smoke-fg-muted); line-height: 1.4; }
.editor-unity-bar { display: flex; gap: 6px; align-items: center; }
.editor-unity-tabs { display: flex; border: 1px solid var(--smoke-border); border-radius: 4px; overflow: hidden; }
.editor-unity-tabs > button { font: inherit; color: var(--smoke-fg-muted); background: transparent; border: 0; padding: 5px 10px; cursor: pointer; }
.editor-unity-tabs > button + button { border-left: 1px solid var(--smoke-border); }
.editor-unity-tabs > button[aria-pressed="true"] { background: var(--smoke-accent); color: #fff; }
.editor-unity-tabs > button:disabled { opacity: 0.4; cursor: default; }
.editor-unity-search { flex: 1; min-width: 0; font: inherit; color: inherit; background: var(--smoke-bg); border: 1px solid var(--smoke-border); border-radius: 4px; padding: 5px 8px; }
.editor-unity-list { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--smoke-border); border-radius: 4px; padding: 4px 0; }
.editor-unity-item { display: flex; align-items: center; gap: 8px; padding: 3px 10px; cursor: pointer; white-space: nowrap; }
.editor-unity-item:hover { background: color-mix(in srgb, var(--smoke-fg) 8%, transparent); }
.editor-unity-item > span { overflow: hidden; text-overflow: ellipsis; }
.editor-unity-empty { margin: 10px; color: var(--smoke-fg-muted); }
.editor-unity-foot { align-items: center; }
.editor-unity-count { margin-right: auto; color: var(--smoke-fg-muted); }
`;
