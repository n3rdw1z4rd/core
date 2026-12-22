// UVs for the modeler's edit mesh, in Node: seams kept through edits and the geometry, unwrapping
// (cut along seams, angles kept), the projections, and packing into the 0–1 square.
import { Matrix4 } from 'three';
import { assert, type TestSuite } from './assert';
import { buildPrimitive, cubeProject, EditMesh, markSeams, packIslands, projectFromView, seamsFromIslands, smartProject, unwrap, uvIslands } from '../modeler';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const all = (m: EditMesh) => { m.setMode('face'); m.selectAll(); return m; };

/** each triangle's UV area over its area, and whether any UV is outside the square */
function check(m: EditMesh) {
    const o = m.ensureUVs();
    const ratios: number[] = [];
    let outside = 0;
    for (let f = 0; f < m.faceCount; f++) {
        const loops = m.faceLoops[f];
        for (let t = 1; t + 1 < loops.length; t++) {
            const tri = [loops[0], loops[t], loops[t + 1]];
            const [a, b, c] = tri.map((l) => m.loopData[l]);
            const uv = ((b[o] - a[o]) * (c[o + 1] - a[o + 1]) - (c[o] - a[o]) * (b[o + 1] - a[o + 1])) / 2;
            const [p, q, r] = tri.map((l) => m.position(m.loopVert[l]));
            const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
            const area = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
            ratios.push(uv / area);
        }
        for (const l of loops) {
            const d = m.loopData[l];
            if (d[o] < -1e-9 || d[o] > 1 + 1e-9 || d[o + 1] < -1e-9 || d[o + 1] > 1 + 1e-9) outside++;
        }
    }
    return { min: Math.min(...ratios), max: Math.max(...ratios), outside };
}

/** a cube with seams: the top's and bottom's edges but the front ones, and three of the four upright edges (all but the front right) */
function seamedCube(): EditMesh {
    const cube = all(buildPrimitive('cube'));
    const at = (v: number) => cube.position(v).map(Math.round);
    for (let e = 0; e < cube.edgeCount; e++) {
        const [a, b] = cube.edgeVerts[e].map(at);
        const upright = a[1] !== b[1];
        if (upright ? !(a[0] === 1 && a[2] === 1) : !(a[2] === 1 && b[2] === 1)) cube.seams.add(e);
    }
    return cube;
}

