// The modeler's library, in Node: opening model files and Unity prefabs as models, and exporting
// OBJ and STL (glTF export needs a browser: see browser/modeler-tests.tsx).
import { Box3, BoxGeometry, DataTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3 } from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { assert, type TestSuite } from './assert';
import { describeStats, exportObj, exportStl, findReferenced, memoryLibraryStore, mergeModel, modelStats, ModelerAssetLibrary, ModelLibrary, parseLibraryQuery, sha256Js, facing, texturesArrived } from '../modeler';
import { triangleFbx, triangleGlb, triangleGltf } from './gltf-fixture';
import { unityPackageBytes } from './unity-fixture';

const text = (s: string) => new TextEncoder().encode(s);
const close = (a: number, b: number, eps = 1e-5) => Math.abs(a - b) < eps;
const meshes = (o: { traverse(f: (o: any) => void): void }) => { const out: Mesh[] = []; o.traverse((x) => { if (x.isMesh) out.push(x); }); return out; };

/** a unit quad in the XY plane, as an .obj with a material in a .mtl */
const QUAD_OBJ = `mtllib quad.mtl
o Quad
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
vt 0 0
vt 1 0
vt 1 1
vt 0 1
usemtl Red
f 1/1 2/2 3/3
f 1/1 3/3 4/4
`;
const QUAD_MTL = 'newmtl Red\nKd 1 0 0\n';

