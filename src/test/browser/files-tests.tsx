// The file tree in the editor, in a real page: it lists the project's files, opens a scene on a
// double-click, deletes through its menu, and its files drag into the view and onto fields.
import { assert, type TestSuite } from '../assert';
import { createEditor, memoryStore } from '../../editor';
import { newProject } from '../../engine';
import { triangleGlb, tinyTga } from '../gltf-fixture';

const FILE_DRAG = 'application/x-n3rdw1z4rd-file';
const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const wait = async (until: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!until()) {
        if (Date.now() > end) throw new Error('timed out');
        await frame();
    }
};

/** the page's localStorage, if it has one (the headless runner's page doesn't) */
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

async function mount(name: string) {
    storage()?.removeItem('n3rdw1z4rd-editor-left');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
    document.body.append(host);
    const store = memoryStore(newProject(name), name);
    const editor = createEditor(host, { project: store });
    editor.viewport.stop();
    await wait(() => editor.session.project.get()?.store === store);
    return { editor, host, done: () => { editor.dispose(); host.remove(); } };
}

const rows = (host: Element) => [...host.querySelectorAll<HTMLElement>('.editor-files [role=treeitem]')];
const row = (host: Element, id: string) => host.querySelector<HTMLElement>(`.editor-files [data-id="${id}"]`);

/** answers the open ask() dialog with the button labelled `label` */
async function answer(label: string): Promise<void> {
    await wait(() => !!document.querySelector('dialog.smoke-sheet[open]'));
    const dialog = document.querySelector('dialog.smoke-sheet[open]')!;
    const button = [...dialog.querySelectorAll('button')].find((b) => b.textContent === label);
    assert.ok(button, `the dialog has ${label}: ${dialog.textContent}`);
    button!.click();
}

function dragFile(target: Element, path: string, at?: { x: number; y: number }): void {
    const data = new DataTransfer();
    data.setData(FILE_DRAG, path);
    const init = { bubbles: true, cancelable: true, dataTransfer: data, clientX: at?.x ?? 0, clientY: at?.y ?? 0 };
    target.dispatchEvent(new DragEvent('dragover', init));
    target.dispatchEvent(new DragEvent('drop', init));
}

export const filesBrowserTests: TestSuite = {
    async 'files: the tree lists the project, a double-click opens a scene, its menu deletes'() {
        const { editor, host, done } = await mount('Files');
        try {
            const s = editor.session;
            await wait(() => !!row(host, 'scenes/main.scene.json'));
            assert.ok(host.querySelector('.editor-left .editor-hierarchy'), 'the hierarchy is in the left panel');
            assert.ok(rows(host).some((r) => r.textContent?.includes('main')), 'the main scene is listed');

            await s.newScene('level2');
            await wait(() => !!row(host, 'scenes/level2.scene.json'));
            // opened on a double-click: the hierarchy shows the new scene's entities (no Cube)
            await s.openScene('scenes/main.scene.json');
            row(host, 'scenes/level2.scene.json')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            await wait(() => s.project.get()!.scene === 'scenes/level2.scene.json');
            assert.equal(s.world.findByName('Cube').length, 0);
            assert.equal(s.world.findByName('Camera').length, 1);

            // the right-click menu of the scene we left: Delete, after asking
            const main = row(host, 'scenes/main.scene.json')!;
            const r = main.getBoundingClientRect();
            main.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 5 }));
            const menu = document.querySelector('.editor-context-menu')!;
            assert.ok(menu, 'a menu opens');
            const items = [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].map((b) => b.textContent);
            assert.ok(items.includes('Open') && items.includes('Rename…') && items.includes('Delete…'), items.join(', '));
            [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find((b) => b.textContent === 'Delete…')!.click();
            assert.ok(!document.querySelector('.editor-context-menu'), 'the menu closes on a pick');
            await answer('Delete');
            await wait(() => !row(host, 'scenes/main.scene.json'));
            assert.deepEqual(s.project.get()!.doc.scenes, ['scenes/level2.scene.json']);
            assert.equal(s.project.get()!.doc.startScene, 'scenes/level2.scene.json');
            assert.equal(s.dirty.get(), true);
        } finally {
            done();
        }
    },

    async 'files: a model dragged into the view lands where it is dropped; a texture onto a field sets it'() {
        const { editor, host, done } = await mount('Drops');
        try {
            const s = editor.session;
            const model = s.importAsset('tri.glb', triangleGlb());
            const texture = s.importAsset('checker.tga', tinyTga());
            await wait(() => !!row(host, model) && !!row(host, texture));
            assert.equal(row(host, model)!.draggable, true);

            // into the view, at its middle: on the floor, under the camera's target
            const canvas = editor.viewport.canvas;
            const c = canvas.getBoundingClientRect();
            const before = s.world.childrenOf().length;
            dragFile(canvas, model, { x: c.left + c.width * 0.3, y: c.top + c.height * 0.75 });
            assert.equal(s.world.childrenOf().length, before + 1);
            const placed = s.entity(s.selection.get())!;
            assert.ok(placed.userData.components.Model, 'a Model entity was added');
            assert.ok(placed.position.y >= 0, 'not under the floor');
            assert.ok(Math.abs(placed.position.x) + Math.abs(placed.position.z) > 0.1, `placed where dropped, not at the target: ${placed.position.toArray()}`);
            s.undo();
            assert.equal(s.world.childrenOf().length, before);

            // onto the Mesh's texture field in the inspector
            const cube = s.world.findByName('Cube')[0];
            s.selection.set(cube.uuid);
            await frame();
            const field = [...host.querySelectorAll('.editor-inspector .smoke-row')].find((r) => r.textContent?.toLowerCase().startsWith('texture'));
            assert.ok(field, 'the inspector shows the texture field');
            dragFile(field!, model); // the wrong kind: refused
            assert.equal(cube.userData.components.Mesh.texture ?? '', '');
            dragFile(field!, texture);
            assert.equal(cube.userData.components.Mesh.texture, texture);
            s.undo();
            assert.equal(cube.userData.components.Mesh.texture ?? '', '');
        } finally {
            done();
        }
    },

    async 'files: the panels fold and the divider resizes them, and that is kept'() {
        const { host, done } = await mount('Split');
        try {
            const left = host.querySelector<HTMLElement>('.editor-left')!;
            const [sceneTitle, filesTitle] = [...left.querySelectorAll<HTMLButtonElement>('.editor-pane-title')];
            const scene = left.querySelector<HTMLElement>('.editor-pane-scene')!;
            const splitter = left.querySelector<HTMLElement>('.editor-splitter')!;
            const h0 = scene.getBoundingClientRect().height;
            splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
            assert.ok(scene.getBoundingClientRect().height > h0 + 10, 'the scene pane grew');
            filesTitle.click();
            assert.ok(left.hasAttribute('data-files-folded'));
            assert.equal(splitter.hidden, true);
            assert.equal(filesTitle.getAttribute('aria-expanded'), 'false');
            const saved = storage()?.getItem('n3rdw1z4rd-editor-left');
            if (storage()) {
                const kept = JSON.parse(saved!);
                assert.equal(kept.filesFolded, true);
                assert.ok(Math.abs(kept.split - 0.6) < 1e-9, `split ${kept.split}`);
            }
            filesTitle.click();
            sceneTitle.click();
            assert.ok(left.hasAttribute('data-scene-folded'));
        } finally {
            done();
            storage()?.removeItem('n3rdw1z4rd-editor-left');
        }
    },
};
