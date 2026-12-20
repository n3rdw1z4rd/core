import { Euler, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { assert, type TestSuite } from './assert';
import {
    colliderFrame, colliderSize, defineBuiltins, fbxUnitScale, importUnity, materialAsset, modelError, modelOf, parseUnityYaml, readUnityPackage, Runtime,
    unityContents, unityMaterial, unityModelNames, unityModelScale, type ColliderComponent, type MaterialDoc,
} from '../engine';
import { GUIDS, MATERIAL, PREFAB, fbxInCm, unityPackageBytes } from './unity-fixture';
import { triangleFbx } from './gltf-fixture';

const wait = async (until: () => boolean, ms = 2000) => {
    const end = Date.now() + ms;
    while (!until()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((r) => setTimeout(r, 10));
    }
};
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

export const unityTests: TestSuite = {
    'unity yaml: objects, nested maps, lists at the key\'s indent, flow maps, wrapped scalars'() {
        const objs = parseUnityYaml(PREFAB);
        assert.deepEqual(objs.map((o) => o.type), ['Prefab', 'GameObject', 'GameObject', 'Transform', 'Transform', 'MeshRenderer', 'MeshFilter', 'BoxCollider']);
        const go = objs[1];
        assert.equal(go.classId, 1);
        assert.equal(go.fileId, '1000010000000001');
        assert.equal(go.data.m_Name, 'SM_Prop_Crate_01');
        assert.deepEqual(go.data.m_Component, [
            // (long ids that fit in a number are numbers; the import compares them as text)
            { component: { fileID: 4000010000000001 } },
            { component: { fileID: 3300010000000001 } },
            { component: { fileID: 2300010000000001 } },
        ]);
        const t = objs[3].data;
        assert.deepEqual(t.m_LocalRotation, { x: -0.7071068, y: 0, z: 0, w: 0.7071068 });
        assert.deepEqual(t.m_Children, [{ fileID: 4000010000000002 }]);
        assert.deepEqual(objs[4].data.m_Children, []);
        assert.deepEqual((objs[5].data.m_StaticBatchInfo as any), { firstSubMesh: 0, subMeshCount: 0 });

        const mat = parseUnityYaml(MATERIAL)[0].data as any;
        assert.equal(mat.m_ShaderKeywords, '_ALPHATEST_ON _EMISSION');
        assert.equal(mat.m_SavedProperties.m_TexEnvs[2]._MainTex.m_Texture.guid, GUIDS.texture);
        assert.deepEqual(mat.m_SavedProperties.m_Floats[0], { _Cutoff: 0.4 });
        assert.deepEqual(mat.stringTagMap, { RenderType: 'TransparentCutout' });

        // a long value Unity wrapped onto the next line, quoted text, and a .meta (no --- objects)
        const meta = parseUnityYaml(`fileFormatVersion: 2\nguid: abc\nTextureImporter:\n  spriteTag: 'it''s'\n  userData: a long\n    wrapped value\n  list:\n  - 1\n  - 2\n`);
        assert.equal(meta.length, 1);
        assert.equal(meta[0].classId, 0);
        assert.deepEqual(meta[0].data.TextureImporter, { spriteTag: "it's", userData: 'a long wrapped value', list: [1, 2] });
    },

    'unity yaml: the older material layout (first/second), and newer meta name tables'() {
        const old = `--- !u!21 &2100000
Material:
  m_Name: Old
  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}
  m_SavedProperties:
    serializedVersion: 2
    m_TexEnvs:
    - first:
        name: _MainTex
      second:
        m_Texture: {fileID: 2800000, guid: aaaa, type: 3}
    m_Floats:
    - first:
        name: _Glossiness
      second: 0.5
    m_Colors:
    - first:
        name: _Color
      second: {r: 0, g: 1, b: 0, a: 1}
`;
        const { doc, custom } = unityMaterial(old, (g) => (g === 'aaaa' ? 'assets/old.png' : null));
        assert.equal(custom, false);
        assert.equal(doc.map, 'assets/old.png');
        assert.equal(doc.color, '#00ff00');
        assert.equal(doc.roughness, 0.5);

        const names = unityModelNames(`ModelImporter:\n  internalIDToNameTable:\n  - first:\n      43: -4268126434325484211\n    second: SM_Wall\n  - first:\n      1: 919132149155446097\n    second: SM_Wall\n`);
        assert.equal(names.get('-4268126434325484211'), 'SM_Wall');
    },

    'unity materials: Standard\'s texture, colour, cut-out, emission and smoothness'() {
        const { doc, custom } = unityMaterial(MATERIAL, (g) => (g === GUIDS.texture ? 'assets/T/Atlas_01.tga' : null));
        assert.equal(custom, false);
        const want: Partial<MaterialDoc> = { name: 'Atlas_Mat', color: '#ff8000', map: 'assets/T/Atlas_01.tga', alphaTest: 0.4, emissive: '#ffff00', emissiveIntensity: 2, emissiveMap: 'assets/T/Atlas_01.tga', metalness: 0, roughness: 0.75 };
        for (const [k, v] of Object.entries(want)) assert.deepEqual((doc as any)[k], v);
        assert.equal(doc.transparent, undefined);
        // a custom shader keeps the first texture it has
        const odd = MATERIAL.replace('guid: 0000000000000000f000000000000000', 'guid: 99999999999999999999999999999999').replace(/_MainTex/g, '_Whatever');
        const r = unityMaterial(odd, (g) => (g === GUIDS.texture ? 'assets/t.tga' : null));
        assert.equal(r.custom, true);
        assert.equal(r.doc.map, 'assets/t.tga');
    },

    'unity models: the import scale from the meta and the FBX\'s units'() {
        const t = (s: string) => new TextEncoder().encode(s);
        assert.equal(fbxUnitScale(t(fbxInCm())), 1);
        assert.equal(fbxUnitScale(t(triangleFbx())), 1);
        assert.equal(fbxUnitScale(t(fbxInCm().replace('"",1', '"",100'))), 100);
        // binary: the name, then strings ('S' + length) and a double ('D')
        const name = t('UnitScaleFactor');
        const bin = new Uint8Array(128);
        bin[0] = 0x4b;
        bin.set(name, 10);
        let at = 10 + name.length;
        for (const s of ['double', 'Number', '', 'A+']) {
            bin[at] = 0x53;
            new DataView(bin.buffer).setUint32(at + 1, s.length, true);
            bin.set(t(s), at + 5);
            at += 5 + s.length;
        }
        bin[at] = 0x44;
        new DataView(bin.buffer).setFloat64(at + 1, 2.54, true);
        assert.equal(fbxUnitScale(bin), 2.54);

        const meta = (meshes: string) => `ModelImporter:\n  meshes:\n${meshes}`;
        assert.equal(unityModelScale(meta('    globalScale: 1\n    useFileScale: 1\n'), t(fbxInCm())), 0.01);
        assert.equal(unityModelScale(meta('    globalScale: 2\n    useFileScale: 0\n'), t(fbxInCm())), 2);
        assert.equal(unityModelScale(meta('    globalScale: 1\n    fileScale: 0.0254\n'), null), 0.0254);
    },

    async 'unity package: read, listed by kind, and a prefab imports with its model, material and texture'() {
        const pkg = await readUnityPackage(await unityPackageBytes());
        assert.equal(pkg.size, 5); // (the folder entry has no file)
        assert.equal(pkg.get(GUIDS.model)?.path, 'Assets/PolygonTest/Models/SM_Prop_Crate_01.fbx');
        const contents = unityContents(pkg);
        assert.deepEqual(contents.prefabs.map((a) => a.path), ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab']);
        assert.equal(contents.models.length, 1);
        assert.equal(contents.textures.length, 1);
        assert.equal(contents.materials.length, 1);
        assert.deepEqual(contents.other.map((a) => a.path), ['Assets/PolygonTest/Scenes/Demo.unity']);

        const result = importUnity(pkg, { prefabs: ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab'] });
        assert.deepEqual([...result.assets.keys()].sort(), [
            'assets/PolygonTest/Materials/Atlas_Mat.material.json',
            'assets/PolygonTest/Models/SM_Prop_Crate_01.fbx',
            'assets/PolygonTest/Textures/Atlas_01.tga',
        ]);
        assert.deepEqual(result.notes, []);
        const [prefab] = result.prefabs;
        assert.equal(prefab.name, 'SM_Prop_Crate_01');
        const [root, mesh, child] = prefab.entities;
        assert.equal(prefab.entities.length, 3);
        // the root sits at the origin; it has a child, so its mesh is an entity of its own
        assert.deepEqual(root.position, [0, 0, 0]);
        // Unity's -90° around X is +90° here (Z is mirrored)
        assert.ok(close(root.rotation[0], Math.PI / 2) && close(root.rotation[1], 0), `root rotation ${root.rotation}`);
        assert.deepEqual(root.scale, [2, 2, 2]);
        assert.deepEqual(root.components, {});
        // the child: Z mirrored, and hidden as in Unity
        assert.equal(child.name, 'Collider');
        assert.equal(child.parent, root.uuid);
        assert.deepEqual(child.position, [1, 2, -3]);
        assert.equal(child.visible, false);
        // its BoxCollider (it has no mesh, so in its own frame)
        assert.deepEqual(child.components.Collider, { shape: 'box', size: { x: 1, y: 1, z: 1 }, center: { x: 0, y: 0, z: -0 }, sensor: false });
        assert.equal(mesh.name, 'SM_Prop_Crate_01 (mesh)');
        assert.equal(mesh.parent, root.uuid);
        assert.ok(close(mesh.rotation[1], Math.PI));
        assert.deepEqual(mesh.scale, [0.01, 0.01, 0.01]);
        assert.deepEqual(mesh.components.Model, {
            model: 'assets/PolygonTest/Models/SM_Prop_Crate_01.fbx', part: 'Tri',
            material: 'assets/PolygonTest/Materials/Atlas_Mat.material.json', castShadow: true, receiveShadow: false,
        });
    },

    async 'unity package: a mesh with nothing under it is turned and scaled where it is, and shows in a runtime'() {
        const pkg = await readUnityPackage(await unityPackageBytes());
        // the same prefab without its child
        const prefab = pkg.get(GUIDS.prefab)!;
        prefab.bytes = new TextEncoder().encode(new TextDecoder().decode(prefab.bytes!).replace('  m_Children:\n  - {fileID: 4000010000000002}\n', '  m_Children: []\n'));
        const result = importUnity(pkg, { prefabs: [prefab.path] });
        const [root] = result.prefabs[0].entities;
        assert.equal(result.prefabs[0].entities.length, 1);
        assert.deepEqual(root.scale, [0.02, 0.02, 0.02]);
        // Unity's -90° around X, then half a turn around Y
        const q = new Quaternion().setFromEuler(new Euler(...root.rotation));
        const want = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI));
        assert.ok(Math.abs(q.dot(want)) > 1 - 1e-6, `rotation ${root.rotation}`);
        // a vertex (1, 0, 0) of the FBX: Unity mirrors X (-1, 0, 0), scales by 0.02 and turns it
        // -90° around X, which leaves it; then Z is mirrored here: (-0.02, 0, 0)
        const m = new Matrix4().compose(new Vector3(), q, new Vector3(...root.scale));
        const v = new Vector3(1, 0, 0).applyMatrix4(m);
        assert.ok(close(v.x, -0.02) && close(v.y, 0) && close(v.z, 0), `vertex ${v.toArray()}`);

        // in a runtime: the model shows its one mesh, with the material asset
        const rt = new Runtime();
        defineBuiltins(rt);
        for (const [path, bytes] of result.assets) rt.assets.set(path, bytes);
        const e = rt.world.create('crate');
        const model = rt.world.addComponent(e, 'Model', root.components.Model) as object;
        await wait(() => modelOf(model) !== null || modelError(model) !== null);
        assert.equal(modelError(model), null);
        const mesh = modelOf(model)!.children[0] as Mesh;
        const mat = mesh.material as MeshStandardMaterial;
        assert.equal(mat, materialAsset(rt, 'assets/PolygonTest/Materials/Atlas_Mat.material.json'));
        assert.equal(mat.alphaTest, 0.4);
        rt.dispose();
    },

    async 'unity package: colliders and a Rigidbody, where Unity has them, folded mesh or not'() {
        // the crate's root gets a Rigidbody, a box collider (off centre), a trigger sphere and a
        // convex mesh collider
        const physicsYaml = (text: string) => text
            .replace("  - component: {fileID: 2300010000000001}\n", "  - component: {fileID: 2300010000000001}\n  - component: {fileID: 5400010000000001}\n  - component: {fileID: 6500010000000001}\n  - component: {fileID: 13500010000000001}\n  - component: {fileID: 6400010000000001}\n")
            + `--- !u!54 &5400010000000001
Rigidbody:
  m_GameObject: {fileID: 1000010000000001}
  serializedVersion: 2
  m_Mass: 12
  m_Drag: 0.5
  m_AngularDrag: 0.1
  m_UseGravity: 1
  m_IsKinematic: 0
  m_Constraints: 80
  m_CollisionDetection: 1
--- !u!65 &6500010000000001
BoxCollider:
  m_GameObject: {fileID: 1000010000000001}
  m_IsTrigger: 0
  m_Enabled: 1
  serializedVersion: 2
  m_Size: {x: 2, y: 3, z: 4}
  m_Center: {x: 0.5, y: 1, z: 2}
--- !u!135 &13500010000000001
SphereCollider:
  m_GameObject: {fileID: 1000010000000001}
  m_IsTrigger: 1
  m_Enabled: 1
  m_Radius: 1.5
  m_Center: {x: 0, y: 0, z: 0}
--- !u!64 &6400010000000001
MeshCollider:
  m_GameObject: {fileID: 1000010000000001}
  m_IsTrigger: 0
  m_Enabled: 1
  m_Convex: 1
  m_Mesh: {fileID: 4300000, guid: ${GUIDS.model}, type: 3}
`;
        const load = async (leaf: boolean) => {
            const pkg = await readUnityPackage(await unityPackageBytes());
            const prefab = pkg.get(GUIDS.prefab)!;
            let text = physicsYaml(new TextDecoder().decode(prefab.bytes!));
            if (leaf) text = text.replace('  m_Children:\n  - {fileID: 4000010000000002}\n', '  m_Children: []\n');
            prefab.bytes = new TextEncoder().encode(text);
            return importUnity(pkg, { prefabs: [prefab.path] });
        };
        for (const leaf of [false, true]) {
            const result = await load(leaf);
            assert.deepEqual(result.notes, []);
            const entities = result.prefabs[0].entities;
            const root = entities[0];
            assert.deepEqual(root.components.RigidBody, {
                type: 'dynamic', mass: 12, linearDamping: 0.5, angularDamping: 0.1, gravityScale: 1,
                lockRotationX: true, lockRotationY: false, lockRotationZ: true, ccd: true,
            });
            assert.equal(entities.filter((e) => (e.components.Collider as any)?.shape === 'hull').length, 1);

            // in a runtime: the box's world centre and size are Unity's (Z mirrored). A prefab's root
            // comes in at the origin, turned -90° around X and scaled by 2, so Unity puts the centre
            // (0.5, 1, 2) at (1, 4, -2): (1, 4, 2) here
            const rt = new Runtime();
            defineBuiltins(rt);
            const made: any[] = [];
            for (const top of rt.world.instantiate(entities)) top.traverse((o) => o.userData.components && made.push(o));
            rt.world.root.updateMatrixWorld(true);
            const boxes = made.filter((e) => (e.userData.components.Collider as any)?.shape === 'box' && e.name !== 'Collider');
            assert.equal(boxes.length, 1);
            const c = boxes[0].userData.components.Collider as unknown as ColliderComponent;
            const frame = colliderFrame(boxes[0], c);
            const dims = colliderSize(c, frame.scale)!;
            assert.ok(frame.position.distanceTo(new Vector3(1, 4, 2)) < 1e-6, `${leaf ? 'folded' : 'unfolded'}: centre ${frame.position.toArray()}`);
            assert.ok(dims.size.distanceTo(new Vector3(4, 6, 8)) < 1e-6, `size ${dims.size.toArray()}`);
            const sphere = made.find((e) => (e.userData.components.Collider as any)?.shape === 'sphere')!;
            const sc = sphere.userData.components.Collider as unknown as ColliderComponent;
            assert.ok(sc.sensor, 'a trigger is a sensor');
            assert.ok(Math.abs(colliderSize(sc, colliderFrame(sphere, sc).scale)!.radius - 3) < 1e-6, 'radius 1.5, scaled by 2');
            // the extra colliders are children named after their GameObject
            assert.ok(made.some((e) => / \(collider \d\)$/.test(e.name)), made.map((e) => e.name).join());
            rt.dispose();
        }
    },

    async 'unity package: models on their own, and what can\'t be imported yet is noted'() {
        const pkg = await readUnityPackage(await unityPackageBytes());
        const models = importUnity(pkg, { models: ['Assets/PolygonTest/Models/SM_Prop_Crate_01.fbx'] });
        assert.deepEqual([...models.assets.keys()], ['assets/PolygonTest/Models/SM_Prop_Crate_01.fbx']);
        assert.equal(models.prefabs.length, 0);
        // a newer, nested prefab
        const prefab = pkg.get(GUIDS.prefab)!;
        prefab.bytes = new TextEncoder().encode('--- !u!1001 &1\nPrefabInstance:\n  m_SourcePrefab: {fileID: 100100000, guid: x, type: 3}\n');
        const nested = importUnity(pkg, { prefabs: [prefab.path] });
        assert.equal(nested.prefabs.length, 0);
        assert.ok(/nested prefab or variant/.test(nested.notes[0]), nested.notes.join('; '));
    },
};
