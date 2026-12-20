import { Mesh, MeshStandardMaterial, Texture } from 'three';
import { assert, type TestSuite } from './assert';
import {
    AssetLibrary, Runtime, assetKind, materialAsset, materialDoc, modelParts, defineBuiltins, loadProject, memorySource, meshOf, modelAnimations, modelError, modelOf,
    newProject, normalizePath, textureAsset, audioOf, exportGame, GAME_ASSETS_GLOBAL,
} from '../engine';
import { EditorSession } from '../editor/session';
import { memoryStore } from '../editor/store';
import { triangleFbx, triangleGltf, tinyTga } from './gltf-fixture';

const text = (s: string) => new TextEncoder().encode(s);
const wait = async (until: () => boolean, ms = 2000) => {
    const end = Date.now() + ms;
    while (!until()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((r) => setTimeout(r, 10));
    }
};

export const assetsTests: TestSuite = {
    'assets: paths, kinds, and the library adds, replaces and removes'() {
        assert.equal(normalizePath('./assets//models/../robot.glb'), 'assets/robot.glb');
        assert.equal(normalizePath('assets\\a.png'), 'assets/a.png');
        assert.equal(assetKind('assets/a.GLB'), 'model');
        assert.equal(assetKind('assets/a.jpeg'), 'texture');
        assert.equal(assetKind('assets/a.ogg'), 'audio');
        assert.equal(assetKind('assets/a.bin'), null);

        const lib = new AssetLibrary();
        const seen: string[] = [];
        lib.onChange((p) => seen.push(p));
        const a = lib.set('./assets/a.png', text('one'));
        assert.equal(a.path, 'assets/a.png');
        assert.ok(lib.url('assets/a.png')!.length > 0);
        lib.set('assets/b.glb', text('two'));
        assert.deepEqual(lib.paths(), ['assets/a.png', 'assets/b.glb']);
        assert.deepEqual(lib.paths('model'), ['assets/b.glb']);
        lib.set('assets/a.png', text('three'));
        assert.equal(new TextDecoder().decode(lib.get('assets/a.png')!.bytes), 'three');
        lib.delete('assets/a.png');
        assert.equal(lib.has('assets/a.png'), false);
        assert.deepEqual(seen, ['assets/a.png', 'assets/b.glb', 'assets/a.png', 'assets/a.png']);
    },

    async 'assets: a project loads its listed assets; one it cannot read is listed as missing'() {
        const files = newProject('Assets');
        const doc = JSON.parse(files['project.json']);
        doc.assets = ['assets/a.png', 'assets/gone.png'];
        files['project.json'] = JSON.stringify(doc);
        const rt = new Runtime();
        defineBuiltins(rt);
        rt.assets.set('assets/old.png', text('left over'));
        const loaded = await loadProject(rt, memorySource(files, { 'assets/a.png': text('png') }));
        assert.deepEqual(rt.assets.paths(), ['assets/a.png']);
        assert.deepEqual(loaded.missing.map((m) => m.path), ['assets/gone.png']);
        assert.deepEqual(loaded.doc.assets, ['assets/a.png', 'assets/gone.png']);
        rt.dispose();
    },

    'assets: Mesh takes a texture asset, and picks up a replaced one'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        assert.deepEqual((rt.registry.get('Mesh')!.schema.fields.texture as any).accept, ['.png', '.jpg', '.jpeg', '.webp', '.tga']);
        const e = rt.world.create('e');
        const m = rt.world.addComponent(e, 'Mesh', { texture: 'assets/wood.png' }) as object;
        const material = () => (meshOf(m) as Mesh<any, MeshStandardMaterial>).material;
        assert.equal(material().map, null);
        rt.assets.set('assets/wood.png', text('png'));
        const first = material().map;
        assert.ok(first instanceof Texture);
        assert.equal(textureAsset(rt, 'assets/wood.png'), first);
        rt.assets.set('assets/wood.png', text('png 2'));
        assert.ok(material().map instanceof Texture);
        assert.ok(material().map !== first, 'replaced');
        rt.assets.delete('assets/wood.png');
        assert.equal(material().map, null);
        rt.dispose();
    },

    async 'assets: Model loads a .gltf and its .bin from the assets, and plays a clip while it animates'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const { gltf, bin } = triangleGltf();
        rt.assets.set('assets/models/tri.gltf', text(gltf));
        rt.assets.set('assets/models/tri.bin', bin);
        const e = rt.world.create('e');
        const m = rt.world.addComponent(e, 'Model', { model: 'assets/models/tri.gltf', animation: 'Bob' }) as object;
        await wait(() => modelOf(m) !== null || modelError(m) !== null);
        assert.equal(modelError(m), null);
        const root = modelOf(m)!;
        assert.equal(root.parent, e);
        assert.deepEqual(modelAnimations(m), ['Bob']);
        const tri = root.getObjectByName('Tri')!;
        rt.update(0.5);
        assert.ok(Math.abs(tri.position.y - 0.5) < 1e-6, `moved by the clip: ${tri.position.y}`);

        // a second entity shares the parsed model, as its own copy
        const m2 = rt.world.addComponent(rt.world.create('f'), 'Model', { model: 'assets/models/tri.gltf' }) as object;
        await wait(() => modelOf(m2) !== null);
        assert.ok(modelOf(m2) !== root);

        rt.world.removeComponent(e, 'Model');
        assert.equal(root.parent, null);
        rt.dispose();
    },

    async 'assets: Model loads an .fbx; .fbx models and .tga textures are assets'() {
        assert.equal(assetKind('assets/Models/SM_Prop_01.FBX'), 'model');
        assert.equal(assetKind('assets/Textures/Atlas.tga'), 'texture');
        const rt = new Runtime();
        defineBuiltins(rt);
        rt.assets.set('assets/models/tri.fbx', text(triangleFbx()));
        rt.assets.set('assets/textures/tiny.tga', tinyTga());
        const e = rt.world.create('e');
        const m = rt.world.addComponent(e, 'Model', { model: 'assets/models/tri.fbx' }) as object;
        await wait(() => modelOf(m) !== null || modelError(m) !== null);
        assert.equal(modelError(m), null);
        const tri = modelOf(m)!.getObjectByName('Tri') as Mesh;
        assert.ok(tri?.isMesh, 'the FBX mesh is in the model');
        assert.equal(tri.position.y, 2);
        assert.equal(tri.geometry.getAttribute('position').count, 3);
        assert.deepEqual(modelAnimations(m), []);
        assert.ok(textureAsset(rt, 'assets/textures/tiny.tga') instanceof Texture);
        rt.dispose();
    },

    'assets: material assets make standard materials, follow their textures, and can list slots'() {
        assert.equal(assetKind('assets/Mats/Atlas.material.json'), 'material');
        assert.equal(assetKind('assets/data.json'), null);
        const rt = new Runtime();
        const json = (v: unknown) => text(JSON.stringify(v));
        rt.assets.set('assets/atlas.png', new Uint8Array([1]));
        rt.assets.set('assets/a.material.json', json(materialDoc({ color: '#ff0000', map: 'assets/atlas.png', transparent: true, opacity: 0.5, doubleSided: true })));
        rt.assets.set('assets/b.material.json', json(materialDoc({ emissive: '#00ff00', emissiveIntensity: 2 })));
        rt.assets.set('assets/ab.material.json', json(materialDoc({ slots: ['assets/a.material.json', 'assets/b.material.json'] })));
        const a = materialAsset(rt, 'assets/a.material.json') as MeshStandardMaterial;
        assert.ok(a instanceof MeshStandardMaterial);
        assert.equal(a.color.getHexString(), 'ff0000');
        assert.equal(a.map, textureAsset(rt, 'assets/atlas.png'));
        assert.equal(a.transparent, true);
        assert.equal(a.opacity, 0.5);
        assert.equal(materialAsset(rt, 'assets/a.material.json'), a);
        const ab = materialAsset(rt, 'assets/ab.material.json') as MeshStandardMaterial[];
        assert.ok(Array.isArray(ab) && ab[0] === a);
        assert.equal(ab[1].emissive.getHexString(), '00ff00');
        // a replaced texture: the material is made again with it (and so is the slot list)
        rt.assets.set('assets/atlas.png', new Uint8Array([2]));
        const a2 = materialAsset(rt, 'assets/a.material.json') as MeshStandardMaterial;
        assert.ok(a2 !== a && a2.map === textureAsset(rt, 'assets/atlas.png') && a2.map !== a.map);
        assert.ok((materialAsset(rt, 'assets/ab.material.json') as MeshStandardMaterial[])[0] === a2);
        // not a material
        rt.assets.set('assets/bad.material.json', text('{"format":"other"}'));
        assert.equal(materialAsset(rt, 'assets/bad.material.json'), null);
        assert.equal(materialAsset(rt, 'assets/none.material.json'), null);
        rt.dispose();
    },

    async 'assets: a Model can show one mesh of its model, with a material asset'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        rt.assets.set('assets/tri.fbx', text(triangleFbx()));
        rt.assets.set('assets/red.material.json', text(JSON.stringify(materialDoc({ color: '#ff0000' }))));
        const e = rt.world.create('e');
        const m = rt.world.addComponent(e, 'Model', { model: 'assets/tri.fbx', part: 'Tri', material: 'assets/red.material.json' }) as object;
        await wait(() => modelOf(m) !== null || modelError(m) !== null);
        assert.equal(modelError(m), null);
        assert.deepEqual(modelParts(m), ['Tri']);
        const mesh = modelOf(m)!.children[0] as Mesh;
        assert.equal(mesh.name, 'Tri');
        // in its own space: not at y = 2, where the file places it
        assert.equal(mesh.position.y, 0);
        assert.equal((mesh.material as MeshStandardMaterial).color.getHexString(), 'ff0000');

        // a part the model doesn't have
        const bad = rt.world.addComponent(rt.world.create('f'), 'Model', { model: 'assets/tri.fbx', part: 'Nope' }) as object;
        await wait(() => modelError(bad) !== null);
        assert.ok(/no mesh "Nope"/.test(modelError(bad)!));
        rt.dispose();
    },

    async 'assets: a Model whose asset is missing shows nothing and says why'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const m = rt.world.addComponent(rt.world.create('e'), 'Model', { model: 'assets/none.glb' }) as object;
        await wait(() => modelError(m) !== null);
        assert.ok(/no asset/.test(modelError(m)!));
        assert.equal(modelOf(m), null);
        rt.dispose();
    },

    'assets: Audio is silent in edit mode (and without Web Audio)'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        rt.assets.set('assets/a.ogg', text('ogg'));
        const a = rt.world.addComponent(rt.world.create('e'), 'Audio', { clip: 'assets/a.ogg' }) as object;
        assert.equal(audioOf(a), null);
        rt.setMode('play');
        assert.equal(audioOf(a), null);
        rt.dispose();
    },
};

