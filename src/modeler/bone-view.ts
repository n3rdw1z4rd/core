// Draws an armature's bones as Blender's octahedral bones, in front of the model (bones sit inside
// the meshes they move), and finds the bone under a point on screen.
import {
    BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshBasicMaterial, Points, PointsMaterial, Vector3,
    type Bone, type Camera, type Object3D,
} from 'three';
import { boneEnds, isBone } from './armature';

/** an octahedral bone one unit long, from its head at the origin to its tail at +Y */
function octahedron(): BufferGeometry {
    const w = 0.1;
    const p = [[0, 0, 0], [0, 1, 0], [w, w, w], [w, w, -w], [-w, w, -w], [-w, w, w]];
    const faces = [[0, 2, 3], [0, 3, 4], [0, 4, 5], [0, 5, 2], [1, 3, 2], [1, 4, 3], [1, 5, 4], [1, 2, 5]];
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(faces.flat().flatMap((i) => p[i]), 3));
    return g;
}

/**
 * How a bone is drawn.
 *
 * @category Modeler
 */
export type BoneLook = 'plain' | 'armature' | 'pose' | 'selected' | 'active';

const FILL: Record<BoneLook, number> = { plain: 0x8a8f99, armature: 0xd06a20, pose: 0x5a7fa8, selected: 0x3f9bff, active: 0x9fd4ff };

/**
 * What a {@link BoneView} needs to know to draw the bones.
 *
 * @category Modeler
 */
export interface BoneViewState {
    /** the objects selected (bones, in pose mode; armatures, in object mode) */
    selected: ReadonlySet<Object3D>;
    /** the last one selected */
    active: Object3D | null;
    /** the armature in pose mode, if any */
    posing: Object3D | null;
    /** in armature edit mode: its joints, drawn as dots */
    joints?: { position: Vector3; selected: boolean }[];
}

const visible = (o: Object3D) => { for (let at: Object3D | null = o; at; at = at.parent) if (!at.visible) return false; return true; };

/**
 * The bones of a model, drawn see-through and in front of it. Bones of a selected armature are
 * orange; in pose mode, its bones are blue, selected ones bright and the active one brightest.
 * Call {@link BoneView.update} before each frame is drawn; render {@link BoneView.scene} on top.
 *
 * @category Modeler
 */
export class BoneView {
    readonly scene = new Group();
    private readonly geometry = octahedron();
    private readonly fill = new MeshBasicMaterial({ transparent: true, opacity: 0.45, depthTest: false, depthWrite: false });
    private readonly edges = new MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false });
    private solid: InstancedMesh | null = null;
    private readonly dots = new Points(new BufferGeometry(), new PointsMaterial({ size: 8, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false, transparent: true }));
    private wire: InstancedMesh | null = null;
    /** the bones drawn last, with their ends in world space */
    private drawn: { bone: Bone; head: Vector3; tail: Vector3 }[] = [];

    /** Lays out the bones under `root` for the next frame (none: null). */
    update(root: Object3D | null, state: BoneViewState): void {
        const bones: Bone[] = [];
        root?.traverse((o) => { if (isBone(o) && visible(o)) bones.push(o); });
        this.drawn = bones.map((bone) => ({ bone, ...boneEnds(bone) }));
        this.ensure(bones.length);
        const solid = this.solid!, wire = this.wire!;
        solid.count = wire.count = bones.length;
        const m = new Matrix4(), x = new Vector3(), y = new Vector3(), z = new Vector3(), color = new Color();
        this.drawn.forEach(({ bone, head, tail }, i) => {
            y.subVectors(tail, head);
            const length = y.length();
            if (length < 1e-9) y.set(0, 1, 0); else y.divideScalar(length);
            // the bone's own X, kept square to its length, so its roll shows
            x.setFromMatrixColumn(bone.matrixWorld, 0);
            x.addScaledVector(y, -x.dot(y));
            if (x.lengthSq() < 1e-12) {
                x.set(Math.abs(y.x) < 0.9 ? 1 : 0, Math.abs(y.x) < 0.9 ? 0 : 1, 0);
                x.addScaledVector(y, -x.dot(y));
            }
            x.normalize();
            z.crossVectors(x, y).normalize();
            const s = Math.max(length, 1e-6);
            m.makeBasis(x.multiplyScalar(s), y.clone().multiplyScalar(s), z.multiplyScalar(s)).setPosition(head);
            solid.setMatrixAt(i, m);
            wire.setMatrixAt(i, m);
            color.setHex(FILL[this.look(bone, state)]);
            solid.setColorAt(i, color);
            wire.setColorAt(i, color.clone().offsetHSL(0, 0, 0.18));
        });
        for (const mesh of [solid, wire]) {
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        const joints = state.joints ?? [];
        this.dots.visible = joints.length > 0;
        if (joints.length) {
            if (!this.dots.parent) { this.dots.renderOrder = 11; this.dots.frustumCulled = false; this.scene.add(this.dots); }
            const g = new BufferGeometry();
            g.setAttribute('position', new Float32BufferAttribute(joints.flatMap((j) => j.position.toArray()), 3));
            const on = new Color(0xffa040), off = new Color(0x1a1d22);
            g.setAttribute('color', new Float32BufferAttribute(joints.flatMap((j) => (j.selected ? on : off).toArray()), 3));
            this.dots.geometry.dispose();
            this.dots.geometry = g;
        }
    }

    private look(bone: Bone, state: BoneViewState): BoneLook {
        let armature: Object3D | null = bone.parent;
        while (armature && isBone(armature)) armature = armature.parent;
        if (state.posing && armature === state.posing) return state.active === bone ? 'active' : state.selected.has(bone) ? 'selected' : 'pose';
        if (armature && state.selected.has(armature)) return 'armature';
        return 'plain';
    }

    private ensure(count: number): void {
        if (this.solid && this.solid.instanceMatrix.count >= count) return;
        const capacity = Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
        for (const mesh of [this.solid, this.wire]) if (mesh) { mesh.removeFromParent(); mesh.dispose(); }
        this.solid = new InstancedMesh(this.geometry, this.fill, capacity);
        this.wire = new InstancedMesh(this.geometry, this.edges, capacity);
        for (const mesh of [this.solid, this.wire]) {
            mesh.frustumCulled = false;
            mesh.renderOrder = 10;
            mesh.setColorAt(0, new Color());
            this.scene.add(mesh);
        }
    }

    /**
     * The bone drawn nearest a point on screen (CSS px), within `slack` px of its length, or null.
     * Only bones laid out by the last {@link BoneView.update}.
     */
    pick(x: number, y: number, camera: Camera, width: number, height: number, slack = 10): Bone | null {
        const screen = (p: Vector3) => {
            const v = p.clone().project(camera);
            return { x: (v.x + 1) / 2 * width, y: (1 - v.y) / 2 * height, z: v.z };
        };
        let best: Bone | null = null, bestD = slack;
        for (const { bone, head, tail } of this.drawn) {
            const a = screen(head), b = screen(tail);
            if (a.z > 1 || b.z > 1) continue; // behind the camera
            const dx = b.x - a.x, dy = b.y - a.y;
            const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
            const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
            if (d <= bestD) { best = bone; bestD = d; }
        }
        return best;
    }

    /** how many bones were laid out last */
    get count(): number { return this.drawn.length; }

    dispose(): void {
        for (const mesh of [this.solid, this.wire]) if (mesh) { mesh.removeFromParent(); mesh.dispose(); }
        this.geometry.dispose();
        this.dots.geometry.dispose();
        (this.dots.material as PointsMaterial).dispose();
        this.fill.dispose();
        this.edges.dispose();
    }
}
