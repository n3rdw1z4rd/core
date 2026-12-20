// Assets in the editor, in a real page: dropping a model imports it and adds it to the scene,
// asset fields are dropdowns of the project's assets, and the model's clips are listed.
import { assert, type TestSuite } from '../assert';
import { createEditor, memoryStore } from '../../editor';
import { modelOf, newProject, textureAsset } from '../../engine';
import { triangleFbx, triangleGlb, tinyTga } from '../gltf-fixture';
import { unityPackageBytes } from '../unity-fixture';

const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const wait = async (until: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!until()) {
        if (Date.now() > end) throw new Error('timed out');
        await frame();
    }
};

/** an editor with a project open (given at start, so it doesn't open its last one after) */
async function mount(name: string) {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
    document.body.append(host);
    const store = memoryStore(newProject(name), name);
    const editor = createEditor(host, { project: store });
    editor.viewport.stop();
    await wait(() => editor.session.project.get()?.store === store);
    return { editor, host, done: () => { editor.dispose(); host.remove(); } };
}

function drop(target: Element, files: File[]): void {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}

export const assetsBrowserTests: TestSuite = {
    async 'unity: a dropped .unitypackage asks what to import; a ticked prefab comes in, with its model, material and texture'() {
        const { editor, host, done } = await mount('Unity');
        try {
            const s = editor.session;
            drop(host.querySelector('.editor')!, [new File([await unityPackageBytes() as Uint8Array<ArrayBuffer>], 'PolygonTest.unitypackage')]);
            await wait(() => !!document.querySelector('dialog.smoke-sheet[open] .editor-unity-item'));
            const dialog = document.querySelector('dialog.smoke-sheet[open]')!;
            assert.ok(dialog.textContent!.includes('1 prefabs, 1 models, 1 materials and 1 textures'), dialog.textContent!);
            const items = [...dialog.querySelectorAll('.editor-unity-item')];
            assert.deepEqual(items.map((i) => i.textContent), ['SM_Prop_Crate_01']);
            const importButton = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Import')!;
            assert.ok(importButton.disabled, 'nothing ticked yet');
            // the search hides what doesn't match
            const search = dialog.querySelector<HTMLInputElement>('.editor-unity-search')!;
            search.value = 'tree';
            search.dispatchEvent(new Event('input'));
            assert.equal(dialog.querySelectorAll('.editor-unity-item').length, 0);
            search.value = 'crate';
            search.dispatchEvent(new Event('input'));
            dialog.querySelector<HTMLInputElement>('.editor-unity-item input')!.click();
            assert.ok(!importButton.disabled);
            importButton.click();

            // it's imported, with nothing to note (its collider comes across too)
            await wait(() => s.prefabs().includes('SM_Prop_Crate_01'));
            assert.deepEqual([...s.assets()].sort(), [
                'assets/PolygonTest/Materials/Atlas_Mat.material.json',
                'assets/PolygonTest/Models/SM_Prop_Crate_01.fbx',
                'assets/PolygonTest/Textures/Atlas_01.tga',
            ]);
            // the one prefab is placed, and its mesh shows
            await wait(() => s.world.findByName('SM_Prop_Crate_01').length > 0);
            assert.equal(document.querySelector('dialog.smoke-ask[open]'), null);
            const copy = s.world.findByName('SM_Prop_Crate_01')[0];
            assert.equal((copy.children.find((c) => c.name === 'Collider') as typeof copy).userData.components.Collider.shape, 'box');
            const meshEntity = copy.children.find((c) => c.name === 'SM_Prop_Crate_01 (mesh)')!;
            const model = (meshEntity as typeof copy).userData.components.Model;
            await wait(() => modelOf(model) !== null);
            assert.ok(modelOf(model)!.getObjectByName('Tri'), 'the mesh shows');
            assert.equal(s.dirty.get(), true);
        } finally {
            done();
        }
    },


    async 'assets: a dropped .fbx is added to the scene, and a .tga decodes as a texture'() {
        const { editor, host, done } = await mount('Fbx');
        try {
            const s = editor.session;
            drop(host.querySelector('.editor')!, [
                new File([triangleFbx()], 'tri.fbx'),
                new File([tinyTga() as Uint8Array<ArrayBuffer>], 'tiny.tga'),
            ]);
            await wait(() => s.world.findByName('tri').length > 0);
            assert.deepEqual([...s.assets()].sort(), ['assets/tiny.tga', 'assets/tri.fbx']);
            const model = s.world.findByName('tri')[0].userData.components.Model;
            await wait(() => modelOf(model) !== null);
            assert.ok(modelOf(model)!.getObjectByName('Tri'), 'the FBX mesh is shown');
            const texture = textureAsset(s.runtime, 'assets/tiny.tga')!;
            await wait(() => (texture.image as { width?: number } | undefined)?.width === 2);
            assert.equal((texture.image as { height: number }).height, 2);
        } finally {
            done();
        }
    },


    async 'assets: a dropped .glb is imported and added to the scene; asset fields list the assets'() {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
        document.body.append(host);
        const editor = createEditor(host);
        editor.viewport.stop();
        try {
            await editor.open(memoryStore(newProject('Drop'), 'Drop'));
            const s = editor.session;
            const dt = new DataTransfer();
            dt.items.add(new File([triangleGlb() as Uint8Array<ArrayBuffer>], 'tri.glb', { type: 'model/gltf-binary' }));
            const root = host.querySelector('.editor')!;
            const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
            root.dispatchEvent(over);
            assert.ok(over.defaultPrevented, 'files can be dropped');
            root.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
            // a modal Loading box until the model shows in the scene
            await wait(() => document.querySelector('dialog.smoke-busy') !== null);

            await wait(() => s.world.findByName('tri').length > 0);
            assert.deepEqual(s.assets(), ['assets/tri.glb']);
            assert.ok(s.dirty.get());
            const e = s.world.findByName('tri')[0];
            assert.equal(s.selection.get(), e.uuid);
            const model = e.userData.components.Model;
            await wait(() => document.querySelector('dialog.smoke-busy') === null);
            assert.ok(modelOf(model) !== null, 'the model has loaded once the box has gone');
            assert.ok(modelOf(model)!.getObjectByName('Tri'));

            // the inspector: the model field is a dropdown with the asset and Import…, the clip field lists Bob
            await frame();
            const inspector = host.querySelector('.editor-inspector')!;
            const text = inspector.textContent ?? '';
            assert.ok(text.includes('tri.glb'), `the model field shows the asset: ${text.slice(0, 200)}`);
            const selects = () => [...inspector.querySelectorAll('select')] as HTMLSelectElement[];
            const modelSelect = selects().find((x) => [...x.options].some((o) => o.textContent === 'Import…'))!;
            assert.ok(modelSelect, 'the model field is a dropdown');
            assert.deepEqual([...modelSelect.options].map((o) => o.textContent), ['(none)', 'tri.glb', 'Import…']);
            assert.equal(modelSelect.value, 'assets/tri.glb');

            // the clip field lists the model's clips when opened; picking one is an edit
            const clip = selects().find((x) => x.getAttribute('aria-label') === 'Animation')!;
            assert.ok(clip, 'the animation field is a dropdown');
            clip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            assert.deepEqual([...clip.options].map((o) => o.textContent), ['(none)', 'Bob']);
            clip.value = 'Bob';
            clip.dispatchEvent(new Event('change', { bubbles: true }));
            assert.equal(model.animation, 'Bob');
            const tri = modelOf(model)!.getObjectByName('Tri')!;
            s.runtime.update(0.5);
            assert.ok(tri.position.y > 0.4, 'the clip plays while it animates');

            // Mesh's texture field is an asset dropdown too: only images, so nothing but (none)/Import…
            const cube = s.world.findByName('Cube')[0];
            s.selection.set(cube.uuid);
            await frame();
            assert.ok((inspector.textContent ?? '').includes('Texture'));
        } finally {
            editor.dispose();
            host.remove();
        }
    },

    async 'assets: Import assets… uses an in-page file input and imports the picked file'() {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
        document.body.append(host);
        const editor = createEditor(host);
        editor.viewport.stop();
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {}; // no real dialog in a test
        try {
            await editor.open(memoryStore(newProject('Pick'), 'Pick'));
            // the menu holding Assets → Import assets…
            const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.smoke-menu-item')].find((x) => x.textContent?.includes(label));
            for (const button of host.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')) {
                button.click();
                if (item('Assets')) break;
                button.click();
            }
            item('Assets')!.click();
            await frame();
            item('Import assets…')!.click();
            await wait(() => document.querySelector('input[type=file]') !== null);
            const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
            assert.ok(input.multiple, 'several assets can be picked');
            assert.ok(input.accept.split(',').includes('.glb'), `models are offered: ${input.accept}`);
            const dt = new DataTransfer();
            dt.items.add(new File([triangleGlb() as Uint8Array<ArrayBuffer>], 'tri.glb', { type: 'model/gltf-binary' }));
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
            await wait(() => editor.session.assets().includes('assets/tri.glb'));
            assert.equal(document.querySelector('input[type=file]'), null);
        } finally {
            HTMLInputElement.prototype.click = click;
            editor.dispose();
            host.remove();
        }
    },

};

