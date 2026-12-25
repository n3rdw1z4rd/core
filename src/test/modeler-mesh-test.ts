// The modeler's editable mesh, in Node: reading geometry into it (welded), writing it back
// (split again) without losing anything, its topology, and selecting by vertex, edge and face.
import { BoxGeometry, BufferAttribute, BufferGeometry, Matrix4, Mesh, PlaneGeometry, type Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assert, type TestSuite } from './assert';
import { buildPrimitive, EditMesh, ModelLibrary, type PrimitiveKind } from '../modeler';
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

    'edit mesh: tris to quads joins a box back into 6 quads, but not across a UV seam or between materials'() {
        // a box's sides: two triangles each, a seam and a hard edge between sides
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        m.setMode('face');
        m.selectAll();
        assert.equal(m.trisToQuads(), 6);
        assert.matchObject(m.counts(), { vertices: 8, faces: 6, edges: 12 });
        assert.ok(m.faceLoops.every((l) => l.length === 4), 'all quads');
        assert.equal(m.selectedFaces.size, 6);
        // written out, it's the same box: 12 triangles, each side flat and facing out
        const back = m.toGeometry();
        assert.equal(back.index!.count, 36);
        assert.equal(m.source.triangleFace.length, 12);
        // only the selected triangles join
        const n = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        n.setMode('face');
        n.select([0, 1]);
        assert.equal(n.trisToQuads(), 1);
        assert.equal(n.faceCount, 11);
    },

    'edit mesh: deleting vertices takes their faces; deleting faces leaves the rest, and loose vertices go'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        const on = range(m.faceCount).filter((f) => m.faceVerts(f).includes(0)).length;
        m.selectOnly([0]);
        assert.equal(m.deleteSelected(), on);
        assert.matchObject(m.counts(), { vertices: 7, faces: 12 - on });
        assert.equal(m.selectedVerts.size, 0);
        roundTrip(m.toGeometry(), 'after delete');
        // a plane of 2 × 1 quads: delete one quad's two triangles, the other quad's 4 vertices stay
        const p = EditMesh.fromGeometry(new PlaneGeometry(2, 1, 2, 1));
        assert.equal(p.vertexCount, 6);
        p.setMode('face');
        p.select([0, 1]);
        assert.equal(p.deleteSelected(), 2);
        assert.matchObject(p.counts(), { vertices: 4, faces: 2, boundaryEdges: 4 });
        // edges: an edge between two quads takes both
        const q = EditMesh.fromGeometry(new PlaneGeometry(2, 1, 2, 1));
        q.setMode('edge');
        const middle = q.edgeVerts.findIndex(([a, b]) => q.position(a)[0] === 0 && q.position(b)[0] === 0);
        q.select([middle]);
        assert.equal(q.deleteSelected(), 2);
        assert.equal(q.faceCount, 2);
    },

    'edit mesh: merging at the middle joins vertices and drops the faces it flattens; by distance joins close ones'() {
        const p = EditMesh.fromGeometry(new PlaneGeometry(2, 1, 2, 1));
        // the middle edge's two vertices into one: the two triangles on that edge go
        const mid = range(p.vertexCount).filter((v) => p.position(v)[0] === 0);
        p.selectOnly(mid);
        assert.equal(p.mergeAtCenter(), 1);
        assert.equal(p.vertexCount, 5);
        assert.equal(p.faceCount, 2);
        const merged = range(p.vertexCount).find((v) => p.position(v)[0] === 0)!;
        assert.deepEqual(p.position(merged).map((x) => +x.toFixed(6)), [0, 0, 0]);
        assert.ok(p.selectedVerts.has(merged), 'the merged vertex stays selected');
        // two boxes touching at x = 1: by distance joins the 4 touching corners
        const a = new BoxGeometry(2, 2, 2).toNonIndexed().translate(0, 0, 0);
        const b = new BoxGeometry(2, 2, 2).toNonIndexed().translate(2, 0, 0);
        a.deleteAttribute('uv'); a.deleteAttribute('normal'); b.deleteAttribute('uv'); b.deleteAttribute('normal');
        const two = EditMesh.fromGeometry(mergeGeometries([a, b]));
        assert.equal(two.vertexCount, 12); // already one where they touch: no data differs
        const c = new BoxGeometry(2, 2, 2).toNonIndexed().translate(2.00001, 0, 0);
        c.deleteAttribute('uv'); c.deleteAttribute('normal');
        const apart = EditMesh.fromGeometry(mergeGeometries([a, c]));
        assert.equal(apart.vertexCount, 16);
        apart.selectAll();
        assert.equal(apart.mergeByDistance(1e-3), 4);
        assert.equal(apart.vertexCount, 12);
        assert.equal(apart.faceCount, 24);
    },

    'edit mesh: moving a vertex works out its normals again, smooth where they were smooth, hard edges kept'() {
        // a box: hard edges at every corner, so each corner's three sides keep their own normal
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        const v = range(m.vertexCount).find((i) => m.position(i).every((x) => x === 1))!;
        m.positions[v * 3 + 1] += 1; // up: the top and two sides bend
        m.recomputeNormals([v]);
        const o = m.loopLayout.find((l) => l.name === 'normal')!.offset;
        const normals = new Set(m.vertLoops(v).map((l) => m.loopData[l].slice(o, o + 3).map((x) => x.toFixed(3)).join(',')));
        assert.equal(normals.size, 3);
        // the bottom (not touching it) keeps its normal straight down
        const bottom = range(m.loopCount).filter((l) => m.position(m.loopVert[l]).every((x, k) => k !== 1 || x === -1) && m.faceVerts(m.loopFace[l]).every((w) => m.position(w)[1] === -1));
        assert.ok(bottom.length === 6 && bottom.every((l) => m.loopData[l][o + 1] === -1), 'the bottom stays down');
        // a smooth sphere-like fan: one normal at the middle, still one after moving it
        const plane = new PlaneGeometry(2, 2, 2, 2);
        const n = EditMesh.fromGeometry(plane);
        const centre = range(n.vertexCount).find((i) => n.position(i)[0] === 0 && n.position(i)[1] === 0)!;
        n.positions[centre * 3 + 2] = 0.5;
        n.recomputeNormals([centre]);
        const at = new Set(n.vertLoops(centre).map((l) => n.loopData[l].slice(o, o + 3).map((x) => x.toFixed(4)).join(',')));
        assert.equal(at.size, 1);
        assert.deepEqual([...at][0].split(',').map(Number), [0, 0, 1]);
    },

    'edit mesh: clone and copyFrom keep everything, so undo can put it back'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        m.selectOnly([3]);
        const snap = m.clone();
        m.deleteSelected();
        assert.ok(m.vertexCount === 7, 'deleted');
        m.copyFrom(snap);
        assert.equal(m.vertexCount, 8);
        assert.deepEqual([...m.selectedVerts], [3]);
        assert.equal(m.findEdge(...m.edgeVerts[5]), 5);
        roundTrip(m.toGeometry(), 'after undo');
    },

    'edit mesh: extruding a face copies it off with a wall of 4 quads; the copy is selected, and closed'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        m.setMode('face');
        m.selectAll();
        m.trisToQuads();
        // the top
        const top = range(m.faceCount).find((f) => m.faceVerts(f).every((v) => m.position(v)[1] === 1))!;
        m.selectOnly([top]);
        const out = m.extrudeFaces()!;
        assert.equal(out.verts.length, 4);
        assert.deepEqual(out.normal.map((x) => +x.toFixed(6)), [0, 1, 0]);
        assert.matchObject(m.counts(), { vertices: 12, faces: 10, boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.equal(m.selectedFaces.size, 1);
        // moved up, worked out: the walls face out, flat
        for (const v of out.verts) m.positions[v * 3 + 1] += 1;
        m.recomputeNormals(out.verts);
        const o = m.loopLayout.find((l) => l.name === 'normal')!.offset;
        const walls = range(m.faceCount).filter((f) => m.faceVerts(f).some((v) => m.position(v)[1] === 2) && m.faceVerts(f).some((v) => m.position(v)[1] === 1));
        assert.equal(walls.length, 4);
        for (const f of walls) {
            const n = m.faceNormal(f);
            assert.ok(Math.abs(n[1]) < 1e-9, 'a wall is upright');
            assert.ok(m.faceLoops[f].every((l) => [0, 1, 2].every((k) => Math.abs(m.loopData[l][o + k] - n[k]) < 1e-6)), 'its corners have its normal');
            // facing out: away from the middle
            const c = m.faceCenter(f);
            assert.ok(n[0] * c[0] + n[2] * c[2] > 0, 'a wall faces out');
        }
        roundTrip(m.toGeometry(), 'after extrude');
    },

    'edit mesh: extruding an open edge makes a quad facing the same way; inset makes a rim, the region selected inside it'() {
        const p = EditMesh.fromGeometry(new PlaneGeometry(2, 2, 1, 1));
        p.setMode('edge');
        const right = p.edgeVerts.findIndex(([a, b]) => p.position(a)[0] === 1 && p.position(b)[0] === 1);
        p.select([right]);
        const out = p.extrudeEdges()!;
        assert.equal(out.verts.length, 2);
        assert.matchObject(p.counts(), { vertices: 6, faces: 3, nonManifoldEdges: 0 });
        for (const v of out.verts) p.positions[v * 3] += 1;
        const strip = range(p.faceCount).find((f) => p.faceVerts(f).some((v) => p.position(v)[0] === 2))!;
        assert.ok(p.faceNormal(strip)[2] > 0.99, 'facing +Z, as the plane');
        assert.equal(p.selectedEdges.size, 1);
        // inset the plane's quad by 0.25: an inner quad of 1.5, and 4 rim quads
        const q = EditMesh.fromGeometry(new PlaneGeometry(2, 2, 1, 1));
        q.setMode('face');
        q.selectAll();
        q.trisToQuads();
        const inset = q.insetFaces()!;
        assert.equal(inset.verts.length, 4);
        inset.verts.forEach((v, i) => { for (let k = 0; k < 3; k++) q.positions[v * 3 + k] = inset.from[i][k] + inset.dirs[i][k] * 0.25; });
        assert.deepEqual(inset.verts.map((v) => q.position(v).map((x) => +Math.abs(x).toFixed(6)).join()).sort(), ['0.75,0.75,0', '0.75,0.75,0', '0.75,0.75,0', '0.75,0.75,0']);
        assert.matchObject(q.counts(), { vertices: 8, faces: 5, boundaryEdges: 4 });
        assert.equal(q.selectedFaces.size, 1);
        assert.ok(q.faceVerts([...q.selectedFaces][0]).every((v) => inset.verts.includes(v)), 'the inner face is selected');
    },

    'edit mesh: loop cut goes round a box ring (1 or 2 cuts), and puts its points into a triangle where a ring ends'() {
        const box = () => { const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2)); m.setMode('face'); m.selectAll(); m.trisToQuads(); m.setMode('edge'); m.clearSelection(); return m; };
        const m = box();
        const upright = m.edgeVerts.findIndex(([a, b]) => m.position(a)[0] === m.position(b)[0] && m.position(a)[2] === m.position(b)[2]);
        const ring = m.edgeRing(upright);
        assert.equal(ring.closed, true);
        assert.equal(ring.edges.length, 4);
        const made = m.loopCut(upright, 1);
        assert.equal(made.length, 4);
        assert.matchObject(m.counts(), { vertices: 12, faces: 10, boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.ok(made.every((v) => Math.abs(m.position(v)[1]) < 1e-9), 'the cut is half way up');
        assert.equal(m.selectedEdges.size, 4);
        const two = box();
        two.loopCut(upright, 2);
        assert.matchObject(two.counts(), { vertices: 16, faces: 14, boundaryEdges: 0 });
        // a plane: a quad, then two triangles; a ring from the quad's left edge stops at the triangles
        const p = EditMesh.fromGeometry(new PlaneGeometry(2, 1, 2, 1));
        p.setMode('face');
        p.select([0, 1]);
        p.trisToQuads();
        const left = p.edgeVerts.findIndex(([a, b]) => p.position(a)[0] === -1 && p.position(b)[0] === -1);
        const cut = p.loopCut(left, 1);
        assert.equal(cut.length, 2);
        // the left edge is on the ring too: cut, so the outline has 7 edges now
        assert.matchObject(p.counts(), { vertices: 8, boundaryEdges: 7, nonManifoldEdges: 0 });
        roundTrip(p.toGeometry(), 'after loop cut');
    },

    'edit mesh: bevelling one, two or all the edges of a box keeps it closed, with every face facing out'() {
        const box = (segments = 1) => { const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2, segments, segments, segments)); m.setMode('face'); m.selectAll(); m.trisToQuads(); m.setMode('edge'); m.clearSelection(); return m; };
        const outward = (m: EditMesh) => range(m.faceCount).every((f) => { const n = m.faceNormal(f), c = m.faceCenter(f); return n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > 0; });
        const widen = (m: EditMesh, r: { verts: number[]; from: number[][]; dirs: number[][] }, w: number) =>
            r.verts.forEach((v, i) => { for (let k = 0; k < 3; k++) m.positions[v * 3 + k] = r.from[i][k] + r.dirs[i][k] * w; });
        const isTop = (m: EditMesh, e: number) => m.edgeVerts[e].every((v) => m.position(v)[1] === 1);
        // one edge: its strip, and the end faces become five-sided
        const one = box();
        const e = one.edgeVerts.findIndex(([a, b]) => one.position(a)[1] === 1 && one.position(b)[1] === 1 && one.position(a)[2] === 1 && one.position(b)[2] === 1);
        one.select([e]);
        const r1 = one.bevelEdges();
        assert.ok(typeof r1 !== 'string', String(r1));
        if (typeof r1 === 'string') return;
        assert.equal(r1.verts.length, 4);
        assert.ok(Math.abs(r1.max - 1) < 1e-9, 'up to half the next edges');
        widen(one, r1, 0.2);
        assert.matchObject(one.counts(), { vertices: 10, faces: 7, boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.equal(one.faceLoops.filter((l) => l.length === 5).length, 2);
        assert.ok(outward(one), 'facing out');
        assert.equal(one.selectedEdges.size, 4); // the strip's
        // two edges at a corner
        const two = box();
        two.select(range(two.edgeCount).filter((x) => isTop(two, x) && two.edgeVerts[x].some((v) => two.position(v).join() === '1,1,1')));
        const r2 = two.bevelEdges();
        if (typeof r2 === 'string') return assert.ok(false, r2);
        widen(two, r2, 0.2);
        assert.matchObject(two.counts(), { faces: 8, boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.ok(outward(two), 'facing out');
        // all twelve: a strip each, a triangle at each corner
        const all = box();
        all.selectAll();
        const r3 = all.bevelEdges();
        if (typeof r3 === 'string') return assert.ok(false, r3);
        widen(all, r3, 0.2);
        assert.matchObject(all.counts(), { vertices: 24, faces: 26, boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.equal(all.faceLoops.filter((l) => l.length === 3).length, 8);
        assert.ok(outward(all), 'facing out');
        roundTrip(all.toGeometry(), 'after bevel');
        // an edge ending where four faces meet (a box cut in two each way): a corner face fills the end
        const grid = box(2);
        const mid = grid.edgeVerts.findIndex(([a, b]) => [a, b].every((v) => grid.position(v)[1] === 1 && grid.position(v)[2] === 0) && [a, b].some((v) => grid.position(v)[0] === 0));
        grid.select([mid]);
        const r4 = grid.bevelEdges();
        if (typeof r4 === 'string') return assert.ok(false, r4);
        widen(grid, r4, 0.2);
        assert.matchObject(grid.counts(), { boundaryEdges: 0, nonManifoldEdges: 0 });
        assert.ok(outward(grid), 'facing out');
    },

    'edit mesh: fill closes a hole across its open edges, facing out; and makes a face through 3 vertices'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        m.setMode('face');
        m.selectAll();
        m.trisToQuads();
        const top = range(m.faceCount).find((f) => m.faceVerts(f).every((v) => m.position(v)[1] === 1))!;
        m.selectOnly([top]);
        m.deleteSelected();
        assert.equal(m.counts().boundaryEdges, 4);
        m.setMode('edge');
        m.selectOnly(range(m.edgeCount).filter((e) => m.edgeLoops[e].length === 1));
        const f = m.fill();
        assert.ok(typeof f === 'number', String(f));
        assert.matchObject(m.counts(), { faces: 6, boundaryEdges: 0 });
        assert.ok(m.faceNormal(f as number)[1] > 0.99, 'facing up, out of the box');
        assert.equal(m.fill(), 'There is a face there already');
        // three vertices: one triangle there, a vertex beside it
        const p = new EditMesh();
        for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) p.addVertex(x, y, 0);
        p.addFace([0, 1, 2]);
        p.selectOnly([0, 2, 3]);
        const t = p.fill();
        assert.ok(typeof t === 'number', String(t));
        assert.equal(p.faceCount, 2);
        assert.ok(p.faceNormal(t as number)[2] > 0.99, 'facing as the triangle beside it');
        assert.equal(p.fill(), 'There is a face there already');
    },

    'edit mesh: shade smooth gives each vertex one normal; auto smooth keeps sharp edges; flat gives each face its own'() {
        const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2));
        const o = m.loopLayout.find((l) => l.name === 'normal')!.offset;
        const at = (v: number) => new Set(m.vertLoops(v).map((l) => m.loopData[l].slice(o, o + 3).map((x) => x.toFixed(4)).join()));
        m.shadeSmooth(range(m.faceCount));
        const k = (1 / Math.sqrt(3)).toFixed(4);
        for (let v = 0; v < m.vertexCount; v++) {
            const normals = at(v);
            assert.equal(normals.size, 1);
            assert.ok([...normals][0].split(',').every((x) => x.replace('-', '') === k), 'a corner normal');
        }
        // a box's edges bend 90°: over 30°, they stay sharp
        m.shadeSmooth(range(m.faceCount), 30);
        for (let v = 0; v < m.vertexCount; v++) assert.equal(at(v).size, 3);
        // only the top's corners smooth; then flat again
        m.shadeSmooth(range(m.faceCount));
        m.shadeFlat(range(m.faceCount).filter((f) => m.faceVerts(f).every((v) => m.position(v)[1] === 1)));
        const top = range(m.vertexCount).find((v) => m.position(v).join() === '1,1,1')!;
        assert.equal(at(top).size, 2); // the top's own, and the sides' shared one
        roundTrip(m.toGeometry(), 'after shading');
        // a mesh with no normals gets them
        const g = new BoxGeometry(2, 2, 2);
        g.deleteAttribute('normal');
        const bare = EditMesh.fromGeometry(g);
        bare.shadeFlat(range(bare.faceCount));
        assert.ok(bare.toGeometry().getAttribute('normal') !== undefined, 'normals added');
    },

    'edit mesh: flip turns faces over; recalculate outside turns them back, on a closed box and an open one'() {
        const box = () => { const m = EditMesh.fromGeometry(new BoxGeometry(2, 2, 2)); m.setMode('face'); return m; };
        const outward = (m: EditMesh) => range(m.faceCount).every((f) => { const n = m.faceNormal(f), c = m.faceCenter(f); return n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > 0; });
        const m = box();
        const o = m.loopLayout.find((l) => l.name === 'normal')!.offset;
        assert.equal(m.flipFaces([0, 1, 5]), 3);
        assert.ok(!outward(m), 'some face in');
        assert.ok(m.faceNormal(0).every((x, k) => Math.abs(x - m.loopData[m.faceLoops[0][0]][o + k]) < 1e-6), 'the normals turned with the face');
        assert.equal(m.recalculateOutside(range(m.faceCount)), 3);
        assert.ok(outward(m), 'all out again');
        assert.equal(m.recalculateOutside(range(m.faceCount)), 0);
        // all of it turned in: it turns out again as one
        const inside = box();
        inside.flipFaces(range(inside.faceCount));
        assert.equal(inside.recalculateOutside(range(inside.faceCount)), 12);
        assert.ok(outward(inside), 'out');
        // an open box, all turned in
        const open = box();
        open.select(range(open.faceCount).filter((f) => open.faceVerts(f).every((v) => open.position(v)[1] === 1)));
        open.deleteSelected();
        open.flipFaces(range(open.faceCount));
        assert.equal(open.recalculateOutside(range(open.faceCount)), 10);
        assert.ok(outward(open), 'the open box faces out');
    },

    'edit mesh: primitives are closed (a plane and a circle face up), face outward, have UVs and normals, and quads where Blender has them'() {
        const expect: Record<PrimitiveKind, [number, number, boolean]> = {
            // vertices, faces, closed
            plane: [4, 1, false], cube: [8, 6, true], circle: [32, 1, false], 'uv-sphere': [482, 512, true],
            'ico-sphere': [42, 80, true], cylinder: [64, 34, true], cone: [33, 33, true], torus: [576, 576, true],
        };
        for (const [kind, [verts, faces, closed]] of Object.entries(expect) as [PrimitiveKind, [number, number, boolean]][]) {
            const m = buildPrimitive(kind);
            const c = m.counts();
            assert.ok(c.vertices === verts && c.faces === faces, `${kind}: ${c.vertices} vertices, ${c.faces} faces`);
            assert.ok((c.boundaryEdges === 0) === closed && c.nonManifoldEdges === 0, `${kind}: closed ${closed}`);
            const g = m.toGeometry();
            assert.ok(g.getAttribute('normal') && g.getAttribute('uv'), `${kind}: normals and UVs`);
            for (let f = 0; f < m.faceCount; f++) {
                const n = m.faceNormal(f);
                const p = m.faceCenter(f);
                // outward from the middle (a torus: from its tube's middle)
                const l = Math.hypot(p[0], p[2]) || 1;
                const from = kind === 'torus' ? [p[0] - p[0] / l, p[1], p[2] - p[2] / l] : closed ? p : [0, 1, 0];
                assert.ok(n[0] * from[0] + n[1] * from[1] + n[2] * from[2] > 0, `${kind}: face ${f} faces out`);
            }
        }
        assert.equal(buildPrimitive('cube').faceLoops.filter((l) => l.length === 4).length, 6);
        assert.equal(buildPrimitive('ico-sphere', { subdivisions: 1 }).faceCount, 20);
        assert.ok(buildPrimitive('cube', { size: 1 }).positions.every((x) => Math.abs(x) === 0.5), 'a 1 m cube');
    },

    'edit mesh: append adds another mesh where a matrix puts it, its corners matched by name, and selects it alone'() {
        const m = buildPrimitive('cube');
        m.selectAll();
        const plane = buildPrimitive('plane');
        const added = m.append(plane, new Matrix4().makeTranslation(0, 5, 0));
        assert.equal(added.length, 4);
        assert.equal(m.faceCount, 7);
        assert.ok(added.every((v) => m.position(v)[1] === 5), 'moved up');
        assert.deepEqual([...m.selectedVerts].sort((a, b) => a - b), [...added].sort((a, b) => a - b));
        // its normals turned with the matrix: upside down, the plane faces down
        const flipped = buildPrimitive('cube');
        flipped.append(plane, new Matrix4().makeRotationX(Math.PI));
        const o = flipped.loopLayout.find((l) => l.name === 'normal')!.offset;
        const l = flipped.faceLoops[6][0];
        assert.ok(flipped.loopData[l][o + 1] < -0.999, 'the normal points down');
        assert.ok(flipped.faceNormal(6)[1] < -0.999, 'and so does the face');
    },

    'edit mesh: mirror makes half a sphere whole (the seam joined, smooth across it), keeps faces outward, and doubles without merge'() {
        const s = buildPrimitive('uv-sphere');
        s.setMode('face');
        s.selectOnly(range(s.faceCount).filter((f) => s.faceCenter(f)[0] < 0));
        s.deleteSelected('face');
        s.mirror(0);
        assert.matchObject(s.counts(), { vertices: 482, faces: 512, boundaryEdges: 0, nonManifoldEdges: 0 });
        for (let f = 0; f < s.faceCount; f++) {
            const n = s.faceNormal(f);
            const c = s.faceCenter(f);
            assert.ok(n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > 0, `face ${f} faces out`);
        }
        // at the seam, each vertex's corners share one normal, along the plane
        const o = s.loopLayout.find((l) => l.name === 'normal')!.offset;
        for (let v = 0; v < s.vertexCount; v++) {
            if (s.position(v)[0] !== 0 || Math.abs(s.position(v)[1]) > 0.99) continue;
            const ns = new Set(s.vertLoops(v).map((l) => s.loopData[l].slice(o, o + 3).map((x) => x.toFixed(5)).join()));
            assert.ok(ns.size === 1, `vertex ${v}: one normal at the seam (${[...ns].join(' | ')})`);
            assert.ok(Math.abs(s.loopData[s.vertLoops(v)[0]][o]) < 1e-9, 'along the plane');
        }
        // without merging: two cubes, apart at the seam
        const c = buildPrimitive('cube');
        c.mirror(1, false);
        assert.matchObject(c.counts(), { vertices: 16, faces: 12, boundaryEdges: 0 });
        // a face in the plane isn't doubled
        const p = buildPrimitive('plane');
        p.mirror(1);
        assert.matchObject(p.counts(), { vertices: 4, faces: 1 });
    },
};

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
