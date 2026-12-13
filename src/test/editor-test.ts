import { BoxGeometry, Mesh, MeshBasicMaterial, Plane, Vector3 } from 'three';
import { assert, type TestSuite } from './assert';
import { AdaptiveGrid } from '../three/adaptive-grid';
import { EditorCamera } from '../three/editor-camera';
import { pickEntity } from '../three/picking';
import { ComponentRegistry } from '../three/schema';
import { World } from '../three/world';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `expected ${b}, got ${a}`);

function view(projection: 'orthographic' | 'perspective' = 'orthographic') {
    const v = new EditorCamera({ projection });
    v.resize(800, 600);
    v.zoom = 2;
    v.target.set(10, 20, 0);
    v.update();
    return v;
}

export const editorTests: TestSuite = {
    'EditorCamera: look turns the view around the eye, not the target'() {
        const v = view('perspective');
        v.pitch = 0.2;
        v.update();
        const eye = v.eye;
        const before = v.forward;
        v.look(100, 0);
        const e2 = v.eye;
        near(e2.x, eye.x, 1e-6); near(e2.y, eye.y, 1e-6); near(e2.z, eye.z, 1e-6);
        assert.ok(v.forward.x > before.x + 0.1, 'turned right');
        near(v.target.distanceTo(e2), v.distance, 1e-6);
        v.look(0, 100);
        assert.ok(v.forward.y < before.y - 0.1, 'looks further down');
        // pitch is still clamped
        v.look(0, 1e6);
        assert.ok(v.pitch <= v.maxPitch + 1e-9);
        // no orbit: no looking around
        const flat = view('perspective');
        flat.orbit = false;
        flat.update();
        flat.look(100, 100);
        near(flat.yaw, 0); near(flat.pitch, 0);
    },

    'EditorCamera: fly moves the eye and the target together, along the view'() {
        const v = view('perspective'); // yaw 0: looking along -Z
        const eye = v.eye;
        const target = v.target.clone();
        v.fly(5, 0);
        near(v.eye.z, eye.z - 5, 1e-6);
        near(v.target.z, target.z - 5, 1e-6);
        v.fly(0, 2, 3);
        near(v.eye.x, eye.x + 2, 1e-6);
        near(v.eye.y, eye.y + 3, 1e-6);
        near(v.target.distanceTo(v.eye), v.distance, 1e-6);
    },

    'EditorCamera: frameSphere fits the sphere in the part of the view not covered by UI'() {
        for (const p of ['orthographic', 'perspective'] as const) {
            const v = view(p);
            const center = new Vector3(3, 4, 5);
            v.frameSphere(center, 2, { l: 0, r: 400, t: 0, b: 0 }, 0); // the right half covered
            const s = v.worldToScreen(center);
            near(s.x, 200, 1e-3); near(s.y, 300, 1e-3); // the middle of the left half
            near(v.zoom, 400 / 4); // the 400 px wide half fits the 4-unit diameter
        }
    },

    'EditorCamera: screen center is the target; +y is up on screen'() {
        for (const p of ['orthographic', 'perspective'] as const) {
            const v = view(p);
            const c = v.screenToWorld(400, 300)!;
            near(c.x, 10); near(c.y, 20);
            const above = v.screenToWorld(400, 300 - 100)!; // 100 px up
            near(above.y, 20 + 50, 1e-3); // zoom 2: 50 units
        }
    },

    'EditorCamera: worldToScreen inverts screenToWorld'() {
        for (const p of ['orthographic', 'perspective'] as const) {
            const v = view(p);
            const w = v.screenToWorld(123, 456)!;
            const s = v.worldToScreen(w);
            near(s.x, 123, 1e-3); near(s.y, 456, 1e-3);
        }
    },

    'EditorCamera: pan makes the world follow the pointer'() {
        const v = view();
        const before = v.screenToWorld(200, 200)!;
        v.pan(30, -40);
        const after = v.screenToWorld(230, 160)!;
        near(after.x, before.x); near(after.y, before.y);
    },

    'EditorCamera: zoomAt keeps the point under the cursor'() {
        for (const p of ['orthographic', 'perspective'] as const) {
            const v = view(p);
            const before = v.screenToWorld(100, 500)!;
            v.zoomAt(100, 500, 1.7);
            const after = v.screenToWorld(100, 500)!;
            near(after.x, before.x, 1e-3); near(after.y, before.y, 1e-3);
            near(v.zoom, 3.4);
        }
    },

    'EditorCamera: zoomAt keeps the point under the cursor when orbited, even side-on'() {
        for (const p of ['orthographic', 'perspective'] as const) {
            for (const [yaw, pitch] of [[0.7, 0.5], [Math.PI / 2, 0], [-2.4, -0.9]]) {
                const v = view(p);
                v.target.set(5, 8, -3); v.yaw = yaw; v.pitch = pitch; v.update();
                // the point under the cursor on the plane through the target facing the camera
                const plane = new Plane().setFromNormalAndCoplanarPoint(v.camera.getWorldDirection(new Vector3()), v.target);
                const anchor = v.rayAt(100, 500).ray.intersectPlane(plane, new Vector3())!;
                const d0 = v.target.distanceTo(anchor);

                for (let i = 0; i < 3; i++) v.zoomAt(100, 500, 1.2);

                const s = v.worldToScreen(anchor);
                near(s.x, 100, 1e-3); near(s.y, 500, 1e-3);
                near(v.target.distanceTo(anchor), d0 / 1.2 ** 3, 1e-6); // the target moved toward it
                near(v.zoom, 2 * 1.2 ** 3, 1e-9);
            }
        }

        // at the zoom limit nothing moves
        const v = view();
        v.zoom = v.maxZoom;
        v.update();
        const target = v.target.clone();
        v.zoomAt(10, 10, 2);
        assert.ok(v.target.equals(target));
    },

    'EditorCamera: fit frames a box clear of the insets'() {
        const v = view();
        v.fit(0, 0, 100, 50, { l: 200, r: 0, t: 0, b: 100 }, 0);
        // uncovered area: x 200..800, y 0..500 → box center at (500, 250) on screen
        const s = v.worldToScreen(new Vector3(50, 25, 0));
        near(s.x, 500, 1e-3); near(s.y, 250, 1e-3);
        near(v.zoom, 2); // min(600/100, 500/50) = 6, capped at maxZoom 2
    },

    'EditorCamera: orbit = false locks a 2D view'() {
        const v = view();
        v.orbit = false;
        v.rotate(100, 100);
        assert.equal(v.yaw, 0); assert.equal(v.pitch, 0);
        v.orbit = true;
        v.rotate(0, 1e6);
        assert.ok(v.pitch < Math.PI / 2);
    },

    'AdaptiveGrid: lines are never closer than minSpacingPx'() {
        const grid = new AdaptiveGrid({ origin: false, minSpacingPx: 8 });
        const maxSegments = (800 / 8 + 2) + (600 / 8 + 2);
        for (const zoom of [4, 1, 0.2, 0.05, 0.011]) {
            const v = view();
            v.zoom = zoom;
            v.update();
            grid.update(v, 32);
            const segments = grid.geometry.drawRange.count / 2;
            assert.ok(segments > 0 && segments <= maxSegments, `zoom ${zoom}: ${segments} segments`);
        }
    },

    'pickEntity: walks up to the entity; nearest first; slop catches near misses'() {
        const world = new World({ registry: new ComponentRegistry() });
        const back = world.create('back');
        back.add(new Mesh(new BoxGeometry(10, 10, 1), new MeshBasicMaterial()));
        const front = world.create('front');
        front.position.set(0, 0, 1);
        front.add(new Mesh(new BoxGeometry(2, 2, 1), new MeshBasicMaterial()));
        const v = new EditorCamera();
        v.resize(100, 100);
        v.zoom = 1;
        v.update();

        assert.equal(pickEntity(world, v, 50, 50)?.entity.name, 'front');
        assert.equal(pickEntity(world, v, 53, 50)?.entity.name, 'back');
        assert.equal(pickEntity(world, v, 58, 50), null);
        assert.equal(pickEntity(world, v, 58, 50, { slopPx: 4 })?.entity.name, 'back');
        front.visible = false;
        assert.equal(pickEntity(world, v, 50, 50)?.entity.name, 'back');
        assert.equal(pickEntity(world, v, 50, 50, { filter: (o) => o.parent !== back })?.entity.name ?? null, null);
    },
};