export const assetSessionTests: TestSuite = {
    async 'session assets: import, save, save as, reopen, export and delete'() {
        const store = memoryStore(newProject('Assets'), 'Assets');
        (store as any).kind = 'browser';
        const s = new EditorSession();
        await s.open(store);
        assert.deepEqual(s.assets(), []);
        assert.equal(s.assetPath('C:\\models\\robot.glb'), 'assets/robot.glb');

        const path = s.importAsset('wood.png', text('png'));
        assert.equal(path, 'assets/wood.png');
        assert.ok(s.dirty.get());
        assert.deepEqual(s.assets(), ['assets/wood.png']);
        assert.ok(s.runtime.assets.has(path));
        assert.equal(store.bytes[path], undefined);
        await s.save();
        assert.ok(!s.dirty.get());
        assert.equal(new TextDecoder().decode(store.bytes[path]), 'png');
        assert.deepEqual(JSON.parse(store.files['project.json']).assets, ['assets/wood.png']);

        // replacing keeps one entry, and marks it unsaved
        s.importAsset('wood.png', text('png 2'));
        assert.deepEqual(s.assets(), ['assets/wood.png']);
        assert.ok(s.dirty.get());
        await s.save();
        assert.equal(new TextDecoder().decode(store.bytes[path]), 'png 2');

        // reopening reads it back
        const again = new EditorSession();
        await again.open(store);
        assert.equal(new TextDecoder().decode(again.runtime.assets.get(path)!.bytes), 'png 2');
        assert.deepEqual(again.missingAssets.get(), []);

        // save as copies assets; export packs them
        const copy = memoryStore({}, 'Copy');
        (copy as any).kind = 'browser';
        await again.saveTo(copy, 'Copy');
        assert.equal(new TextDecoder().decode(copy.bytes[path]), 'png 2');
        assert.deepEqual(Object.keys(again.projectAssets()), [path]);

        // delete: no longer listed or loaded; Save deletes the file
        again.deleteAsset(path);
        assert.deepEqual(again.assets(), []);
        assert.ok(!again.runtime.assets.has(path));
        assert.ok(copy.bytes[path], 'kept until Save');
        await again.save();
        assert.deepEqual(JSON.parse(copy.files['project.json']).assets, []);
        assert.ok(!copy.bytes[path], 'deleted by Save');
    },

    async 'session assets: a listed asset that is gone is reported, and importing it again fixes it'() {
        const files = newProject('Gone');
        const doc = JSON.parse(files['project.json']);
        doc.assets = ['assets/gone.glb'];
        files['project.json'] = JSON.stringify(doc);
        const s = new EditorSession();
        await s.open(memoryStore(files, 'Gone'));
        assert.deepEqual(s.missingAssets.get().map((m) => m.path), ['assets/gone.glb']);
        s.importAsset('gone.glb', text('glb'));
        assert.deepEqual(s.missingAssets.get(), []);
    },

    async 'export: assets go in game.js as base64, and the player reads them back'() {
        const files = exportGame(newProject('X'), { player: '// player' }, { 'assets/a.bin': new Uint8Array([0, 1, 2, 255]) });
        const ctx: Record<string, any> = {};
        new Function('globalThis', files['game.js'])(ctx);
        assert.deepEqual(Object.keys(ctx[GAME_ASSETS_GLOBAL]), ['assets/a.bin']);
        assert.equal(atob(ctx[GAME_ASSETS_GLOBAL]['assets/a.bin']).length, 4);
        assert.ok(!exportGame(newProject('X'), { player: '' })['game.js'].includes(GAME_ASSETS_GLOBAL), 'no assets, no global');
    },
};