export const modelerTests: TestSuite = {
    'modeler: a referenced file is found next to the model, or else by its name anywhere'() {
        const lib = new ModelLibrary();
        lib.addFiles([{ name: 'a/b/model.fbx', bytes: text('') }, { name: 'a/b/tex/wood.png', bytes: text('') }, { name: 'other/wood.png', bytes: text('') }, { name: 'a/stone.png', bytes: text('') }]);
        assert.equal(findReferenced(lib.files, 'files/a/b/model.fbx', 'tex/wood.png'), 'files/a/b/tex/wood.png');
        // an absolute path from the artist's machine: by name, the nearest one
        assert.equal(findReferenced(lib.files, 'files/a/b/model.fbx', 'C:\\Art\\Wood.PNG'), 'files/a/b/tex/wood.png');
        assert.equal(findReferenced(lib.files, 'files/a/b/model.fbx', '../stone.png'), 'files/a/stone.png');
        assert.equal(findReferenced(lib.files, 'files/a/b/model.fbx', 'missing.png'), null);
        lib.dispose();
    },

    async 'modeler: .glb, .gltf (with its .bin), .fbx and .obj (with its .mtl) open as models'() {
        const lib = new ModelLibrary();
        const { gltf, bin } = triangleGltf('tri.bin');
        const [glb, gltfPath, fbx, obj] = lib.addFiles([
            { name: 'tri.glb', bytes: triangleGlb() },
            { name: 'tri.gltf', bytes: text(gltf) },
            { name: 'Tri.fbx', bytes: text(triangleFbx()) },
            { name: 'quad.obj', bytes: text(QUAD_OBJ) },
            { name: 'tri.bin', bytes: bin },
            { name: 'quad.mtl', bytes: text(QUAD_MTL) },
        ]);
        assert.deepEqual(lib.models().sort(), [glb, gltfPath, fbx, obj].sort());

        const a = await lib.openFile(glb);
        assert.equal(a.name, 'tri');
        assert.matchObject(modelStats(a.root, true), { objects: 1, meshes: 1, vertices: 3, triangles: 1 });

        const b = await lib.openFile(gltfPath);
        assert.deepEqual(b.clips.map((c) => c.name), ['Bob']);
        assert.deepEqual(b.root.children.map((o) => o.name), ['Tri']);

        const c = await lib.openFile(fbx);
        assert.equal(meshes(c.root)[0].name, 'Tri');
        assert.ok(close(meshes(c.root)[0].getWorldPosition(new Vector3()).y, 2), 'the FBX mesh sits at y = 2');

        const d = await lib.openFile(obj);
        const quad = meshes(d.root)[0];
        assert.equal(quad.name, 'Quad');
        assert.equal((quad.material as MeshStandardMaterial).name, 'Red');
        assert.equal(describeStats(modelStats(d.root, true)), '1 mesh · 6 vertices · 2 triangles · 1 material');

        // Import puts several into one model
        mergeModel(b, a);
        assert.equal(b.root.children.length, 2);
        assert.equal(a.root.children.length, 0);
        assert.deepEqual(b.clips.map((x) => x.name), ['Bob', 'Bob']); // both files have it
        lib.dispose();
    },

    async 'modeler: a Unity prefab opens as Unity has it, with its material; a model file at its Unity scale'() {
        const lib = new ModelLibrary();
        const opened = await lib.readPackage({ name: 'PolygonTest.unitypackage', bytes: await unityPackageBytes() });
        assert.deepEqual(opened.contents.prefabs.map((a) => a.path), ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab']);

        const doc = await lib.openUnity(opened, { prefabs: ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab'] });
        assert.equal(doc.name, 'SM_Prop_Crate_01');
        assert.deepEqual(doc.notes, []);
        const [mesh] = meshes(doc.root);
        assert.ok(mesh, 'the prefab has its mesh');
        const mat = mesh.material as MeshStandardMaterial;
        assert.equal(mat.alphaTest, 0.4);
        assert.ok(mat.map !== null, 'with the material\'s texture');
        // a plain copy: none of the engine's components
        doc.root.traverse((o) => assert.deepEqual(o.userData, {}));
        assert.equal(lib.runtime.world.childrenOf().length, 0);
        assert.equal(doc.root.getObjectByName('Model'), undefined); // the engine's own group is folded away
        // the FBX vertex (1, 0, 0), as the engine places it (see the unity tests): (-0.02, 0, 0)
        doc.root.updateMatrixWorld(true);
        const pos = mesh.geometry.attributes.position;
        const placed = Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
        assert.ok(placed.some((v) => close(v.x, -0.02) && close(v.y, 0) && close(v.z, 0)), `vertices ${placed.map((v) => v.toArray().join(','))}`);

        // the model on its own: in centimetres in the file, so a hundredth
        const model = await lib.openUnity(opened, { models: ['Assets/PolygonTest/Models/SM_Prop_Crate_01.fbx'] });
        const fbxRoot = model.root.children[0];
        assert.ok(close(fbxRoot.scale.x, 0.01), `scale ${fbxRoot.scale.x}`);
        lib.dispose();
    },

    async 'modeler: OBJ export writes each mesh in its place, with its material in the .mtl, and reads back'() {
        const lib = new ModelLibrary();
        const [obj] = lib.addFiles([{ name: 'quad.obj', bytes: text(QUAD_OBJ) }, { name: 'quad.mtl', bytes: text(QUAD_MTL) }]);
        const doc = await lib.openFile(obj);
        doc.name = 'My Quad';
        meshes(doc.root)[0].position.set(0, 5, 0);
        const files = await exportObj(doc);
        assert.deepEqual(Object.keys(files).sort(), ['My Quad.mtl', 'My Quad.obj']);
        const out = String(files['My Quad.obj']);
        assert.ok(out.includes('mtllib My Quad.mtl') && out.includes('usemtl Red'), out);
        const mtl = String(files['My Quad.mtl']);
        assert.ok(mtl.includes('newmtl Red') && mtl.includes('Kd 1 0 0'), mtl);

        const back = new OBJLoader().parse(out);
        const [quad] = meshes(back);
        assert.equal(quad.name, 'Quad');
        assert.equal(quad.geometry.attributes.position.count, 6);
        const box = new Box3().setFromObject(back);
        assert.ok(close(box.min.y, 5) && close(box.max.y, 6) && close(box.max.x, 1), `bounds ${box.min.toArray()} ${box.max.toArray()}`);
        assert.ok(quad.geometry.attributes.uv !== undefined, 'with its UVs');
        lib.dispose();
    },

    async 'modeler: STL export is in millimetres and Z-up by default; a height scales it; one file per mesh'() {
        const lib = new ModelLibrary();
        const [obj] = lib.addFiles([{ name: 'quad.obj', bytes: text(QUAD_OBJ) }]);
        const doc = await lib.openFile(obj);
        const read = (bytes: string | Uint8Array) => {
            const b = typeof bytes === 'string' ? text(bytes) : bytes;
            const g = new STLLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
            g.computeBoundingBox();
            return g;
        };

        const files = exportStl(doc);
        assert.deepEqual(Object.keys(files), ['quad.stl']);
        assert.ok(files['quad.stl'] instanceof Uint8Array, 'binary by default');
        const g = read(files['quad.stl']);
        assert.equal(g.attributes.position.count, 6);
        // the quad stands 1 m tall in +Y: 1000 mm in +Z
        const box = g.boundingBox!;
        assert.ok(close(box.max.z, 1000, 1e-3) && close(box.min.z, 0, 1e-3) && close(box.max.y - box.min.y, 0, 1e-3), `bounds ${box.min.toArray()} ${box.max.toArray()}`);

        const ascii = exportStl(doc, { binary: false, up: 'y', height: 50 });
        assert.ok(typeof ascii['quad.stl'] === 'string' && ascii['quad.stl'].startsWith('solid'), 'ASCII');
        const h = read(ascii['quad.stl']).boundingBox!;
        assert.ok(close(h.max.y, 50, 1e-3) && close(h.max.x, 50, 1e-3), `bounds ${h.max.toArray()}`);

        const twice = doc.root.children[0].clone();
        twice.name = 'Copy';
        doc.root.add(twice);
        assert.deepEqual(Object.keys(exportStl(doc, { perMesh: true })).sort(), ['quad_Copy.stl', 'quad_Quad.stl']);
        // only what's selected
        assert.equal(read(exportStl(doc, { objects: [twice] })['quad.stl']).attributes.position.count, 6);
        lib.dispose();
    },

    async 'asset library: a package is kept with its prefabs and models; files with their models; duplicates are found by contents and by name'() {
        let clock = 1000;
        const lib = new ModelerAssetLibrary(memoryLibraryStore(), () => clock++);
        const reader = new ModelLibrary();
        const bytes = await unityPackageBytes();
        const file = { name: 'PolygonTest.unitypackage', bytes };
        const opened = await reader.readPackage(file);
        const pkg = await lib.addPackage(file, opened.contents);
        assert.matchObject(pkg, { name: 'PolygonTest', kind: 'package', files: ['PolygonTest.unitypackage'], size: bytes.length });
        const prefab = lib.assets.get().find((a) => a.kind === 'prefab')!;
        assert.matchObject(prefab, { importId: pkg.id, name: 'SM_Prop_Crate_01', format: 'prefab', path: 'Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab' });
        assert.ok(lib.assets.get().some((a) => a.kind === 'model' && a.format === 'fbx'), 'and its model file');
        // its bytes come back as they went in
        const [back] = await lib.filesOf(pkg.id);
        assert.ok(back.name === file.name && back.bytes.length === bytes.length && back.bytes.every((b, i) => b === bytes[i]), 'the package, kept whole');
        // the same contents, under any name; another of the same name
        assert.matchObject(lib.findDuplicate('Other name', pkg.hash), { kind: 'same' });
        assert.matchObject(lib.findDuplicate('polygontest', 'another hash'), { kind: 'name' });
        assert.equal(lib.findDuplicate('New', 'another hash'), null);
        assert.equal(lib.freeName('PolygonTest'), 'PolygonTest (2)');

        // files: a model and the texture it uses, one import; its model is the asset
        const glb = { name: 'Tri.glb', bytes: triangleGlb() };
        const png = { name: 'tex.png', bytes: new Uint8Array([137, 80, 78, 71]) };
        const files = await lib.addFiles([glb, png]);
        assert.matchObject(files, { name: 'Tri', kind: 'files', files: ['Tri.glb', 'tex.png'] });
        assert.deepEqual(lib.assets.get().filter((a) => a.importId === files.id).map((a) => [a.name, a.kind, a.format, a.path]), [['Tri', 'model', 'glb', 'Tri.glb']]);
        assert.equal(await ModelerAssetLibrary.filesHash([png, glb]), files.hash);
        assert.deepEqual(lib.imports.get().map((i) => i.name), ['Tri', 'PolygonTest']); // newest first

        // what's kept opens as it came
        const lib2 = new ModelLibrary();
        lib2.addFiles(await lib.filesOf(files.id), 'library/x');
        const doc = await lib2.openFile('library/x/Tri.glb');
        assert.ok(meshes(doc.root).length === 1, 'the model opens from the library');

        // removing an import takes its assets and files
        await lib.remove(pkg.id);
        assert.deepEqual(lib.imports.get().map((i) => i.name), ['Tri']);
        assert.ok(lib.assets.get().every((a) => a.importId === files.id), 'its assets went');
        assert.equal(await lib.store.file(pkg.id, file.name), undefined);
        reader.dispose();
        lib2.dispose();
    },

    'asset library: the plain-JS SHA-256 (for pages outside a secure context) gives the standard digests'() {
        const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
        assert.equal(hex(sha256Js(new Uint8Array())), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
        assert.equal(hex(sha256Js(new TextEncoder().encode('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
        assert.equal(hex(sha256Js(new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    },
    'asset library: the search: words, wildcards, -word, /regex/; a broken one says why'() {
        const m = (q: string, ...texts: string[]) => { const p = parseLibraryQuery(q); if (!('match' in p)) throw new Error(p.error); return p.match(texts); };
        assert.ok(m('', 'anything'), 'empty matches all');
        assert.ok(m('crate prop', 'SM_Prop_Crate_01'), 'words in any order, any case');
        assert.ok(!m('crate rock', 'SM_Prop_Crate_01'), 'every word');
        assert.ok(m('rock', 'Tree', 'Pack/Rocks/Tree.prefab'), 'any of its texts');
        assert.ok(m('sm_*_01', 'SM_Prop_Crate_01') && !m('sm_*_02', 'SM_Prop_Crate_01'), 'a wildcard matches the whole text');
        assert.ok(m('crate_0?', 'crate_01') && !m('crate_0?', 'crate_012'), '? is one character');
        assert.ok(!m('crate -lod', 'Crate_LOD1') && m('crate -lod', 'Crate'), '-word leaves out');
        assert.ok(m('/^sm_.*01$/', 'SM_Prop_Crate_01') && !m('/^SM/s', 'sm_x'), 'a regular expression, case-insensitive unless flags are given');
        const bad = parseLibraryQuery('/(/');
        assert.ok('error' in bad, 'a broken regular expression gives the reason');
    },

    async 'asset library: removing assets keeps their import; removing its last one removes the import'() {
        let clock = 1;
        const lib = new ModelerAssetLibrary(memoryLibraryStore(), () => clock++);
        const glb = triangleGlb();
        const a = await lib.addFiles([{ name: 'A.glb', bytes: glb }, { name: 'B.glb', bytes: glb }]);
        const [first, second] = lib.assets.get();
        assert.deepEqual(await lib.removeAssets([first.id]), []);
        assert.deepEqual(lib.assets.get().map((x) => x.id), [second.id]);
        assert.equal(lib.imports.get().length, 1);
        assert.deepEqual(await lib.removeAssets([second.id]), [a.id]);
        assert.equal(lib.imports.get().length, 0);
        assert.equal(await lib.store.file(a.id, 'A.glb'), undefined);
    },
    'thumbnails: they look at the side the faces point to (closed models from the front); they wait for textures to arrive'() {
        const box = new Group();
        box.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
        assert.equal(facing(box), 1);
        const plane = new Group();
        plane.add(new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()));
        assert.equal(facing(plane), 1);
        plane.children[0].rotation.y = Math.PI; // turned to face -Z, as a mirrored Unity prefab's
        assert.equal(facing(plane), -1);
    },

    async 'thumbnails: a texture still loading is waited for, a while at most'() {
        const tex = new DataTexture(null as unknown as Uint8Array, 1, 1); // as a TGA's is, before it loads
        const root = new Group();
        root.add(new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ map: tex })));
        const t0 = Date.now();
        setTimeout(() => { tex.image = { data: new Uint8Array(4), width: 1, height: 1 }; tex.needsUpdate = true; }, 60);
        await texturesArrived(root, 2000);
        const waited = Date.now() - t0;
        assert.ok(waited >= 50 && waited < 1000, `waited until it arrived (${waited} ms)`);
        const never = new Group();
        never.add(new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ map: new DataTexture(null as unknown as Uint8Array, 1, 1) })));
        const t1 = Date.now();
        await texturesArrived(never, 100);
        assert.ok(Date.now() - t1 < 500, 'and gives up');
    },
};
