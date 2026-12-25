// The modeler in a real page: opening a Unity package and one of its prefabs, picking in the
// outliner and the view, hiding, and exporting glTF (which needs a browser) that reads back.
import { Bone, CylinderGeometry, Float32BufferAttribute, Group, MeshStandardMaterial as StandardMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assert, type TestSuite } from '../assert';
import { createModeler, exportGlb, exportGltf, exportObj, memoryLibraryStore, type ModelerOptions } from '../../modeler';
import { loadTexture } from '../../modeler/materials-panel';
import { armatureOf, isBone } from '../../modeler/armature';
const armatureOfBone = (b: Bone) => armatureOf(b)!;
import { triangleGlb } from '../gltf-fixture';
import { unityPackageBytes } from '../unity-fixture';

const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const wait = async (until: () => boolean, ms = 4000) => {
    const end = Date.now() + ms;
    while (!until()) {
        if (Date.now() > end) throw new Error(`timed out waiting for ${until.toString().slice(0, 120)}`);
        await frame();
    }
};
/** for reading a package and its FBX: CI's machines can take several seconds (each test has 10 s in all) */
const SLOW = 8_000;
const meshes = (o: Object3D) => { const out: Mesh[] = []; o.traverse((x) => { if ((x as Mesh).isMesh) out.push(x as Mesh); }); return out; };

function mount(options: ModelerOptions = {}) {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:1100px;height:700px';
    document.body.append(host);
    // (a library of its own for each test, in memory; thumbnails only where a test asks for them)
    const modeler = createModeler(host, { libraryStore: memoryLibraryStore(), thumbnails: false, ...options });
    modeler.viewport.stop();
    return { modeler, host, done: () => { modeler.dispose(); host.remove(); } };
}

function drop(target: Element, files: File[]): void {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}

// a 2 m cube of quads (read as 12 triangles), its bottom at y = 0
const CUBE_OBJ = 'v -1 0 -1\nv 1 0 -1\nv 1 2 -1\nv -1 2 -1\nv -1 0 1\nv 1 0 1\nv 1 2 1\nv -1 2 1\n'
    + 'f 1 4 3 2\nf 5 6 7 8\nf 1 5 8 4\nf 2 3 7 6\nf 4 8 7 3\nf 1 2 6 5\n';
/** presses and lets go of a key, as a real one does (the modeler's keys act as it goes down) */
const key = (k: string, code = k.length === 1 ? `Key${k.toUpperCase()}` : k, mods: KeyboardEventInit = {}) => {
    const down = dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...mods }));
    dispatchEvent(new KeyboardEvent('keyup', { key: k, code, bubbles: true, cancelable: true, ...mods }));
    return down;
};

/** opens the cube, selects it, and looks at it from the front (the face at z = 1 towards the view) */
async function cube() {
    const m = mount();
    await m.modeler.openFiles([{ name: 'cube.obj', bytes: new TextEncoder().encode(CUBE_OBJ) }]);
    const [mesh] = meshes(m.modeler.model.get()!.root);
    m.modeler.selection.set([mesh]);
    const v = m.modeler.viewport;
    v.viewFrom('front');
    v.frame(undefined, false);
    v.step(0);
    (document.activeElement as HTMLElement | null)?.blur();
    return { ...m, mesh, v };
}

const row = (root: Element, id: string) => root.querySelector<HTMLElement>(`.smoke-tree-row[data-id="${id}"]`);

/** a 2 m cylinder on two bones (Lower, Upper) in a group "Rig", saved posed: Upper turned 0.8 rad from where it was bound */
async function skinnedArmGlb(): Promise<Uint8Array> {
    // a 2 m cylinder on two bones, saved posed: its upper bone turned away from the bind pose
    const lower = new Bone(); lower.name = 'Lower';
    const upper = new Bone(); upper.name = 'Upper'; upper.position.set(0, 1, 0);
    lower.add(upper);
    const geometry = new CylinderGeometry(0.2, 0.2, 2, 8, 4).translate(0, 1, 0);
    const ys = geometry.getAttribute('position');
    const index: number[] = [], weight: number[] = [];
    for (let i = 0; i < ys.count; i++) { index.push(ys.getY(i) > 1 ? 1 : 0, 0, 0, 0); weight.push(1, 0, 0, 0); }
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
    const skinned = new SkinnedMesh(geometry, new StandardMaterial());
    skinned.name = 'Arm';
    const rig = new Group(); rig.name = 'Rig';
    rig.add(lower, skinned);
    rig.updateMatrixWorld(true);
    skinned.bind(new Skeleton([lower, upper]));
    upper.rotation.z = 0.8;
    rig.updateMatrixWorld(true);
    return new Uint8Array(await new GLTFExporter().parseAsync(rig, { binary: true }) as ArrayBuffer);
}

