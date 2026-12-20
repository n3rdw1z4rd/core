// The modeler's editable mesh, in Node: reading geometry into it (welded), writing it back
// (split again) without losing anything, its topology, and selecting by vertex, edge and face.
import { BoxGeometry, BufferAttribute, BufferGeometry, Mesh, PlaneGeometry, type Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assert, type TestSuite } from './assert';
import { EditMesh, ModelLibrary } from '../modeler';
import { triangleFbx, triangleGlb, triangleGltf } from './gltf-fixture';
import { unityPackageBytes } from './unity-fixture';

const text = (s: string) => new TextEncoder().encode(s);

/** each triangle as drawn: its material, then each corner's every attribute value */
function triangles(g: BufferGeometry): string[] {
    const names = Object.keys(g.attributes).sort();
    const morphs = Object.keys(g.morphAttributes).sort();
    const corner = (i: number) => [
        ...names.map((n) => { const a = g.getAttribute(n); return `${n}=${Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)).join(',')}`; }),
        ...morphs.flatMap((n) => (g.morphAttributes as Record<string, BufferAttribute[]>)[n].map((a, t) => `${n}${t}=${Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)).join(',')}`)),
    ].join(' ');
    const count = g.index ? g.index.count : g.getAttribute('position').count;
    const at = (k: number) => (g.index ? g.index.getX(k) : k);
    const groups = g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }];
    const out: string[] = [];
    for (const grp of groups) for (let k = grp.start; k + 2 < grp.start + grp.count; k += 3) out.push(`m${grp.materialIndex} | ${corner(at(k))} | ${corner(at(k + 1))} | ${corner(at(k + 2))}`);
    return out;
}

/** writes `g` through an edit mesh and checks every triangle comes back the same */
function roundTrip(g: BufferGeometry, label: string): EditMesh {
    const m = EditMesh.fromGeometry(g);
    const back = m.toGeometry();
    const a = triangles(g);
    const b = triangles(back);
    assert.equal(b.length, a.length);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) assert.ok(false, `${label}: triangle ${i} differs\n  was ${a[i]}\n  now ${b[i]}`);
    assert.deepEqual(Object.keys(back.attributes).sort(), Object.keys(g.attributes).sort());
    for (const [name, attr] of Object.entries(g.attributes)) {
        const out = back.getAttribute(name);
        assert.ok(out.array.constructor === attr.array.constructor, `${label}: ${name} stays a ${attr.array.constructor.name}`);
        assert.ok(out.normalized === attr.normalized, `${label}: ${name} normalized stays ${attr.normalized}`);
    }
    return m;
}

const meshesOf = (o: Object3D) => { const out: Mesh[] = []; o.traverse((x) => { if ((x as Mesh).isMesh) out.push(x as Mesh); }); return out; };