/** A short silent mono WAV. */
function silentWav(samples = 800, rate = 8000): Uint8Array {
    const out = new Uint8Array(44 + samples * 2);
    const v = new DataView(out.buffer);
    const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, samples * 2, true);
    return out;
}

assetsBrowserTests['assets: Audio is silent while editing; in play mode it loads its clip, heard through the game camera'] = async () => {
    const { Runtime, defineBuiltins, audioOf, audioListener, activeCamera } = await import('../../engine');
    const rt = new Runtime();
    defineBuiltins(rt);
    rt.assets.set('assets/beep.wav', silentWav());
    rt.world.addComponent(rt.world.create('cam'), 'Camera');
    const a = rt.world.addComponent(rt.world.create('speaker'), 'Audio', { clip: 'assets/beep.wav', positional: true, autoplay: false }) as object;
    assert.equal(audioOf(a), null);
    rt.setMode('play');
    const sound = audioOf(a)!;
    assert.ok(sound, 'a sound in play mode');
    assert.equal(sound.name, 'Audio');
    await wait(() => sound.buffer !== null);
    assert.ok(sound.buffer!.duration > 0);
    rt.update(1 / 60);
    assert.equal(audioListener(rt)!.parent, activeCamera(rt));
    rt.setMode('edit');
    assert.equal(audioOf(a), null);
    rt.dispose();
};