export const modelerBrowserTests: TestSuite = {
    async 'modeler: a dropped .unitypackage goes into the Asset Library, which shows its prefabs and models; a double-click adds one, with its material'() {
        const { modeler, host, done } = mount();
        try {
            assert.ok(!host.querySelector<HTMLElement>('.modeler-empty')!.hidden, 'the empty view asks for a file');
            assert.equal(host.querySelector('.modeler-package'), null); // no Package panel
            drop(modeler.root, [new File([await unityPackageBytes() as Uint8Array<ArrayBuffer>], 'PolygonTest.unitypackage')]);
            await wait(() => !!document.querySelector('.modeler-library-sheet[open] .modeler-library-card'), SLOW);
            assert.equal(modeler.model.get(), null); // it isn't opened
            const sheet = document.querySelector('.modeler-library-sheet')!;
            const imp = modeler.assets.imports.get()[0];
            assert.equal(imp.name, 'PolygonTest');
            await wait(() => row(sheet, `i:${imp.id}`)?.getAttribute('aria-selected') === 'true'); // the library shows the import
            const cards = [...sheet.querySelectorAll<HTMLElement>('.modeler-library-card')];
            assert.deepEqual(cards.map((c) => c.querySelector('.modeler-library-name')!.textContent).sort(), ['SM_Prop_Crate_01', 'SM_Prop_Crate_01']);
            const prefab = cards.find((c) => modeler.assets.assets.get().find((a) => a.id === c.dataset.id)!.kind === 'prefab')!;

            prefab.click();
            prefab.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            await wait(() => !document.querySelector('.modeler-library-sheet[open]'), SLOW);
            await wait(() => modeler.model.get()?.name === 'SM_Prop_Crate_01', SLOW);
            await wait(() => !!host.querySelector('.modeler-outliner .smoke-tree-row'), SLOW);
            assert.ok(host.querySelector<HTMLElement>('.modeler-empty')!.hidden, 'the empty view goes');
            const doc = modeler.model.get()!;
            const [mesh] = meshes(doc.root);
            assert.equal((mesh.material as MeshStandardMaterial).name, 'Atlas_Mat');

            // picking it in the outliner selects it, and the properties show it
            row(host.querySelector('.modeler-outliner')!, mesh.uuid)!.click();
            assert.deepEqual(modeler.selection.get(), [mesh]);
            await wait(() => !!host.querySelector('.modeler-props .modeler-slot'), SLOW);
            const props = host.querySelector('.modeler-props')!.textContent!;
            assert.ok(props.includes('Tri') && props.includes('Atlas_Mat'), props);

            // H hides what's selected, Alt+H shows it again
            key('h');
            assert.equal(mesh.visible, false);
            assert.deepEqual(modeler.selection.get(), []);
            key('h', 'KeyH', { altKey: true });
            assert.equal(mesh.visible, true);
            // A selects all; Alt+A none
            key('a');
            assert.ok(modeler.selection.get().includes(mesh), 'A selects the mesh');
            key('a', 'KeyA', { altKey: true });
            assert.deepEqual(modeler.selection.get(), []);
        } finally {
            done();
        }
    },

    async 'modeler: importing the same files again asks (Skip or Keep both); a name in use asks to replace; Remove import takes it out'() {
        const { modeler, done } = mount();
        const answer = async (label: string) => {
            await wait(() => !!document.querySelector('dialog.smoke-ask[open]'));
            const d = document.querySelector('dialog.smoke-ask')!;
            const title = d.querySelector('h2')!.textContent!;
            [...d.querySelectorAll<HTMLButtonElement>('.smoke-ask-button')].find((b) => b.textContent === label)!.click();
            return title;
        };
        try {
            const tri = { name: 'tri.glb', bytes: triangleGlb() };
            await modeler.importAssets([tri]);
            assert.deepEqual(modeler.assets.imports.get().map((i) => i.name), ['tri']);
            assert.equal(modeler.model.get(), null); // the open model isn't touched
            // the same file again: asked, and Skip keeps one
            let again = modeler.importAssets([tri]);
            assert.equal(await answer('Skip'), 'Already in the library');
            await again;
            assert.equal(modeler.assets.imports.get().length, 1);
            // Keep both: a second, with a free name
            again = modeler.importAssets([tri]);
            await answer('Keep both');
            await again;
            assert.deepEqual(modeler.assets.imports.get().map((i) => i.name), ['tri (2)', 'tri']);
            // another file of that name: Replace takes the old one's place
            const other = { name: 'tri.glb', bytes: new Uint8Array([...triangleGlb(), 0, 0, 0, 0]) };
            const old = modeler.assets.imports.get().find((i) => i.name === 'tri')!;
            again = modeler.importAssets([other]);
            assert.equal(await answer('Replace'), 'One of that name');
            await again;
            const names = modeler.assets.imports.get().map((i) => i.name).sort();
            assert.deepEqual(names, ['tri', 'tri (2)']);
            assert.ok(!modeler.assets.imports.get().some((i) => i.id === old.id), 'the old one went');

            // Remove import… in the library, for the import picked on the left
            const sheet = document.querySelector('.modeler-library-sheet')!;
            assert.ok(sheet.matches('[open]'), 'the library is showing what came in');
            const picked = modeler.assets.imports.get()[0];
            await wait(() => row(sheet, `i:${picked.id}`)?.getAttribute('aria-selected') === 'true');
            [...sheet.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Remove import…')!.click();
            assert.equal(await answer('Remove'), 'Remove import');
            await wait(() => modeler.assets.imports.get().length === 1);
            assert.ok(!modeler.assets.imports.get().some((i) => i.id === picked.id), 'the picked import went');
        } finally {
            done();
        }
    },

    async 'modeler: the Asset Library searches, filters and sorts; picks several (Ctrl, Shift, Ctrl+A); a compact view is kept; Remove… takes picked assets out'() {
        // (where the test page has no localStorage, the view just isn't kept)
        const storage = (() => { try { return globalThis.localStorage; } catch { return null; } })();
        storage?.removeItem('n3rdw1z4rd-modeler-library-view');
        const { modeler, done } = mount();
        const answer = async (label: string) => {
            await wait(() => !!document.querySelector('dialog.smoke-ask[open]'));
            [...document.querySelector('dialog.smoke-ask')!.querySelectorAll<HTMLButtonElement>('.smoke-ask-button')].find((b) => b.textContent === label)!.click();
        };
        try {
            const glb = triangleGlb();
            await modeler.importAssets([{ name: 'Rock_A.glb', bytes: glb }, { name: 'Rock_B.glb', bytes: glb }]);
            await modeler.importAssets([{ name: 'Crate.glb', bytes: new Uint8Array([...glb, 0, 0, 0, 0]) }]);
            const sheet = document.querySelector<HTMLElement>('.modeler-library-sheet')!;
            row(sheet, 'all')!.click();
            const names = () => [...sheet.querySelectorAll('.modeler-library-card .modeler-library-name')].map((n) => n.textContent);
            const card = (name: string) => [...sheet.querySelectorAll<HTMLElement>('.modeler-library-card')].find((c) => c.querySelector('.modeler-library-name')!.textContent === name)!;
            const view = (change: Record<string, string>) => {
                for (const [label, value] of Object.entries(change)) {
                    const select = sheet.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
                    select.value = value;
                    select.dispatchEvent(new Event('change'));
                }
            };
            const search = sheet.querySelector<HTMLInputElement>('.modeler-library-search')!;
            const find = (q: string) => { search.value = q; search.dispatchEvent(new Event('input')); };
            assert.deepEqual(names(), ['Crate', 'Rock_A', 'Rock_B']); // by name
            view({ Order: 'name-desc' });
            assert.deepEqual(names(), ['Rock_B', 'Rock_A', 'Crate']);
            view({ Order: 'name' });
            find('rock');
            assert.deepEqual(names(), ['Rock_A', 'Rock_B']);
            assert.ok(sheet.querySelector('.modeler-library-count')!.textContent!.startsWith('2 of 3'), 'the count says what the search leaves');
            find('rock -*_b');
            assert.deepEqual(names(), ['Rock_A']);
            find('/^c/');
            assert.deepEqual(names(), ['Crate']);
            find('/(/');
            assert.ok(sheet.querySelector('.modeler-library-empty')!.textContent!.includes('regular expression'), 'a broken regular expression says so');
            find('');
            view({ Kind: 'prefab' });
            assert.deepEqual(names(), []);
            view({ Kind: 'all', Format: 'glb' });
            assert.equal(names().length, 3);
            view({ Format: 'all' });

            // the compact view, kept for next time
            [...sheet.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Compact')!.click();
            assert.ok(sheet.querySelector('.modeler-library-grid')!.classList.contains('modeler-library-compact'), 'rows');
            if (storage) assert.equal(JSON.parse(storage.getItem('n3rdw1z4rd-modeler-library-view')!).compact, true);

            // picking: a click, Ctrl + click, Shift + click, Ctrl + A
            const picked = () => [...sheet.querySelectorAll<HTMLElement>('.modeler-library-card[aria-selected="true"]')].map((c) => c.querySelector('.modeler-library-name')!.textContent);
            card('Crate').click();
            card('Rock_B').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
            assert.deepEqual(picked(), ['Crate', 'Rock_B']);
            card('Crate').click();
            card('Rock_B').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
            assert.deepEqual(picked(), ['Crate', 'Rock_A', 'Rock_B']);
            card('Rock_A').click();
            sheet.querySelector('.modeler-library-grid')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', key: 'a', ctrlKey: true }));
            assert.deepEqual(picked(), ['Crate', 'Rock_A', 'Rock_B']);
            assert.ok(sheet.querySelector('.modeler-library-picks')!.textContent!.includes('3 picked'), 'the bar counts them');

            // Remove… takes the picked ones out; an import left empty goes too
            card('Crate').click();
            card('Rock_A').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
            [...sheet.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Remove…')!.click();
            await answer('Remove');
            await wait(() => modeler.assets.assets.get().length === 1);
            assert.deepEqual(names(), ['Rock_B']);
            assert.deepEqual(modeler.assets.imports.get().map((i) => i.name), ['2 models']);
        } finally {
            done();
            storage?.removeItem('n3rdw1z4rd-modeler-library-view');
        }
    },

    async 'modeler: exporting several assets from the library saves one zip, a folder each'() {
        const { modeler, done } = mount();
        try {
            const glb = triangleGlb();
            await modeler.importAssets([{ name: 'Rock.glb', bytes: glb }, { name: 'Tree.glb', bytes: glb }]);
            const sheet = document.querySelector<HTMLElement>('.modeler-library-sheet')!;
            const cards = [...sheet.querySelectorAll<HTMLElement>('.modeler-library-card')];
            cards[0].click();
            cards[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
            const saved = await captureSave(async () => {
                [...sheet.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Export…')!.click();
                await wait(() => !!document.querySelector('dialog.smoke-ask[open]'));
                [...document.querySelectorAll<HTMLButtonElement>('dialog.smoke-ask .smoke-ask-button')].find((b) => b.textContent === 'Export')!.click();
                await wait(() => modeler.root.querySelector('.modeler-status')!.textContent!.includes('Exported 2 assets'), SLOW);
            });
            // a zip (stored, so its names can be read as they are)
            const text = new TextDecoder('latin1').decode(saved);
            assert.equal(text.slice(0, 2), 'PK');
            assert.ok(text.includes('Rock/Rock.glb') && text.includes('Tree/Tree.glb'), 'a folder for each');
            assert.equal(modeler.model.get(), null); // the open model isn't touched
        } finally {
            done();
        }
    },

    async 'modeler: the Asset Library makes a thumbnail of each asset in the background, keeps it, and shows it on its card'() {
        const store = memoryLibraryStore();
        let { modeler, done } = mount({ libraryStore: store, thumbnails: true });
        try {
            await modeler.importAssets([{ name: 'tri.glb', bytes: triangleGlb() }]);
            const img = () => document.querySelector<HTMLImageElement>('.modeler-library-sheet[open] .modeler-library-card .modeler-library-thumb img');
            await wait(() => !!img(), SLOW);
            await img()!.decode();
            assert.equal(img()!.naturalWidth, 256);
            // something was drawn: not every pixel is clear
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 256;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img()!, 0, 0);
            const data = ctx.getImageData(0, 0, 256, 256).data;
            let drawn = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) drawn++;
            assert.ok(drawn > 500, `the triangle is in the picture (${drawn} pixels)`);
            const [asset] = modeler.assets.assets.get();
            assert.ok((await store.thumbs()).has(asset.id), 'it is kept');
            await wait(() => !document.querySelector('.modeler-library-background:not([hidden])') || !document.querySelector('.modeler-library-background')!.textContent);
            done();

            // next visit: the picture kept is shown, with no thumbnails to make
            ({ modeler, done } = mount({ libraryStore: store, thumbnails: true }));
            await modeler.assets.refresh();
            modeler.showLibrary();
            await wait(() => !!img(), SLOW);

            // taking the asset out takes its picture with it
            await store.removeAssets([asset.id]);
            assert.equal((await store.thumbs()).size, 0);
        } finally {
            done();
        }
    },

    async 'modeler: models open in tabs, each keeping its selection, edit mode, undo history and view; closing asks if it was changed'() {
        const { modeler, host, done } = mount();
        const tabEls = () => [...host.querySelectorAll<HTMLElement>('.modeler-tab')];
        const names = () => tabEls().map((t) => t.querySelector('.modeler-tab-name')!.textContent);
        const answer = async (label: string) => {
            await wait(() => !!document.querySelector('dialog.smoke-ask[open]'));
            [...document.querySelectorAll<HTMLButtonElement>('dialog.smoke-ask .smoke-ask-button')].find((b) => b.textContent === label)!.click();
        };
        try {
            // one empty tab: just the app's name
            assert.equal(tabEls().length, 0);
            assert.ok(host.querySelector('.modeler-tabs')!.textContent!.includes('Core Modeler'), 'the name, with no model');
            // opening goes into the empty tab; opening another makes a second tab
            await modeler.openFiles([{ name: 'tri.glb', bytes: triangleGlb() }]);
            assert.deepEqual(names(), ['tri']);
            const tri = modeler.model.get()!;
            const triMesh = meshes(tri.root)[0];
            modeler.selection.set([triMesh]);
            modeler.viewport.view.yaw = 1.25;
            await modeler.openFiles([{ name: 'cube.obj', bytes: new TextEncoder().encode(CUBE_OBJ) }]);
            assert.deepEqual(names(), ['tri', 'cube']);
            assert.equal(modeler.tabs.get().length, 2);
            const cubeDoc = modeler.model.get()!;
            assert.ok(cubeDoc !== tri, 'a model of its own');
            assert.deepEqual(modeler.selection.get(), []); // a new tab: nothing selected
            assert.ok(!modeler.edit.history.canUndo.get(), 'and a history of its own');

            // in the cube's tab: edit mode, a change to undo
            const cubeMesh = meshes(cubeDoc.root)[0];
            modeler.selection.set([cubeMesh]);
            key('Tab', 'Tab');
            assert.equal(modeler.edit.mesh.get(), cubeMesh);
            key('a');
            assert.ok(modeler.edit.history.canUndo.get(), 'something to undo');
            await frame();
            assert.ok(names()[1]!.endsWith('•'), 'the tab shows it was changed');

            // back to tri: as it was left, in object mode, nothing to undo, its view
            tabEls()[0].click();
            assert.equal(modeler.model.get(), tri);
            assert.equal(modeler.edit.mesh.get(), null);
            assert.deepEqual(modeler.selection.get(), [triMesh]);
            assert.ok(!modeler.edit.history.canUndo.get(), 'tri has nothing to undo');
            await frame(); await frame();
            assert.ok(Math.abs(modeler.viewport.view.yaw - 1.25) < 1e-9, `its view (${modeler.viewport.view.yaw})`);
            key('z', 'KeyZ', { ctrlKey: true }); // undoes nothing of the cube's
            assert.equal(cubeDoc.root.parent, null); // (the cube isn't showing)

            // and back to the cube: still in edit mode, with its undo
            modeler.switchTab(modeler.tabs.get()[1].id);
            assert.equal(modeler.model.get(), cubeDoc);
            assert.equal(modeler.edit.mesh.get(), cubeMesh);
            assert.ok(modeler.edit.history.canUndo.get(), 'its undo is back');

            // closing a changed tab asks; Cancel keeps it
            let closing = modeler.closeTab(modeler.activeTab.get());
            await answer('Cancel');
            assert.equal(await closing, false);
            assert.equal(modeler.tabs.get().length, 2);
            closing = modeler.closeTab(modeler.activeTab.get());
            await answer('Close');
            assert.equal(await closing, true);
            assert.deepEqual(names(), ['tri']);
            assert.equal(modeler.model.get(), tri);
            assert.equal(modeler.edit.mesh.get(), null);

            // an unchanged tab closes at once (its × does too); the last leaves an empty one
            tabEls()[0].querySelector<HTMLButtonElement>('.modeler-tab-close')!.click();
            await wait(() => modeler.model.get() === null);
            assert.equal(modeler.tabs.get().length, 1);
            assert.equal(tabEls().length, 0);
            // opening a model into an empty tab uses that tab
            await modeler.openFiles([{ name: 'tri.glb', bytes: triangleGlb() }]);
            assert.equal(modeler.tabs.get().length, 1);
        } finally {
            done();
        }
    },

    async 'modeler: a click in the view selects the mesh under it; Shift+click takes it away again'() {
        const { modeler, done } = mount();
        try {
            await modeler.openFiles([{ name: 'tri.glb', bytes: triangleGlb() }]);
            const doc = modeler.model.get()!;
            const [mesh] = meshes(doc.root);
            const v = modeler.viewport;
            v.step(0);
            v.viewFrom('front');
            v.frame(undefined, false);
            v.step(0);
            // the middle of the triangle (its centroid: the middle of its box is on its slanted edge), on screen
            const p = mesh.geometry.attributes.position;
            const c = mesh.position.clone().set(0, 0, 0);
            for (let i = 0; i < 3; i++) c.add(mesh.position.clone().fromBufferAttribute(p, i));
            c.divideScalar(3).applyMatrix4(mesh.matrixWorld);
            const at = v.view.worldToScreen(c);
            assert.equal(v.pick(at.x, at.y), mesh);
            v.onPick!(v.pick(at.x, at.y), false);
            assert.deepEqual(modeler.selection.get(), [mesh]);
            v.onPick!(mesh, true);
            assert.deepEqual(modeler.selection.get(), []);
            v.onPick!(null, false);
            assert.deepEqual(modeler.selection.get(), []);
        } finally {
            done();
        }
    },

    async 'modeler: glb and gltf exports read back with the same mesh, material and texture; OBJ brings its texture'() {
        const { modeler, done } = mount();
        try {
            const opened = await modeler.library.readPackage({ name: 'PolygonTest.unitypackage', bytes: await unityPackageBytes() });
            modeler.package.set(opened);
            await modeler.openFromPackage({ prefabs: ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab'] });
            const doc = modeler.model.get()!;
            const [mesh] = meshes(doc.root);

            const glb = await exportGlb(doc);
            const back = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '');
            const [read] = meshes(back.scene);
            assert.ok(read, 'a mesh');
            assert.equal(read.geometry.attributes.position.count, mesh.geometry.attributes.position.count);
            const m = read.material as MeshStandardMaterial;
            assert.equal(m.name, 'Atlas_Mat');
            assert.ok(m.map !== null, 'with its texture');
            assert.equal(m.alphaTest, 0.4);

            const files = await exportGltf(doc);
            const names = Object.keys(files).sort();
            assert.deepEqual(names, ['SM_Prop_Crate_01.bin', 'SM_Prop_Crate_01.gltf', 'SM_Prop_Crate_01_0.png']);
            const json = JSON.parse(String(files['SM_Prop_Crate_01.gltf']));
            assert.equal(json.buffers[0].uri, 'SM_Prop_Crate_01.bin');
            assert.equal(json.images[0].uri, 'SM_Prop_Crate_01_0.png');

            const obj = await exportObj(doc);
            assert.deepEqual(Object.keys(obj).sort(), ['Atlas_01.png', 'SM_Prop_Crate_01.mtl', 'SM_Prop_Crate_01.obj']);
            assert.ok(String(obj['SM_Prop_Crate_01.mtl']).includes('map_Kd Atlas_01.png'), String(obj['SM_Prop_Crate_01.mtl']));
        } finally {
            done();
        }
    },

    async 'modeler: File → Open… uses an in-page file input and opens the picked model'() {
        const { modeler, host, done } = mount();
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {}; // no real dialog in a test
        try {
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.includes(label));
            for (const button of host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')) {
                button.click();
                if (item('Open…')) break;
                button.click();
            }
            item('Open…')!.click();
            await wait(() => document.querySelector('input[type=file]') !== null);
            const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
            assert.ok(input.multiple, 'several files can be picked');
            assert.ok(input.accept.split(',').includes('.glb'), `models are offered: ${input.accept}`);
            const dt = new DataTransfer();
            dt.items.add(new File([triangleGlb() as Uint8Array<ArrayBuffer>], 'tri.glb', { type: 'model/gltf-binary' }));
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
            // a modal Loading box while it opens, gone once it has
            await wait(() => document.querySelector('dialog.smoke-busy') !== null);
            assert.equal(document.querySelector('dialog.smoke-busy')!.textContent, 'Loading tri.glb…');
            await wait(() => modeler.model.get()?.root.getObjectByName('Tri') !== undefined);
            await wait(() => document.querySelector('dialog.smoke-busy') === null);
            assert.equal(document.querySelector('input[type=file]'), null);
        } finally {
            HTMLInputElement.prototype.click = click;
            done();
        }
    },

    'modeler: the version is at the left of the status bar'() {
        const host = document.createElement('div');
        document.body.append(host);
        const modeler = createModeler(host, { version: '9.9.9 · abc1234' });
        modeler.viewport.stop();
        try {
            const first = host.querySelector('.modeler-status')!.firstElementChild!;
            assert.equal(first.textContent, '9.9.9 · abc1234');
        } finally {
            modeler.dispose();
            host.remove();
        }
        const { host: plain, done } = mount();
        try {
            assert.equal(plain.querySelector('.modeler-status-version'), null);
        } finally {
            done();
        }
    },

    async 'modeler: (the Package panel, kept behind an option) its title folds the panel and brings it back, keeping the package'() {
        const { modeler, host, done } = mount({ packagePanel: true });
        try {
            const opened = await modeler.library.readPackage({ name: 'PolygonTest.unitypackage', bytes: await unityPackageBytes() });
            modeler.package.set(opened);
            await frame();
            const pane = host.querySelector<HTMLElement>('.modeler-package')!;
            const fold = pane.querySelector<HTMLButtonElement>('.modeler-pane-fold')!;
            const body = pane.querySelector<HTMLElement>('.modeler-pane-body')!;
            assert.ok(!pane.hidden && body.offsetHeight > 0, 'the panel shows');
            fold.click();
            await frame();
            assert.equal(fold.getAttribute('aria-expanded'), 'false');
            assert.ok(body.offsetHeight === 0, 'folded: its tree is hidden');
            assert.ok(fold.offsetHeight > 0, 'folded: its title still shows');
            assert.ok(modeler.package.get() === opened, 'the package is kept');
            fold.click();
            await frame();
            assert.equal(fold.getAttribute('aria-expanded'), 'true');
            assert.ok(body.offsetHeight > 0, 'unfolded: its tree is back');
            assert.ok(body.textContent!.includes('SM_Prop_Crate_01'), body.textContent!.slice(0, 200));
            // opening a package again shows it unfolded
            fold.click();
            modeler.package.set({ ...opened });
            await frame();
            assert.equal(fold.getAttribute('aria-expanded'), 'true');
        } finally {
            done();
        }
    },

    async 'modeler: Tab edits the selected mesh; clicks pick seen vertices, a box picks what is seen (X-ray: all), undo steps back'() {
        const { modeler, mesh, v, done } = await cube();
        try {
            key('Tab');
            assert.equal(modeler.edit.mesh.get(), mesh);
            assert.equal(v.editing, mesh);
            const edit = modeler.edit.edit!;
            assert.matchObject(edit.counts(), { vertices: 8, edges: 18, faces: 12, boundaryEdges: 0 });
            v.step(0);
            const screen = (i: number) => v.view.worldToScreen(mesh.localToWorld(mesh.position.clone().fromArray(edit.position(i))));
            const front = [4, 5, 6, 7].map(screen); // z = 1: seen
            // in perspective, from the front, the back corners are inside the front face: hidden, so not picked,
            // but X-ray picks them
            const back = screen(2);
            assert.equal(v.pickElement(back.x, back.y), null);
            v.xray.set(true);
            assert.equal(v.pickElement(back.x + 2, back.y - 1), 2);
            v.xray.set(false);
            assert.equal(v.pickElement(screen(6).x + 3, screen(6).y + 2), 6);
            v.onEditPick!(v.pickElement(screen(6).x, screen(6).y), false);
            v.onEditPick!(v.pickElement(screen(7).x, screen(7).y), true);
            assert.deepEqual([...edit.selectedVerts].sort(), [6, 7]);
            assert.deepEqual([...edit.selectedEdges].map((e) => [...edit.edgeVerts[e]].sort()), [[6, 7]]);
            // a box around the whole cube: only the four corners seen, then all eight with X-ray
            const rect = { x0: Math.min(...front.map((p) => p.x)) - 40, y0: Math.min(...front.map((p) => p.y)) - 40, x1: Math.max(...front.map((p) => p.x)) + 40, y1: Math.max(...front.map((p) => p.y)) + 40 };
            v.onBoxSelect!(rect, 'set');
            assert.deepEqual([...edit.selectedVerts].sort(), [4, 5, 6, 7]);
            assert.equal(edit.selectedFaces.size, 2);
            key('z', 'KeyZ', { altKey: true });
            assert.equal(v.xray.get(), true);
            v.onBoxSelect!(rect, 'subtract');
            assert.equal(edit.selectedVerts.size, 0);
            v.onBoxSelect!(rect, 'add');
            assert.equal(edit.selectedVerts.size, 8);
            v.xray.set(false);
            // undo: back to the box, then to the two clicked; redo forward again
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.selectedVerts.size, 0);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.deepEqual([...edit.selectedVerts].sort(), [4, 5, 6, 7]);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.deepEqual([...edit.selectedVerts].sort(), [6, 7]);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.deepEqual([...edit.selectedVerts].sort(), [4, 5, 6, 7]);
            // a click on nothing clears; the props say what's selected
            v.onEditPick!(null, false);
            assert.equal(edit.selectedVerts.size, 0);
            await frame();
            await frame();
            assert.ok(modeler.root.querySelector('.modeler-props')!.textContent!.includes('0 of 8 selected'), 'the props count the selection');
        } finally {
            done();
        }
    },

    async 'modeler: in edit mode 1/2/3 switch what is picked, A/Alt+A/Ctrl+I/Ctrl+L select; Tab back keeps the selection for next time'() {
        const { modeler, mesh, v, done } = await cube();
        try {
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            assert.equal(edit.mode, 'face');
            assert.equal(modeler.edit.selectMode.get(), 'face');
            v.step(0);
            // the face under the middle of the view: one of the two triangles of the front
            const middle = v.view.worldToScreen(mesh.localToWorld(mesh.position.clone().set(0.3, 1.2, 1)));
            const f = v.pickElement(middle.x, middle.y)!;
            assert.ok(f !== null && edit.faceVerts(f).every((i) => edit.position(i)[2] === 1), 'a face at the front');
            v.onEditPick!(f, false);
            key('i', 'KeyI', { ctrlKey: true });
            assert.equal(edit.selectedFaces.size, 11);
            key('a', 'KeyA', { altKey: true });
            assert.equal(edit.selectedFaces.size, 0);
            v.onEditPick!(f, false);
            key('l', 'KeyL', { ctrlKey: true });
            assert.equal(edit.selectedFaces.size, 12);
            key('2', 'Digit2');
            assert.equal(edit.mode, 'edge');
            assert.equal(edit.selectedEdges.size, 18);
            key('a', 'KeyA', { altKey: true });
            key('1', 'Digit1');
            key('a');
            assert.equal(edit.selectedVerts.size, 8);
            // H, Space and Escape do nothing to the objects while editing
            key('h');
            assert.equal(mesh.visible, true);
            // Tab back: object mode, the mesh still selected; Tab again: the same selection
            key('Tab');
            assert.equal(modeler.edit.mesh.get(), null);
            assert.equal(v.editing, null);
            assert.deepEqual(modeler.selection.get(), [mesh]);
            key('Tab');
            assert.equal(modeler.edit.edit!.selectedVerts.size, 8);
            // undo through it all, to object mode before the first Tab
            while (modeler.edit.history.canUndo.get()) key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(modeler.edit.mesh.get(), null);
            assert.equal(edit.selectedVerts.size + edit.selectedFaces.size, 0);
            // picking another object (none) leaves edit mode; Tab with nothing selected says so
            key('Tab');
            modeler.selection.set([]);
            assert.equal(modeler.edit.mesh.get(), null);
            key('Tab');
            assert.equal(modeler.edit.mesh.get(), null);
            assert.ok(modeler.root.querySelector('.modeler-status')!.textContent!.includes('Select a mesh'), 'says to select a mesh');
        } finally {
            done();
        }
    },

    async 'modeler: G moves the selection (typed, along an axis), Esc cancels, the geometry and undo follow; R and S too'() {
        const { modeler, mesh, v, done } = await cube();
        try {
            key('Tab');
            const edit = modeler.edit.edit!;
            const corner = edit.positions.findIndex((_, i) => i % 3 === 0 && edit.position(i / 3).join() === '1,2,1') / 3;
            edit.selectOnly([corner]);
            // G, Z, 1, Enter: one metre up Z
            key('g');
            assert.equal(v.modalActive, true);
            key('z');
            key('1', 'Digit1');
            key('Enter', 'Enter');
            assert.equal(v.modalActive, false);
            assert.deepEqual(edit.position(corner), [1, 2, 2]);
            // the mesh's geometry has it, at each of its split vertices
            const pos = mesh.geometry.getAttribute('position');
            const at = edit.source.vertices[corner];
            assert.ok(at.length > 0 && at.every((i) => pos.getZ(i) === 2), 'written to the geometry');
            assert.equal(modeler.edit.history.undoLabel, 'Move');
            // G, Shift+Z (across Z), typed: along X; then Esc puts it back
            key('g');
            key('2', 'Digit2');
            key('Escape', 'Escape');
            assert.deepEqual(edit.position(corner), [1, 2, 2]);
            assert.ok(at.every((i) => pos.getZ(i) === 2), 'cancelled in the geometry too');
            // undo the move
            key('z', 'KeyZ', { ctrlKey: true });
            assert.deepEqual(edit.position(corner), [1, 2, 1]);
            assert.equal(mesh.geometry.getAttribute('position').getZ(edit.source.vertices[corner][0]), 1);
            // R, Y, 90 on the top four corners: about their middle, a quarter turn
            const top = range(8).filter((i) => edit.position(i)[1] === 2);
            edit.selectOnly(top);
            key('r');
            key('y');
            for (const d of '90') key(d, `Digit${d}`);
            key('Enter', 'Enter');
            const turned = top.map((i) => edit.position(i).map((x) => +x.toFixed(6)).join());
            assert.deepEqual(turned.sort(), ['-1,2,-1', '-1,2,1', '1,2,-1', '1,2,1']);
            // (1, 2, 1) turned a quarter about Y is at (1, 2, -1)
            assert.deepEqual(edit.position(corner).map((x) => +x.toFixed(6)), [1, 2, -1]);
            // S, 2: the top twice as wide, about its middle
            key('s');
            key('2', 'Digit2');
            key('Enter', 'Enter');
            const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
            assert.ok(top.every((i) => near(Math.abs(edit.position(i)[0]), 2) && near(Math.abs(edit.position(i)[2]), 2) && near(edit.position(i)[1], 2)), 'scaled about its middle');
            assert.equal(modeler.edit.history.undoLabel, 'Scale');
        } finally {
            done();
        }
    },

    async 'modeler: X deletes, M merges, Alt+J joins triangles into quads; each one undo step, and the export has it'() {
        const { modeler, mesh, done } = await cube();
        try {
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            key('a');
            key('j', 'KeyJ', { altKey: true });
            assert.equal(edit.faceCount, 6);
            assert.equal(mesh.geometry.index!.count, 36);
            // X in face mode: the selected faces go (all), and so does everything
            key('1', 'Digit1');
            key('a', 'KeyA', { altKey: true });
            const top = range(8).filter((i) => edit.position(i)[1] === 2);
            edit.selectOnly(top);
            key('m');
            assert.equal(edit.vertexCount, 5);
            assert.equal(edit.faceCount, 5); // the top quad flattened into a point; the sides into triangles
            assert.ok(edit.faceLoops.filter((l) => l.length === 3).length === 4, 'a pyramid');
            key('x');
            assert.equal(edit.faceCount, 1); // the tip's four sides went; the bottom stays
            assert.equal(mesh.geometry.index!.count, 6);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 5);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 6);
            assert.equal(edit.vertexCount, 8);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            const exported = await exportGlb(modeler.model.get()!);
            const back = await new GLTFLoader().parseAsync(exported.buffer as ArrayBuffer, '');
            const [m] = meshes(back.scene);
            assert.equal(m.geometry.index!.count, 18); // the pyramid: 4 triangles and a quad (as 2)
        } finally {
            done();
        }
    },

    async 'modeler: E extrudes the top along its normal (typed), Esc takes the whole extrude back; I insets, one undo step each'() {
        const { modeler, mesh, done } = await cube();
        try {
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            key('a');
            key('j', 'KeyJ', { altKey: true });
            const top = range(edit.faceCount).find((f) => edit.faceVerts(f).every((v) => edit.position(v)[1] === 2))!;
            edit.selectOnly([top]);
            // E, 1, Enter: a metre up, along the top's normal
            key('e');
            assert.equal(modeler.viewport.modalActive, true);
            assert.equal(edit.faceCount, 10);
            key('1', 'Digit1');
            key('Enter', 'Enter');
            assert.matchObject(edit.counts(), { vertices: 12, faces: 10, boundaryEdges: 0 });
            assert.deepEqual(range(edit.vertexCount).map((v) => edit.position(v)[1]).filter((y) => y === 3).length, 4);
            assert.equal(modeler.edit.history.undoLabel, 'Extrude');
            assert.equal(mesh.geometry.index!.count, 10 * 6);
            assert.ok(!modeler.root.querySelector('.modeler-status-message')!.textContent!.includes('Extrude'), 'the tool text goes when it ends');
            // E then Esc: nothing changes, not even the extra faces
            key('e');
            key('Escape', 'Escape');
            assert.equal(edit.faceCount, 10);
            assert.equal(modeler.edit.history.undoLabel, 'Extrude');
            // I, 0.25: a rim of 4 quads inside the new top
            key('i');
            for (const d of '0.25') key(d, d === '.' ? 'Period' : `Digit${d}`);
            key('Enter', 'Enter');
            assert.equal(edit.faceCount, 14);
            const inner = [...edit.selectedFaces];
            assert.equal(inner.length, 1);
            assert.deepEqual(edit.faceVerts(inner[0]).map((v) => edit.position(v).map((x) => +Math.abs(x).toFixed(6)).join()), ['0.75,3,0.75', '0.75,3,0.75', '0.75,3,0.75', '0.75,3,0.75']);
            assert.equal(modeler.edit.history.undoLabel, 'Inset');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 10);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 6);
        } finally {
            done();
        }
    },

    async 'modeler: Ctrl+R cuts the ring under the pointer (2 cuts typed), Ctrl+B bevels an edge, F fills a hole'() {
        const { modeler, mesh, v, done } = await cube();
        try {
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            key('a');
            key('j', 'KeyJ', { altKey: true });
            key('2', 'Digit2');
            key('a', 'KeyA', { altKey: true });
            v.step(0);
            // the pointer at the middle of the front right upright edge: x = 1, z = 1
            const mid = v.view.worldToScreen(mesh.localToWorld(mesh.position.clone().set(1, 1, 1)));
            const canvas = v.canvas;
            const r = canvas.getBoundingClientRect();
            const pointer = (type: string, init: PointerEventInit = {}) => canvas.dispatchEvent(new PointerEvent(type, { clientX: r.left + mid.x, clientY: r.top + mid.y, bubbles: true, ...init }));
            pointer('pointermove');
            key('r', 'KeyR', { ctrlKey: true });
            assert.equal(v.modalActive, true);
            key('2', 'Digit2');
            pointer('pointermove');
            pointer('pointerdown', { button: 0 });
            pointer('pointerup', { button: 0 });
            assert.equal(v.modalActive, false);
            assert.matchObject(edit.counts(), { vertices: 16, faces: 14, boundaryEdges: 0 });
            assert.equal(modeler.edit.history.undoLabel, 'Loop cut');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 6);
            // Ctrl+B on the top front edge, 0.2 wide
            const top = range(edit.edgeCount).find((e) => edit.edgeVerts[e].every((x) => edit.position(x)[1] === 2 && edit.position(x)[2] === 1))!;
            edit.selectOnly([top]);
            key('b', 'KeyB', { ctrlKey: true });
            for (const d of '0.2') key(d, d === '.' ? 'Period' : `Digit${d}`);
            key('Enter', 'Enter');
            assert.matchObject(edit.counts(), { vertices: 10, faces: 7, boundaryEdges: 0 });
            assert.equal(modeler.edit.history.undoLabel, 'Bevel');
            assert.equal(mesh.geometry.index!.count, (5 * 2 + 2 * 3) * 3); // 5 quads and 2 five-sided ends
            key('z', 'KeyZ', { ctrlKey: true });
            // F: the top deleted, its four open edges selected, filled again
            key('3', 'Digit3');
            const lid = range(edit.faceCount).find((f) => edit.faceVerts(f).every((x) => edit.position(x)[1] === 2))!;
            edit.selectOnly([lid]);
            key('x');
            assert.equal(edit.counts().boundaryEdges, 4);
            key('2', 'Digit2');
            edit.selectOnly(range(edit.edgeCount).filter((e) => edit.edgeLoops[e].length === 1));
            key('f');
            assert.matchObject(edit.counts(), { faces: 6, boundaryEdges: 0 });
            assert.equal(modeler.edit.history.undoLabel, 'Fill');
        } finally {
            done();
        }
    },
    async 'modeler: Normals → Shade smooth/flat on the selected mesh (object mode); Flip and Shift+N on faces (edit mode); one undo step each'() {
        const { modeler, host, mesh, done } = await cube();
        try {
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith(label));
            const choose = (label: string) => {
                const menu = [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith('Mesh'))!;
                menu.click();
                item('Normals')!.click();
                assert.ok(!item(label)!.disabled, `${label} can be chosen`);
                item(label)!.click();
                (document.activeElement as HTMLElement | null)?.blur(); // the menu gives its button the focus back
            };
            // the normals at the cube's corners: how many differ
            const distinct = () => {
                const n = mesh.geometry.getAttribute('normal');
                const seen = new Set<string>();
                for (let i = 0; i < n.count; i++) seen.add([n.getX(i), n.getY(i), n.getZ(i)].map((x) => x.toFixed(3)).join());
                return seen.size;
            };
            choose('Shade smooth');
            assert.equal(distinct(), 8); // one per corner
            choose('Shade flat');
            assert.equal(distinct(), 6); // one per side
            choose('Shade auto smooth');
            assert.equal(distinct(), 6); // a cube's edges are all sharper than 30°
            key('z', 'KeyZ', { ctrlKey: true });
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(distinct(), 8);
            // edit mode: flip all faces, then Shift+N turns them back out
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            key('a');
            const outward = (f: number) => {
                const c = edit.faceVerts(f).reduce((a, v) => a.map((x, k) => x + edit.position(v)[k]), [0, 0, 0]).map((x) => x / 4);
                const n = edit.faceNormal(f);
                return n[0] * c[0] + n[1] * (c[1] - 1) + n[2] * c[2] > 0;
            };
            assert.ok(range(6).every(outward), 'the cube starts out facing out');
            choose('Flip');
            assert.ok(range(6).every((f) => !outward(f)), 'flipped inward');
            key('n', 'KeyN', { shiftKey: true });
            assert.ok(range(6).every(outward), 'Shift+N turned them back');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.ok(range(6).every((f) => !outward(f)), 'undo: inward again');
        } finally {
            done();
        }
    },
    async 'modeler: Shift+A adds shapes (File → New first if none); G R S move objects, Shift+D duplicates and moves, X deletes; undo each; Add in edit mode goes into the mesh'() {
        const { modeler, host, done } = mount();
        try {
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith(label));
            const add = async (label: string) => {
                key('A', 'KeyA', { shiftKey: true });
                await frame();
                assert.ok(item(label), `the Add menu offers ${label}`);
                item(label)!.click();
                (document.activeElement as HTMLElement | null)?.blur();
            };
            // with no model open, a shape makes one
            await add('Cube');
            const doc = modeler.model.get()!;
            assert.ok(doc, 'a model was made');
            const cube = doc.root.getObjectByName('Cube') as Mesh;
            assert.ok(cube?.isMesh, 'the cube is in it');
            assert.deepEqual(modeler.selection.get(), [cube]);
            assert.equal(cube.geometry.index!.count, 36);
            await add('UV sphere');
            const sphere = doc.root.getObjectByName('Sphere') as Mesh;
            assert.deepEqual(modeler.selection.get(), [sphere]);
            await add('Cube');
            const second = doc.root.getObjectByName('Cube.001')!;
            assert.ok(second, 'a second cube is Cube.001');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(second.parent, null);
            // G, Y, 2: the sphere two metres up; R, Z, 90; S, 0.5
            modeler.selection.set([sphere]);
            key('g');
            key('y');
            key('2', 'Digit2');
            key('Enter', 'Enter');
            assert.deepEqual(sphere.position.toArray(), [0, 2, 0]);
            key('r');
            key('z');
            for (const d of '90') key(d, `Digit${d}`);
            key('Enter', 'Enter');
            assert.ok(Math.abs(sphere.rotation.z - Math.PI / 2) < 1e-6, `turned about Z: ${sphere.rotation.z}`);
            key('s');
            for (const d of '0.5') key(d, d === '.' ? 'Period' : `Digit${d}`);
            key('Enter', 'Enter');
            assert.ok(sphere.scale.toArray().every((x) => Math.abs(x - 0.5) < 1e-6), 'half the size');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.ok(sphere.scale.toArray().every((x) => Math.abs(x - 1) < 1e-6), 'undo: its size back');
            // Shift+D, X, 3: a copy three metres along X, with a mesh of its own; Esc takes a duplicate back
            key('D', 'KeyD', { shiftKey: true });
            key('x');
            key('3', 'Digit3');
            key('Enter', 'Enter');
            const copy = doc.root.getObjectByName('Sphere.001') as Mesh;
            assert.ok(copy, 'the copy is Sphere.001');
            assert.ok(Math.abs(copy.position.x - 3) < 1e-6 && Math.abs(copy.position.y - 2) < 1e-6, `moved along X: ${copy.position.toArray()}`);
            assert.ok(copy.geometry !== sphere.geometry, 'a mesh of its own');
            assert.deepEqual(modeler.selection.get(), [copy]);
            key('D', 'KeyD', { shiftKey: true });
            key('Escape', 'Escape');
            assert.equal(doc.root.getObjectByName('Sphere.002'), undefined);
            assert.deepEqual(modeler.selection.get(), [copy]);
            // X deletes; undo puts it back where it was
            key('x');
            assert.equal(copy.parent, null);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(copy.parent, doc.root);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(copy.parent, null); // undo: no duplicate
            // in edit mode, Add goes into the mesh, selected alone
            modeler.selection.set([cube]);
            key('Tab');
            const edit = modeler.edit.edit!;
            await add('Plane');
            assert.equal(edit.faceCount, 7);
            assert.equal(edit.selectedFaces.size, 1);
            assert.equal(doc.root.getObjectByName('Plane'), undefined);
            key('z', 'KeyZ', { ctrlKey: true });
            assert.equal(edit.faceCount, 6);
        } finally {
            done();
        }
    },
    async 'modeler: the Material section edits the colour (a run of changes one undo step), adds and removes slots, assigns faces in edit mode; the export keeps both'() {
        const { modeler, host, done } = mount();
        try {
            const settle = async () => { await frame(); await frame(); };
            const section = () => host.querySelector<HTMLElement>('.modeler-props .modeler-materials')!;
            const fieldInput = (label: string) => [...section().querySelectorAll<HTMLLabelElement>('.modeler-field')]
                .find((l) => l.querySelector('span')!.textContent === label)!.querySelector('input')!;
            const button = (label: string) => [...section().querySelectorAll<HTMLButtonElement>('.modeler-button')].find((b) => b.textContent === label)!;
            const undo = () => key('z', 'KeyZ', { ctrlKey: true });
            [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith('Add'))!.click();
            [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith('Cube'))!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            const cube = modeler.model.get()!.root.getObjectByName('Cube') as Mesh;
            await wait(() => !!section());
            const first = cube.material as MeshStandardMaterial;
            assert.equal(first.name, 'Material');
            // the colour, in two changes: one undo step back to where it was
            const before = first.color.getHex();
            const color = fieldInput('Color');
            for (const v of ['#808080', '#c03030']) { color.value = v; color.dispatchEvent(new Event('input')); }
            assert.equal(first.color.getHex(), 0xc03030);
            undo();
            assert.equal(first.color.getHex(), before);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.equal(first.color.getHex(), 0xc03030);
            // roughness from its number box
            const rough = fieldInput('Roughness');
            const num = rough.parentElement!.querySelector<HTMLInputElement>('.modeler-number')!;
            num.value = '0.2';
            num.dispatchEvent(new Event('change'));
            assert.ok(Math.abs(first.roughness - 0.2) < 1e-9, `roughness ${first.roughness}`);
            // + adds a slot with a new material, which the section then shows
            button('+').click();
            await settle();
            const slots = () => cube.material as MeshStandardMaterial[];
            assert.ok(Array.isArray(cube.material) && slots().length === 2, 'two slots');
            assert.equal(slots()[1].name, 'Material.001');
            assert.equal(section().querySelector('.modeler-slot[aria-selected="true"]')!.getAttribute('data-slot'), '1');
            fieldInput('Color').value = '#3060d0';
            fieldInput('Color').dispatchEvent(new Event('input'));
            // in edit mode: two faces get the second slot; Select picks them again
            key('Tab');
            await settle();
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            edit.selectOnly([0, 2]);
            button('Assign').click();
            await settle();
            assert.deepEqual(cube.geometry.groups.map((g) => [g.start, g.count, g.materialIndex]), [[0, 24, 0], [24, 12, 1]]);
            assert.ok(section().textContent!.includes('2 faces'), section().textContent!);
            key('a', 'KeyA', { altKey: true });
            button('Select').click();
            assert.deepEqual([...edit.selectedFaces].sort(), [0, 2]);
            undo(); // Select
            undo(); // Alt+A
            undo(); // the assign
            await settle();
            assert.ok(edit.faceMaterial.every((m) => m === 0), 'undo: all faces back on the first slot');
            for (let k = 0; k < 3; k++) key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.deepEqual([...edit.selectedFaces].sort(), [0, 2]);
            key('Tab');
            await settle();
            // the export keeps both materials
            const glb = await exportGlb(modeler.model.get()!);
            const back = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '');
            const names = new Set<string>();
            const colors = new Set<string>();
            for (const m of meshes(back.scene)) for (const x of [m.material].flat() as MeshStandardMaterial[]) { names.add(x.name); colors.add(x.color.getHexString()); }
            assert.deepEqual([...names].sort(), ['Material', 'Material.001']);
            assert.equal(colors.size, 2);
            // a texture from a file: sRGB for colour, linear for the rest
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 4;
            const png = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
            const tex = await loadTexture(new File([png], 'checker.png'), true);
            assert.ok(tex.image && tex.colorSpace === 'srgb' && tex.name === 'checker.png', `the texture: ${tex.colorSpace} ${tex.name}`);
            assert.equal((await loadTexture(new File([png], 'n.png'), false)).colorSpace, '');
            // − takes the picked slot out; its faces go to the slot before; undo puts it back
            button('−').click();
            await settle();
            assert.ok(!Array.isArray(cube.material) || (cube.material as unknown[]).length === 1, 'one slot');
            assert.ok(modeler.edit.editMeshOf(cube).faceMaterial.every((m) => m === 0), 'the faces on the first slot');
            undo();
            await settle();
            assert.equal(slots().length, 2);
            assert.deepEqual([...modeler.edit.editMeshOf(cube).faceMaterial.entries()].filter(([, m]) => m === 1).map(([f]) => f), [0, 2]);
        } finally {
            done();
        }
    },
    async 'modeler: U opens the UV menu in edit mode; seams mark and clear (undo each); Unwrap gives the mesh UVs and shows them in the UV view'() {
        const { modeler, host, done } = mount();
        try {
            const settle = async () => { await frame(); await frame(); };
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith(label));
            const undo = () => key('z', 'KeyZ', { ctrlKey: true });
            const status = () => host.querySelector('.modeler-status-message')!.textContent!;
            key('A', 'KeyA', { shiftKey: true });
            await frame();
            item('Cube')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            const cube = modeler.model.get()!.root.getObjectByName('Cube') as Mesh;
            const uv = modeler.uv;
            assert.equal(uv.shown.get(), false);
            key('Tab');
            const edit = modeler.edit.edit!;
            // seams: the top's four edges and one upright edge cut a lid that opens
            key('2', 'Digit2');
            const at = (v: number) => edit.position(v).map(Math.round);
            const cut = range(edit.edgeCount).filter((e) => {
                const [a, b] = edit.edgeVerts[e].map(at);
                return (a[1] === 1 && b[1] === 1) || (a[1] !== b[1] && a[0] === 1 && a[2] === 1);
            });
            assert.equal(cut.length, 5);
            edit.selectOnly(cut);
            key('u');
            await frame();
            assert.ok(item('Mark seam'), 'U opens the UV menu');
            item('Mark seam')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            assert.equal(edit.seams.size, 5);
            assert.ok(status().startsWith('Mark seam: 5 edges'), status());
            undo();
            assert.equal(edit.seams.size, 0);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.equal(edit.seams.size, 5);
            // Unwrap all the faces: two islands (the lid and the rest), UVs in the geometry, the UV view shown
            key('3', 'Digit3');
            key('a');
            const shapeUVs = [...cube.geometry.getAttribute('uv').array]; // shapes come with UVs
            key('u');
            await frame();
            item('Unwrap')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            assert.ok(status().startsWith('Unwrap: 6 faces, 2 islands'), status());
            assert.ok(cube.geometry.getAttribute('uv'), 'the geometry has UVs');
            assert.equal(uv.shown.get(), true);
            await settle();
            const pane = host.querySelector<HTMLElement>('.modeler-uv')!;
            assert.ok(!pane.hidden && pane.getBoundingClientRect().width > 100, 'the UV view is on screen');
            assert.ok(pane.textContent!.includes('UV · Cube'), pane.textContent!);
            assert.ok(modeler.viewport.insets.l >= pane.getBoundingClientRect().right - host.getBoundingClientRect().left, 'the 3D view moves over for it');
            // it draws the islands: some of the square's pixels are their light edges
            uv.view.drawNow();
            const c = uv.view.canvas;
            const [x, y] = uv.view.toScreen(0, 0);
            const [x1, y1] = uv.view.toScreen(1, 1);
            const px = c.getContext('2d')!.getImageData(Math.min(x, x1) * devicePixelRatio, Math.min(y, y1) * devicePixelRatio, Math.abs(x1 - x) * devicePixelRatio, Math.abs(y1 - y) * devicePixelRatio).data;
            let light = 0;
            for (let i = 0; i < px.length; i += 4) if (px[i] > 180 && px[i + 1] > 180 && px[i + 2] > 190) light++;
            assert.ok(light > 100, `the islands are drawn (${light} light pixels)`);
            // one undo step: the shape's own UVs come back
            const unwrapped = [...cube.geometry.getAttribute('uv').array];
            assert.notDeepEqual(unwrapped, shapeUVs);
            undo();
            assert.deepEqual([...cube.geometry.getAttribute('uv').array], shapeUVs);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.deepEqual([...cube.geometry.getAttribute('uv').array], unwrapped);
            // the seams stay with the mesh: out of edit mode and back
            (document.activeElement as HTMLElement | null)?.blur();
            key('Tab');
            assert.ok(modeler.edit.edit === null, `out of edit mode (focus: ${document.activeElement?.className})`);
            key('Tab');
            assert.ok(modeler.edit.edit, `back in edit mode (selection: ${modeler.selection.get().map((o) => o.name)})`);
            assert.equal(modeler.edit.edit!.seams.size, 5);
            // × closes the view
            [...pane.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '×')!.click();
            assert.equal(uv.shown.get(), false);
            await settle();
            assert.ok(pane.hidden, 'closed');
            // a closed mesh with no seams is projected, and the status says why
            const e2 = modeler.edit.edit!;
            e2.seams.clear();
            key('3', 'Digit3');
            key('a');
            key('u');
            await frame();
            item('Unwrap')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            assert.ok(status().includes('mark seams to unwrap it'), status());
        } finally {
            done();
        }
    },
    async 'modeler: in the UV view, a click and a box select UVs; L the island; G with a typed amount moves them (Esc cancels), one undo step; P pins, and Unwrap keeps pins'() {
        const { modeler, host, done } = mount();
        try {
            const settle = async () => { await frame(); await frame(); };
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith(label));
            const undo = () => key('z', 'KeyZ', { ctrlKey: true });
            key('A', 'KeyA', { shiftKey: true });
            await frame();
            item('Cube')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            key('Tab');
            key('3', 'Digit3');
            key('a');
            key('u');
            await frame();
            item('Cube projection')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            await settle();
            const { view, editor } = modeler.uv;
            const edit = modeler.edit.edit!;
            const o = edit.ensureUVs();
            const uvOf = (l: number) => [edit.loopData[l][o], edit.loopData[l][o + 1]];
            const canvas = view.canvas;
            const r = canvas.getBoundingClientRect();
            const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
                canvas.dispatchEvent(new PointerEvent(type, { clientX: r.left + x, clientY: r.top + y, bubbles: true, pointerId: 1, button: 0, buttons: 1, ...init }));
            // the pointer over the view: its keys go to it
            pointer('pointerenter', r.width / 2, r.height / 2);
            assert.ok(view.hovered, 'hovered');
            // a click on a corner selects it, and the corners at the same point
            const top = range(6).find((f) => edit.faceCenter(f)[1] > 0.9)!;
            const corner = edit.faceLoops[top][0];
            const [cx, cy] = view.toScreen(uvOf(corner)[0], uvOf(corner)[1]);
            pointer('pointerdown', cx, cy);
            pointer('pointerup', cx, cy);
            assert.ok(edit.uvSelected.has(corner), 'the corner clicked');
            assert.ok([...edit.uvSelected].every((l) => edit.loopVert[l] === edit.loopVert[corner]), 'only corners of its vertex');
            // L: the island under the pointer
            const [mx, my] = view.toScreen(...edit.faceLoops[top].map(uvOf).reduce((a, b) => [a[0] + b[0] / 4, a[1] + b[1] / 4], [0, 0]) as [number, number]);
            view.pointer = { x: mx, y: my };
            key('l');
            const island = new Set(edit.faceLoops[top]);
            assert.ok([...island].every((l) => edit.uvSelected.has(l)), 'L selects the top island');
            undo();
            assert.ok(!edit.faceLoops[top].every((l) => edit.uvSelected.has(l)), 'undo: back to the one corner');
            // a box around the top face's island: just its four corners (the cube's sides are islands of their own)
            const pts = edit.faceLoops[top].map((l) => view.toScreen(uvOf(l)[0], uvOf(l)[1]));
            const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
            editor.boxSelect({ x0: Math.min(...xs) - 2, y0: Math.min(...ys) - 2, x1: Math.max(...xs) + 2, y1: Math.max(...ys) + 2 }, 'set');
            assert.deepEqual([...edit.uvSelected].sort(), [...island].sort());
            // G, X, typed 0.25, Enter: a quarter across, in one undo step; the geometry has it
            const before = edit.faceLoops[top].map(uvOf);
            key('g');
            assert.ok(editor.busy, 'moving');
            for (const k of ['x', '0', '.', '2', '5']) key(k, k === '.' ? 'Period' : /\d/.test(k) ? `Digit${k}` : undefined);
            key('Enter', 'Enter');
            assert.ok(!editor.busy, 'done');
            const after = edit.faceLoops[top].map(uvOf);
            after.forEach((p, i) => assert.ok(Math.abs(p[0] - before[i][0] - 0.25) < 1e-9 && Math.abs(p[1] - before[i][1]) < 1e-9, `moved along u: ${p} from ${before[i]}`));
            assert.equal(modeler.edit.history.undoLabel, 'Move UVs');
            const uvAttr = () => [...cube().geometry.getAttribute('uv').array];
            const cube = () => modeler.model.get()!.root.getObjectByName('Cube') as Mesh;
            const moved = uvAttr();
            undo();
            assert.deepEqual(edit.faceLoops[top].map(uvOf), before);
            assert.notDeepEqual(uvAttr(), moved);
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });
            assert.deepEqual(uvAttr(), moved);
            // S 2 then Esc: nothing changes
            key('s');
            key('2', 'Digit2');
            key('Escape', 'Escape');
            assert.deepEqual(edit.faceLoops[top].map(uvOf), after);
            assert.deepEqual(uvAttr(), moved);
            // R 90: turned a quarter about the island's middle
            key('r');
            for (const k of '90') key(k, `Digit${k}`);
            key('Enter', 'Enter');
            const mid = after.reduce((a, b) => [a[0] + b[0] / 4, a[1] + b[1] / 4], [0, 0]);
            edit.faceLoops[top].map(uvOf).forEach((p, i) => {
                const [du, dv] = [after[i][0] - mid[0], after[i][1] - mid[1]];
                assert.ok(Math.abs(p[0] - (mid[0] - dv)) < 1e-9 && Math.abs(p[1] - (mid[1] + du)) < 1e-9, `turned: ${p}`);
            });
            // P pins the selection; Unwrap keeps the pins (and the island they're on) where they are
            key('p');
            assert.equal(edit.uvPinned.size, 4);
            const pinned = edit.faceLoops[top].map(uvOf);
            key('u');
            await frame();
            item('Unwrap')!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            edit.faceLoops[top].map(uvOf).forEach((p, i) => assert.ok(Math.abs(p[0] - pinned[i][0]) < 1e-9 && Math.abs(p[1] - pinned[i][1]) < 1e-9, 'a pin stays'));
            pointer('pointerenter', r.width / 2, r.height / 2);
            key('p', 'KeyP', { altKey: true });
            assert.equal(edit.uvPinned.size, 0);
            // away from the view, the keys are the 3D view's again
            pointer('pointerleave', -10, -10);
            key('a', 'KeyA', { altKey: true });
            assert.equal(edit.selectedFaces.size, 0);
        } finally {
            done();
        }
    },
    async 'modeler: a mirror modifier on half a sphere: shown whole, clipping keeps the seam on the plane, export has it whole, Apply makes it real; undo each'() {
        const { modeler, host, done } = mount();
        try {
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith(label));
            const menu = (name: string, ...path: string[]) => {
                [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith(name))!.click();
                for (const label of path) {
                    assert.ok(item(label) && !item(label)!.disabled, `${name} → ${path.join(' → ')}`);
                    item(label)!.click();
                }
                (document.activeElement as HTMLElement | null)?.blur();
            };
            const settle = async () => { await frame(); await frame(); };
            menu('Add', 'UV sphere');
            const sphere = modeler.model.get()!.root.getObjectByName('Sphere') as Mesh;
            // half of it: the faces on -X go
            key('Tab');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            edit.selectOnly(range(edit.faceCount).filter((f) => edit.faceCenter(f)[0] < 0));
            key('x');
            assert.equal(edit.counts().boundaryEdges, 32);
            key('Tab');
            menu('Object', 'Mirror modifier', 'Add mirror');
            await settle();
            assert.ok(host.querySelector('.modeler-modifier'), 'the properties show the mirror');
            // the mirrored half is picked as the sphere: click on -X, from the front
            const v = modeler.viewport;
            v.viewFrom('front');
            v.frame(undefined, false);
            v.step(0);
            modeler.selection.set([]);
            const rect = v.canvas.getBoundingClientRect();
            const p = new Vector3(-0.6, 0, 0.6).project(v.view.camera);
            assert.equal(v.pick((p.x + 1) / 2 * rect.width, (1 - p.y) / 2 * rect.height), sphere);
            modeler.selection.set([sphere]);
            await settle();
            // clipping: a seam vertex moved along X stays on the plane
            const clip = [...host.querySelectorAll<HTMLLabelElement>('.modeler-check')].find((l) => l.textContent === 'Clipping')!.querySelector('input')!;
            clip.checked = true;
            clip.dispatchEvent(new Event('change'));
            key('Tab');
            key('1', 'Digit1');
            const seam = range(edit.vertexCount).find((i) => Math.abs(edit.position(i)[0]) < 1e-9 && Math.abs(edit.position(i)[1]) < 0.5)!;
            assert.ok(seam !== undefined, 'a vertex on the seam');
            const [, y0, z0] = edit.position(seam);
            edit.selectOnly([seam]);
            key('g');
            for (const k of ['x', '5', 'Enter']) key(k, k === '5' ? 'Digit5' : k === 'Enter' ? 'Enter' : undefined);
            assert.deepEqual(edit.position(seam), [0, y0, z0]);
            key('z', 'KeyZ', { ctrlKey: true });
            key('Tab');
            // the export has it whole (with nothing selected: no "only the selected?" question)
            modeler.selection.set([]);
            const exported = await exportWithModifiers(modeler);
            assert.equal(exported, 960);
            assert.equal(modeler.edit.editMeshOf(sphere).counts().faces, 256); // still half until applied
            // Apply: the edit mesh is the whole sphere, and the mirror is gone; undo brings both back
            modeler.selection.set([sphere]);
            menu('Object', 'Mirror modifier', 'Apply mirror');
            const whole = modeler.edit.editMeshOf(sphere).counts();
            assert.ok(whole.faces === 512 && whole.vertices === 482 && whole.boundaryEdges === 0, `whole: ${JSON.stringify(whole)}`);
            await settle();
            assert.equal(host.querySelector('.modeler-modifier'), null);
            key('z', 'KeyZ', { ctrlKey: true });
            await settle();
            assert.equal(modeler.edit.editMeshOf(sphere).counts().faces, 256);
            assert.ok(host.querySelector('.modeler-modifier'), 'the mirror is back');
        } finally {
            done();
        }
    },

    async 'modeler: the views move by the controls settings (a wheel notch zooms, two fingers orbit, a pinch zooms); Ctrl+, opens Preferences, kept for next time'() {
        // (where the page may keep things: not every test page may)
        const storage = (() => { try { return localStorage; } catch { return null; } })();
        storage?.removeItem('core-modeler-controls');
        const { modeler, done, v } = await cube();
        try {
            const c = v.canvas, r = c.getBoundingClientRect();
            const wheel = (init: WheelEventInit, wheelDeltaY?: number) => {
                const e = new WheelEvent('wheel', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, ...init });
                if (wheelDeltaY !== undefined) Object.defineProperty(e, 'wheelDeltaY', { value: wheelDeltaY });
                c.dispatchEvent(e);
                return e;
            };
            const zoom0 = v.view.zoom, yaw0 = v.view.yaw;
            assert.ok(wheel({ deltaY: 100 }, -120).defaultPrevented, 'the page does not scroll');
            assert.ok(v.view.zoom < zoom0, 'a notch down zooms out');
            await new Promise((res) => setTimeout(res, 300)); // a new gesture
            wheel({ deltaX: 6, deltaY: 0 }, 0);
            assert.ok(v.view.yaw !== yaw0, 'two fingers orbit');
            const zoom1 = v.view.zoom;
            wheel({ deltaY: -4.5, ctrlKey: true });
            assert.ok(v.view.zoom > zoom1, 'a pinch apart zooms in');

            key(',', 'Comma', { ctrlKey: true });
            const dialog = document.querySelector<HTMLDialogElement>('dialog.modeler-preferences');
            assert.ok(dialog?.open, 'Preferences opened');
            [...dialog!.querySelectorAll<HTMLButtonElement>('[role=radio]')].find((b) => b.textContent === 'Mouse')!.click();
            if (storage) assert.equal(JSON.parse(storage.getItem('core-modeler-controls')!).device, 'mouse');
            dialog!.close();

            // the mouse setting: two fingers zoom now, in the UV view too (it shares the settings)
            const yaw1 = v.view.yaw, zoom2 = v.view.zoom;
            await new Promise((res) => setTimeout(res, 300));
            wheel({ deltaX: 6, deltaY: -6 }, 18);
            assert.ok(v.view.yaw === yaw1 && v.view.zoom > zoom2, 'with the mouse setting, scrolling zooms');
            assert.equal(modeler.uv.view.navigation.settings.get().device, 'mouse');
        } finally {
            storage?.removeItem('core-modeler-controls');
            done();
        }
    },

    async 'modeler: Preferences → Keys changes a key (the new one works, the old one not, menus show it, kept); keys wait while it is open; Reset puts them back'() {
        const storage = (() => { try { return localStorage; } catch { return null; } })();
        storage?.removeItem('core-modeler-keys');
        const { modeler, host, done } = await cube();
        try {
            key(',', 'Comma', { ctrlKey: true });
            const dialog = document.querySelector<HTMLDialogElement>('dialog.modeler-preferences')!;
            assert.ok(dialog.open, 'Preferences opened');
            [...dialog.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((b) => b.textContent === 'Keys')!.click();
            const row = () => dialog.querySelector<HTMLElement>('tr[data-command="edit.extrude"]')!;
            row().querySelector<HTMLButtonElement>('.smoke-keys-key')!.click();
            assert.equal(row().querySelector('.smoke-keys-key')!.textContent, 'Press a key…');
            key('k', 'KeyK');
            await frame(); // (the capture finishes after the key)
            assert.equal(row().querySelector('.smoke-keys-key')!.textContent, 'K');
            assert.equal(modeler.keys.label('edit.extrude'), 'K');
            if (storage) assert.ok(JSON.parse(storage.getItem('core-modeler-keys')!)['edit.extrude'], 'kept');
            // while Preferences is open, Tab doesn't switch modes
            key('Tab');
            assert.equal(modeler.edit.mesh.get(), null);
            dialog.close();

            key('Tab');
            assert.ok(modeler.edit.mesh.get(), 'edit mode');
            const edit = modeler.edit.edit!;
            key('3', 'Digit3');
            key('a');
            key('e');
            assert.ok(!modeler.viewport.modalActive, 'E does nothing now');
            key('k', 'KeyK');
            assert.ok(modeler.viewport.modalActive, 'K extrudes');
            key('Escape', 'Escape');
            assert.equal(edit.faceCount, 12);

            // the Mesh menu shows the new key
            [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith('Mesh'))!.click();
            const extrude = [...host.querySelectorAll<HTMLElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith('Extrude'))!;
            assert.equal(extrude.querySelector('.smoke-menu-shortcut')!.textContent, 'K');
            key('Escape', 'Escape');
            (document.activeElement as HTMLElement | null)?.blur();

            modeler.keys.reset();
            assert.equal(modeler.keys.label('edit.extrude'), 'E');
            if (storage) assert.deepEqual(JSON.parse(storage.getItem('core-modeler-keys')!), {});
        } finally {
            storage?.removeItem('core-modeler-keys');
            done();
        }
    },

    async 'modeler: a press on a button or panel isn\'t captured by the keys\' input, so its click still lands (pointer capture only on the canvas itself)'() {
        const { modeler, host, done } = await cube();
        const captured: Element[] = [];
        const real = Element.prototype.setPointerCapture;
        Element.prototype.setPointerCapture = function (this: Element) { captured.push(this); };
        try {
            const button = [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith('File'))!;
            button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }));
            button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0 }));
            assert.ok(!captured.includes(modeler.root), 'the modeler root does not capture a press on a menu button');
            assert.ok(captured.every((c) => c.tagName === 'CANVAS'), `only canvases capture: ${captured.map((c) => c.tagName).join()}`);
        } finally {
            Element.prototype.setPointerCapture = real;
            done();
        }
    },

    async 'modeler: pose mode (Shift+Tab) on a skinned mesh: a click picks a bone, R turns it and the mesh follows, Alt+R puts it back to where it was bound, undo; the export keeps the skin'() {
        const bytes = await skinnedArmGlb();

        const { modeler, done } = mount();
        try {
            await modeler.openFiles([{ name: 'arm.glb', bytes }]);
            const root = modeler.model.get()!.root;
            const arm = root.getObjectByName('Arm') as SkinnedMesh;
            const up = root.getObjectByName('Upper') as Bone;
            assert.ok(arm.isSkinnedMesh && isBone(up), 'a skinned mesh and its bones');
            assert.ok(Math.abs(up.rotation.z - 0.8) < 1e-4, 'opened as it was posed');
            const v = modeler.viewport;
            v.viewFrom('front');
            v.frame(undefined, false);
            v.step(0);
            (document.activeElement as HTMLElement | null)?.blur();

            // pose mode from the skinned mesh: its armature
            modeler.selection.set([arm]);
            key('Tab', 'Tab', { shiftKey: true });
            assert.ok(modeler.pose.get(), 'pose mode');
            assert.ok(v.bones.count >= 2, 'the bones are drawn');
            const head = up.getWorldPosition(new Vector3()), tip = new Vector3(0, 0.5, 0).applyMatrix4(up.matrixWorld);
            const at = v.view.worldToScreen(head.clone().lerp(tip, 0.5));
            assert.equal(v.pick(at.x, at.y), up);
            modeler.selection.set([up]);

            // where the cylinder's top is drawn, through its skin
            const top = () => {
                let best = -Infinity;
                const p = new Vector3();
                for (let i = 0; i < arm.geometry.getAttribute('position').count; i++) {
                    arm.getVertexPosition(i, p);
                    arm.applyBoneTransform(i, p);
                    best = Math.max(best, p.y);
                }
                return best;
            };
            const posed = top();
            assert.ok(posed < 1.95, `the top leans: ${posed}`);
            key('r', 'KeyR', { altKey: true });
            assert.ok(Math.abs(up.rotation.z) < 1e-4, `Alt+R clears to the bind pose: ${up.rotation.z}`);
            assert.ok(Math.abs(top() - 2) < 1e-3, 'the cylinder stands straight');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.ok(Math.abs(up.rotation.z - 0.8) < 1e-4, 'undo puts the pose back');

            // R with a typed amount turns the bone, and the mesh with it
            const turned = up.quaternion.clone();
            key('r');
            key('9', 'Digit9'); key('0', 'Digit0');
            key('Enter', 'Enter');
            assert.ok(up.quaternion.angleTo(turned) > 0.1, 'turned');
            assert.ok(Math.abs(top() - posed) > 1e-3, 'the mesh follows');

            // Shift+Tab again: object mode, the armature selected; the export still has the skin
            key('Tab', 'Tab', { shiftKey: true });
            assert.equal(modeler.pose.get(), null);
            const back = await new GLTFLoader().parseAsync((await exportGlb(modeler.model.get()!)).buffer as ArrayBuffer, '');
            let skins = 0, bones = 0;
            back.scene.traverse((o) => { if ((o as SkinnedMesh).isSkinnedMesh) skins++; if (isBone(o)) bones++; });
            assert.equal(skins, 1);
            assert.equal(bones, 2);
        } finally {
            done();
        }
    },

    async 'modeler: Add → Armature puts one bone in; Shift+Tab poses it, G moves the bone, Alt+G clears; Tab leaves pose mode'() {
        const { modeler, host, done } = mount();
        try {
            [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith('Add'))!.click();
            [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.startsWith('Armature'))!.click();
            (document.activeElement as HTMLElement | null)?.blur();
            const armature = modeler.selection.get()[0];
            assert.equal(armature.name, 'Armature');
            const bone = armature.children[0];
            assert.ok(isBone(bone));
            key('Tab', 'Tab', { shiftKey: true });
            assert.equal(modeler.pose.get(), armature);
            key('a');
            assert.ok(modeler.selection.get().length === 1 && modeler.selection.get()[0] === bone, 'A selects its bones');
            key('g');
            key('x', 'KeyX'); key('2', 'Digit2'); key('Enter', 'Enter');
            assert.ok(Math.abs(bone.position.x - 2) < 1e-6, `moved: ${bone.position.x}`);
            key('g', 'KeyG', { altKey: true });
            assert.ok(bone.position.x === 0, 'Alt+G clears');
            key('Tab');
            assert.ok(modeler.pose.get() === null, 'Tab leaves pose mode');
            assert.deepEqual(modeler.selection.get(), [armature]);
        } finally {
            done();
        }
    },

    async 'modeler: armature edit mode (Tab): G on a joint moves both bones meeting there, and the skinned mesh stays put; E extrudes, X deletes, undo; Tab puts the pose back'() {
        const { modeler, done } = mount();
        try {
            await modeler.openFiles([{ name: 'arm.glb', bytes: await skinnedArmGlb() }]);
            const root = modeler.model.get()!.root;
            const arm = root.getObjectByName('Arm') as SkinnedMesh;
            const lower = root.getObjectByName('Lower') as Bone, up = root.getObjectByName('Upper') as Bone;
            const v = modeler.viewport;
            v.viewFrom('front');
            v.frame(undefined, false);
            v.step(0);
            (document.activeElement as HTMLElement | null)?.blur();
            const drawn = () => {
                const out: number[] = [];
                const p = new Vector3();
                arm.updateMatrixWorld(true);
                arm.skeleton.update();
                for (let i = 0; i < arm.geometry.getAttribute('position').count; i++) {
                    arm.getVertexPosition(i, p);
                    arm.applyBoneTransform(i, p);
                    out.push(...p.toArray());
                }
                return out;
            };
            const same = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) < 1e-4);
            const posed = drawn();

            // Tab on the skinned mesh's armature: the bones at rest, the cylinder straight
            modeler.selection.set([armatureOfBone(lower)]);
            key('Tab', 'Tab');
            const edit = modeler.armatureEdit.get()!;
            assert.ok(edit, 'armature edit mode');
            assert.ok(Math.abs(up.rotation.z) < 1e-4, 'at rest');
            const rest = drawn();
            assert.ok(!same(rest, posed), 'not posed while editing');

            // click the knee (lower's tip, upper's head), then G X 0.5
            const knee = new Vector3().setFromMatrixPosition(up.matrixWorld);
            const at = v.view.worldToScreen(knee);
            v.onJointPick?.(edit.pick(at.x, at.y, v.view.camera, v.size.width, v.size.height), false);
            assert.equal([...edit.selection].join(), edit.keyOf(lower, 'tail'));
            key('g'); key('x', 'KeyX'); key('.', 'Period'); key('5', 'Digit5'); key('Enter', 'Enter');
            assert.ok(new Vector3().setFromMatrixPosition(up.matrixWorld).distanceTo(knee.clone().add(new Vector3(0.5, 0, 0))) < 1e-4, 'the knee moved');
            assert.ok(same(drawn(), rest), 'the mesh stays put');

            // E from Upper's tip, Z 1: a third bone; X deletes it again; undo twice
            for (const k of [...edit.selection]) edit.selection.delete(k);
            edit.selection.add(edit.keyOf(up, 'tail'));
            key('e'); key('z', 'KeyZ'); key('1', 'Digit1'); key('Enter', 'Enter');
            assert.equal(edit.bones.length, 3);
            key('a');
            for (const k of edit.jointsOf([lower, up])) edit.selection.delete(k);
            for (const k of edit.jointsOf([edit.bones[2]])) edit.selection.add(k);
            key('x', 'KeyX');
            assert.ok(edit.bones.length === 2, 'X deletes it');
            key('z', 'KeyZ', { ctrlKey: true });
            assert.ok(edit.bones.length === 3, 'undo brings it back');
            key('z', 'KeyZ', { ctrlKey: true });
            key('z', 'KeyZ', { ctrlKey: true });
            assert.ok(edit.bones.length === 2, 'and the extrude goes');
            assert.ok(new Vector3().setFromMatrixPosition(up.matrixWorld).distanceTo(knee) < 1e-4, 'the knee back');
            key('z', 'KeyZ', { ctrlKey: true, shiftKey: true });

            // Tab: object mode, posed again (from the new rest: the knee where it was moved)
            key('Tab', 'Tab');
            assert.ok(!modeler.armatureEdit.get(), 'object mode');
            assert.ok(!same(drawn(), rest), 'posed again');
            assert.ok(new Vector3().setFromMatrixPosition(up.matrixWorld).distanceTo(knee.clone().add(new Vector3(0.5, 0, 0))) < 1e-4, 'the knee where it was moved');
            const back = await new GLTFLoader().parseAsync((await exportGlb(modeler.model.get()!)).buffer as ArrayBuffer, '');
            let bones = 0;
            back.scene.traverse((o) => { if (isBone(o)) bones++; });
            assert.equal(bones, 2);
        } finally {
            done();
        }
    },
};

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** exports the model as .glb (with its modifiers, as the File menu does) and counts its triangles */
async function exportWithModifiers(modeler: ReturnType<typeof createModeler>): Promise<number> {
    const saved = await captureSave(() => modeler.exportAs('glb'));
    const back = await new GLTFLoader().parseAsync(saved.buffer as ArrayBuffer, '');
    return meshes(back.scene).reduce((n, m) => n + m.geometry.index!.count / 3, 0);
}

/** runs `work`, catching the one file it saves (through the save dialog, stubbed) */
async function captureSave(work: () => Promise<unknown>): Promise<Uint8Array> {
    const g = globalThis as { showSaveFilePicker?: unknown };
    const had = Object.prototype.hasOwnProperty.call(g, 'showSaveFilePicker');
    const real = g.showSaveFilePicker;
    let saved: Uint8Array | null = null;
    g.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (b: Uint8Array) => { saved = b; }, close: async () => {} }) });
    try {
        await work();
    } finally {
        if (had) g.showSaveFilePicker = real;
        else delete g.showSaveFilePicker;
    }
    if (!saved) throw new Error('nothing was saved');
    return saved;
}