export const modelerMeshTests: TestSuite = {
    'edit mesh: a cube with UV seams and hard edges welds to 8 vertices, and writes back the same'() {
        const box = new BoxGeometry(1, 1, 1);
        assert.equal(box.getAttribute('position').count, 24);
        const m = roundTrip(box, 'box');
        assert.deepEqual(m.counts(), { vertices: 8, edges: 18, faces: 12, loops: 36, boundaryEdges: 0, nonManifoldEdges: 0, degenerate: 0 });
        // normals and UVs are on the loops; each corner of the cube has 3 sides' worth
        assert.deepEqual(m.loopLayout.map((l) => l.name), ['normal', 'uv']);
        assert.equal(m.vertexLayout.length, 0);
        const back = m.toGeometry();
        assert.ok(back.getAttribute('position').count === 24, 'split again where the loops differ');
        assert.ok(back.groups.length === 6, 'each side in its group');
        // every edge of a closed cube borders two faces; every vertex has its edges
        for (let e = 0; e < m.edgeCount; e++) assert.equal(m.edgeFaces(e).length, 2);
        for (let v = 0; v < m.vertexCount; v++) assert.ok(m.vertEdges[v].length >= 3);
    },

    'edit mesh: non-indexed geometry, quantized and normalized attributes, morph targets and skins come back exactly'() {
        // a plane, not indexed, with byte colours, short UVs and a morph target
        const plane = new PlaneGeometry(2, 2, 2, 1).toNonIndexed();
        const n = plane.getAttribute('position').count;
        const colors = new Uint8Array(n * 4).map((_, i) => (i * 37) % 256);
        plane.setAttribute('color', new BufferAttribute(colors, 4, true));
        const uv = plane.getAttribute('uv');
        const uvs = new Int16Array(n * 2).map((_, i) => Math.round((uv.array[i] as number) * 32767));
        plane.setAttribute('uv', new BufferAttribute(uvs, 2, true));
        const morph = new Float32Array(n * 3).map((_, i) => (i % 3 === 2 ? 0.5 : 0));
        plane.morphAttributes.position = [new BufferAttribute(morph, 3)];
        plane.morphTargetsRelative = true;
        const skinIndex = new Uint16Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0));
        const skinWeight = new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0));
        plane.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
        plane.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
        const m = roundTrip(plane, 'plane');
        assert.ok(m.vertexCount === 6, 'the 12 corners of 4 triangles are 6 points');
        assert.deepEqual(m.vertexLayout.map((l) => l.name), ['skinIndex', 'skinWeight', 'morph:position:0']);
        const back = m.toGeometry();
        assert.ok(back.morphTargetsRelative);
        assert.equal(back.morphAttributes.position?.length, 1);
    },

    'edit mesh: an edge on three faces is non-manifold; a triangle with two corners on one point is kept as it was'() {
        // three triangles sharing the edge (0,0,0)-(1,0,0), and one degenerate triangle
        const p = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 2, 0, 0, 2, 0, 0, 3, 1, 0];
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
        const m = roundTrip(g, 'fan');
        const c = m.counts();
        assert.equal(c.faces, 3);
        assert.equal(c.nonManifoldEdges, 1);
        assert.equal(c.boundaryEdges, 6);
        assert.equal(c.degenerate, 1);
        assert.equal(m.edgeFaces(m.findEdge(0, 1)!).length, 3);
    },

    async 'edit mesh: every mesh of the import fixtures (glb, gltf, fbx, obj, a Unity prefab) comes back the same'() {
        const lib = new ModelLibrary();
        const { gltf, bin } = triangleGltf('tri.bin');
        const paths = lib.addFiles([
            { name: 'tri.glb', bytes: triangleGlb() },
            { name: 'tri.gltf', bytes: text(gltf) },
            { name: 'tri.bin', bytes: bin },
            { name: 'Tri.fbx', bytes: text(triangleFbx()) },
            { name: 'quad.obj', bytes: text('o Quad\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3\nf 1/1 3/3 4/4\n') },
        ]);
        const docs = [];
        for (const path of lib.models(paths)) docs.push(await lib.openFile(path));
        const opened = await lib.readPackage({ name: 'PolygonTest.unitypackage', bytes: await unityPackageBytes() });
        docs.push(await lib.openUnity(opened, { prefabs: ['Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab'] }));
        let count = 0;
        for (const doc of docs) for (const mesh of meshesOf(doc.root)) { roundTrip(mesh.geometry, `${doc.name}/${mesh.name}`); count++; }
        assert.ok(count >= 5, `${count} meshes`);
        // the OBJ quad's two triangles share an edge, welded
        const quad = meshesOf(docs.find((d) => d.name === 'quad')!.root)[0];
        assert.matchObject(EditMesh.fromGeometry(quad.geometry).counts(), { vertices: 4, edges: 5, faces: 2, boundaryEdges: 4 });
        lib.dispose();
    },

    'edit mesh: selecting by vertex closes edges and faces; switching mode keeps what it can'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(1, 1, 1));
        // the 4 corners of the +x side
        const side = [...Array(m.vertexCount).keys()].filter((v) => m.position(v)[0] > 0);
        assert.equal(side.length, 4);
        m.select(side);
        assert.equal(m.selectedVerts.size, 4);
        assert.ok(m.selectedEdges.size === 5, 'the side\'s 4 edges and its diagonal');
        assert.ok(m.selectedFaces.size === 2, 'its two triangles');
        m.setMode('face');
        assert.equal(m.selectedFaces.size, 2);
        // a corner on the side's diagonal less: neither triangle is whole, so in face mode nothing is left
        m.setMode('vertex');
        const [f0, f1] = [...m.selectedFaces];
        m.select([m.faceVerts(f0).find((v) => m.faceVerts(f1).includes(v))!], false);
        assert.equal(m.selectedFaces.size, 0);
        m.setMode('face');
        assert.equal(m.selectedVerts.size, 0);

        // a face selects its corners and edges, not its neighbours
        m.selectOnly([0]);
        assert.deepEqual([...m.selectedVerts].sort(), m.faceVerts(0).sort());
        assert.equal(m.selectedEdges.size, 3);
        m.invertSelection();
        assert.equal(m.selectedFaces.size, 11);
        assert.ok(!m.isSelected(0));

        // edge mode: an edge, and the faces whose edges are all selected
        m.clearSelection();
        m.setMode('edge');
        m.select([m.findEdge(m.faceVerts(0)[0], m.faceVerts(0)[1])!]);
        assert.equal(m.selectedVerts.size, 2);
        assert.equal(m.selectedFaces.size, 0);
        m.select(m.faceEdges(0));
        assert.deepEqual([...m.selectedFaces], [0]);
        m.selectAll();
        assert.equal(m.selectedFaces.size, 12);

        // the selection is kept and put back, for undo
        const saved = m.selection();
        m.clearSelection();
        m.setMode('vertex');
        m.setSelection(saved);
        assert.equal(m.mode, 'edge');
        assert.equal(m.selectedEdges.size, 18);
    },

    'edit mesh: select linked takes the whole part joined by edges, not another part'() {
        const a = new BoxGeometry(1, 1, 1);
        const b = new BoxGeometry(1, 1, 1).translate(3, 0, 0);
        const m = EditMesh.fromGeometry(mergeGeometries([a, b])!);
        assert.equal(m.vertexCount, 16);
        m.select([0]);
        m.selectLinked();
        assert.equal(m.selectedVerts.size, 8);
        assert.ok([...m.selectedVerts].every((v) => m.position(v)[0] < 1), 'only the first box');
        assert.equal(m.selectedFaces.size, 12);
    },
};