export const modelerUVTests: TestSuite = {
    'uv: seams are kept through the geometry, a rebuild and a clone'() {
        const cube = seamedCube();
        assert.equal(cube.seams.size, 9);
        const pairs = (m: EditMesh) => [...m.seams].map((e) => m.edgeVerts[e].map((v) => m.position(v).join(',')).sort().join('|')).sort();
        const want = pairs(cube);
        const back = EditMesh.fromGeometry(cube.toGeometry());
        assert.deepEqual(pairs(back), want);
        assert.equal(back.userData.modelerSeams, undefined); // read, not left in the mesh's user data
        assert.deepEqual(pairs(cube.clone()), want);
        // deleting a face rebuilds the mesh: the seams on edges that are left stay
        cube.selectOnly([0]);
        cube.deleteSelected('face');
        assert.ok(cube.seams.size > 0 && pairs(cube).every((p) => want.includes(p)), 'the seams left are the same edges');
    },

    'uv: Mark seam and Clear seam on the selected edges; Seams from islands where islands meet'() {
        const cube = all(buildPrimitive('cube'));
        cube.setMode('edge');
        cube.selectOnly([0, 1]);
        assert.equal(markSeams(cube, true), 2);
        assert.equal(markSeams(cube, true), 0);
        assert.equal(markSeams(cube, false), 2);
        assert.equal(cube.seams.size, 0);
        all(cube);
        cubeProject(cube);
        // six islands, one per side: every edge is where two meet
        assert.equal(seamsFromIslands(cube), 12);
    },

    'uv: Unwrap a cube cut along seams: an island for each part the seams leave, none turned over, one scale everywhere, in the square'() {
        const cube = seamedCube();
        // the seams leave the front, top, bottom and right joined, and the left and back apart
        const r = unwrap(cube);
        assert.matchObject(r, { faces: 6, islands: 3, closed: 0 });
        const c = check(cube);
        assert.ok(c.min > 0 && c.max / c.min < 1.001, `no face turned over, all at one scale: ${c.min}…${c.max}`);
        assert.equal(c.outside, 0);
        assert.equal(uvIslands(cube, range(6)).length, 3);
        // one seam fewer joins the left to the front: the islands follow the seams
        const two = seamedCube();
        const upright = [...two.seams].find((e) => { const [a, b] = two.edgeVerts[e].map((v) => two.position(v).map(Math.round)); return a[1] !== b[1] && a[0] === -1 && a[2] === 1; })!;
        two.seams.delete(upright);
        assert.matchObject(unwrap(two), { islands: 2 });
    },

    'uv: Unwrap a hemisphere (open): one island, angles kept, nothing turned over; a closed sphere is projected instead, and said so'() {
        const h = buildPrimitive('uv-sphere');
        h.setMode('face');
        h.selectOnly(range(h.faceCount).filter((f) => h.faceCenter(f)[1] > 0));
        h.deleteSelected('face');
        all(h);
        assert.matchObject(unwrap(h), { islands: 1, closed: 0 });
        const c = check(h);
        assert.ok(c.min > 0 && c.outside === 0, `nothing turned over or outside: ${JSON.stringify(c)}`);
        // conformal: each quad stays nearly square (its sides' lengths in UV, over their lengths in 3D, about equal)
        const o = h.ensureUVs();
        let worst = 1;
        for (let f = 0; f < h.faceCount; f++) {
            const loops = h.faceLoops[f];
            if (loops.length !== 4) continue;
            const k = loops.map((l, i) => {
                const n = loops[(i + 1) % 4];
                const [a, b] = [h.loopData[l], h.loopData[n]];
                const [p, q] = [h.position(h.loopVert[l]), h.position(h.loopVert[n])];
                return Math.hypot(a[o] - b[o], a[o + 1] - b[o + 1]) / Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            });
            worst = Math.max(worst, Math.max(...k) / Math.min(...k));
        }
        assert.ok(worst < 1.25, `angles kept: the worst quad's sides differ ${worst.toFixed(3)}×`);

        const sphere = all(buildPrimitive('uv-sphere'));
        const r = unwrap(sphere);
        assert.ok(typeof r !== 'string' && r.closed === 1 && r.islands > 1, JSON.stringify(r));
        assert.ok(check(sphere).min > 0, 'projected: nothing turned over');
    },

    'uv: Smart UV project and cube projection: islands by the way faces face, packed without overlapping'() {
        for (const [name, m, fn] of [
            ['torus', all(buildPrimitive('torus')), smartProject],
            ['cylinder', all(buildPrimitive('cylinder')), cubeProject],
        ] as const) {
            const r = fn(m);
            assert.ok(typeof r !== 'string' && r.islands > 1, `${name}: ${JSON.stringify(r)}`);
            const c = check(m);
            assert.ok(c.min > 0 && c.outside === 0, `${name}: ${JSON.stringify(c)}`);
            // no two islands' boxes overlap
            const o = m.ensureUVs();
            const boxes = uvIslands(m, range(m.faceCount)).map((faces) => {
                const pts = faces.flatMap((f) => m.faceLoops[f].map((l) => m.loopData[l]));
                return [Math.min(...pts.map((d) => d[o])), Math.min(...pts.map((d) => d[o + 1])), Math.max(...pts.map((d) => d[o])), Math.max(...pts.map((d) => d[o + 1]))];
            });
            for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
                const [a, b] = [boxes[i], boxes[j]];
                assert.ok(a[2] <= b[0] + 1e-9 || b[2] <= a[0] + 1e-9 || a[3] <= b[1] + 1e-9 || b[3] <= a[1] + 1e-9, `${name}: islands ${i} and ${j} overlap`);
            }
        }
    },

    'uv: Project from view fits the faces as seen; Pack islands keeps each island\'s shape; nothing selected says so'() {
        const plane = all(buildPrimitive('plane'));
        // looking down: x across, −z up the view (the plane lies in x, z)
        const top = new Matrix4().makeRotationX(Math.PI / 2);
        assert.matchObject(projectFromView(plane, top, 1), { faces: 1, islands: 1 });
        const o = plane.ensureUVs();
        const uvs = plane.faceLoops[0].map((l) => plane.loopData[l].slice(o, o + 2).map((x) => +x.toFixed(6)));
        assert.deepEqual(uvs.map((u) => u.join(',')).sort(), ['0,0', '0,1', '1,0', '1,1']);
        // pack: two copies of one island, side by side and the same size
        const cube = all(buildPrimitive('cube'));
        cubeProject(cube);
        const r = packIslands(cube);
        assert.matchObject(r, { islands: 6 });
        const sizes = uvIslands(cube, range(6)).map((faces) => {
            const pts = faces.flatMap((f) => cube.faceLoops[f].map((l) => cube.loopData[l]));
            const o2 = cube.ensureUVs();
            return +(Math.max(...pts.map((d) => d[o2])) - Math.min(...pts.map((d) => d[o2]))).toFixed(6);
        });
        assert.equal(new Set(sizes).size, 1);
        cube.clearSelection();
        assert.equal(unwrap(cube), 'Select faces to unwrap');
        assert.equal(packIslands(cube), 'Select faces to pack');
    },

    'uv: a mesh with no UVs gets them (degenerate triangles too); the geometry has a uv attribute'() {
        const m = new EditMesh();
        for (const p of [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]) m.addVertex(p[0], p[1], p[2]);
        m.addFace([0, 1, 2, 3]);
        m.degenerate.push({ verts: [0, 0, 1], data: [[], [], []], material: 0 });
        all(m);
        smartProject(m);
        const g = m.toGeometry();
        const uv = g.getAttribute('uv');
        assert.ok(uv && uv.itemSize === 2, 'a uv attribute');
        for (let i = 0; i < uv.count; i++) assert.ok(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i)), `uv ${i} is a number`);
    },

    'uv: pinned corners stay where they are when unwrapping (two or more: fitted to them; one: the island moved to it), and aren\'t packed'() {
        const plane = all(buildPrimitive('plane'));
        const o = plane.ensureUVs();
        const [a, b, c, d] = plane.faceLoops[0];
        // pin two opposite corners far apart: the square comes out fitted between them
        plane.loopData[a][o] = 2; plane.loopData[a][o + 1] = 2;
        plane.loopData[c][o] = 4; plane.loopData[c][o + 1] = 4;
        plane.uvPinned.add(a).add(c);
        const r = unwrap(plane);
        assert.ok(typeof r !== 'string' && r.pinned === 1, JSON.stringify(r));
        assert.deepEqual([plane.loopData[a][o], plane.loopData[a][o + 1], plane.loopData[c][o], plane.loopData[c][o + 1]], [2, 2, 4, 4]);
        // the other two corners make the square (a conformal map between the pins)
        const [p, q] = [b, d].map((l) => [plane.loopData[l][o], plane.loopData[l][o + 1]].map((x) => +x.toFixed(4)));
        assert.deepEqual([p, q].map((x) => x.join(',')).sort(), ['2,4', '4,2']);
        // one pin: the island is unwrapped as usual, then moved so the pin stays
        plane.uvPinned.clear();
        plane.uvPinned.add(b);
        const before = [plane.loopData[b][o], plane.loopData[b][o + 1]];
        unwrap(plane);
        assert.deepEqual([plane.loopData[b][o], plane.loopData[b][o + 1]].map((x) => +x.toFixed(9)), before.map((x) => +x.toFixed(9)));
    },

    'uv: the UV selection and pins go with clones and undo snapshots, and through a rebuild by their vertex and UV'() {
        const cube = all(buildPrimitive('cube'));
        cubeProject(cube);
        const top = range(6).find((f) => cube.faceCenter(f)[1] > 0.9)!;
        const loops = cube.faceLoops[top];
        for (const l of loops) cube.uvSelected.add(l);
        cube.uvPinned.add(loops[0]);
        const s = cube.selection();
        assert.deepEqual(s.uv, loops);
        const copy = cube.clone();
        assert.equal(copy.uvPinned.size, 1);
        copy.uvSelected.clear();
        copy.setSelection(s);
        assert.equal(copy.uvSelected.size, 4);
        // deleting the bottom face rebuilds the mesh: the top's corners are found again
        const o = cube.ensureUVs();
        const uvOf = (m: typeof cube, set: Set<number>) => [...set].map((l) => `${m.position(m.loopVert[l]).join(',')}|${m.loopData[l][o]},${m.loopData[l][o + 1]}`).sort();
        const [want, pinned] = [uvOf(cube, cube.uvSelected), uvOf(cube, cube.uvPinned)];
        cube.selectOnly([range(6).find((f) => cube.faceCenter(f)[1] < -0.9)!]);
        cube.deleteSelected('face');
        assert.deepEqual(uvOf(cube, cube.uvSelected), want);
        assert.deepEqual(uvOf(cube, cube.uvPinned), pinned);
    },
};
