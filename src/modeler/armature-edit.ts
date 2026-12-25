// Armature edit mode: editing an armature's rest pose, as Blender's edit mode for armatures does.
// Bones are edited as joints (a bone's head and its tail; a connected child's head is its
// parent's tail), in world space. While editing, the bones stand in their rest pose and the
// meshes they skin don't move: each skin's inverse bind matrices follow the bones. Leaving puts
// the pose back on, relative to the new rest.
import { Bone, Matrix4, Quaternion, Skeleton, Vector3, type BufferAttribute, type Camera, type Object3D, type SkinnedMesh } from 'three';
import { boneEnds, boneLength, bonesOf, boneTail, captureRest, forgetBoneLength, isBone, poseOf, restOf, setBoneLength, setPose, setRest, type BonePose } from './armature';

/**
 * A bone's end: its head (where it turns about) or its tail (where it points).
 *
 * @category Modeler
 */
export type BoneEnd = 'head' | 'tail';

/**
 * A point bones meet at: one bone's tail and the heads of the children connected to it.
 *
 * @category Modeler
 */
export interface Joint {
    /** the joint's name in a selection */
    key: string;
    /** where it is, in the world */
    position: Vector3;
    /** the bones whose head it is */
    heads: Bone[];
    /** the bone whose tail it is, if any */
    tail: Bone | null;
}

const keyOf = (bone: Bone, end: BoneEnd) => `${bone.uuid}:${end === 'head' ? 'h' : 't'}`;

/** armatures being edited now, for an undo step to know how to put a snapshot back */
const EDITING = new WeakMap<Object3D, ArmatureEdit>();

/**
 * The armature edit of an armature, while it's being edited.
 *
 * @category Modeler
 */
export const armatureEditOf = (armature: Object3D | null | undefined): ArmatureEdit | null => (armature ? EDITING.get(armature) ?? null : null);

/** the skinned meshes under `root` that some of these bones move */
function skinsOf(root: Object3D, bones: Set<Bone>): SkinnedMesh[] {
    const out: SkinnedMesh[] = [];
    root.traverse((o) => {
        const m = o as SkinnedMesh;
        if (m.isSkinnedMesh && m.skeleton?.bones.some((b) => bones.has(b))) out.push(m);
    });
    return out;
}

/** a bone, as a snapshot keeps it */
interface BoneState {
    bone: Bone;
    parent: Object3D;
    index: number;
    rest: BonePose;
    /** the pose, as a change of the rest pose */
    delta: Matrix4;
    length: number | undefined;
}

/** a skinned mesh, as a snapshot keeps it */
interface SkinState {
    mesh: SkinnedMesh;
    skeleton: Skeleton;
    inverses: Matrix4[];
    skinIndex: Float32Array | Uint16Array | Uint8Array | Uint32Array | null;
    skinWeight: Float32Array | null;
}

/**
 * An armature's bones and the skins they move, to put back as they were (an undo step of
 * armature edit mode). Works whether or not the armature is being edited.
 *
 * @category Modeler
 */
export interface ArmatureSnapshot {
    readonly armature: Object3D;
    /** @internal */
    readonly bones: BoneState[];
    /** @internal */
    readonly skins: SkinState[];
}

const restMatrix = (p: BonePose) => new Matrix4().compose(p.position, p.quaternion, p.scale);
const copyArray = <T extends ArrayLike<number>>(a: T | undefined): T | null => (a ? (a as unknown as { slice(): T }).slice() : null);

/**
 * A snapshot of an armature (`root`: the model, for the meshes it skins).
 *
 * @category Modeler
 */
export function snapshotArmature(armature: Object3D, root: Object3D): ArmatureSnapshot {
    const edit = armatureEditOf(armature);
    const bones = bonesOf(armature);
    captureRest(armature);
    const states = bones.map((bone): BoneState => {
        const rest = restOf(bone);
        const delta = edit?.deltaOf(bone) ?? restMatrix(rest).invert().multiply(new Matrix4().compose(bone.position, bone.quaternion, bone.scale));
        return { bone, parent: bone.parent!, index: bone.parent!.children.indexOf(bone), rest, delta: delta.clone(), length: boneLength(bone) };
    });
    const skins = (edit?.skins ?? skinsOf(root, new Set(bones))).map((mesh): SkinState => ({
        mesh,
        skeleton: mesh.skeleton,
        inverses: mesh.skeleton.boneInverses.map((m) => m.clone()),
        skinIndex: copyArray((mesh.geometry.getAttribute('skinIndex') as BufferAttribute | undefined)?.array as Uint16Array | undefined),
        skinWeight: copyArray((mesh.geometry.getAttribute('skinWeight') as BufferAttribute | undefined)?.array as Float32Array | undefined),
    }));
    return { armature, bones: states, skins };
}

/**
 * Puts an armature back as a snapshot has it: its bones (taking away any added since), their
 * rest poses and poses (the rest pose alone while it's being edited), and its skins.
 *
 * @category Modeler
 */
export function restoreArmature(snap: ArmatureSnapshot): void {
    const edit = armatureEditOf(snap.armature);
    const keep = new Set(snap.bones.map((s) => s.bone));
    for (const b of bonesOf(snap.armature)) if (!keep.has(b)) b.removeFromParent();
    // parents before children, each at its place among its parent's children
    for (const s of snap.bones) {
        if (s.bone.parent !== s.parent) { s.bone.removeFromParent(); s.parent.add(s.bone); }
        const list = s.parent.children;
        list.splice(list.indexOf(s.bone), 1);
        list.splice(Math.min(s.index, list.length), 0, s.bone);
    }
    for (const s of snap.bones) {
        setRest(s.bone, s.rest);
        if (s.length === undefined) forgetBoneLength(s.bone); else setBoneLength(s.bone, s.length);
        const local = edit ? restMatrix(s.rest) : restMatrix(s.rest).multiply(s.delta);
        local.decompose(s.bone.position, s.bone.quaternion, s.bone.scale);
        edit?.setDelta(s.bone, s.delta);
    }
    for (const s of snap.skins) {
        s.skeleton.boneInverses = s.inverses.map((m) => m.clone());
        if (s.mesh.skeleton !== s.skeleton) s.mesh.bind(s.skeleton, s.mesh.bindMatrix);
        for (const [name, array] of [['skinIndex', s.skinIndex], ['skinWeight', s.skinWeight]] as const) {
            const attr = s.mesh.geometry.getAttribute(name) as BufferAttribute | undefined;
            if (attr && array) { (attr.array as Float32Array).set(array); attr.needsUpdate = true; }
        }
    }
    snap.armature.updateMatrixWorld(true);
    edit?.restored();
}

const yAxis = new Vector3(0, 1, 0);

/**
 * An armature in edit mode: its joints, which of them are selected, and the changes to them
 * (moving joints, extruding, adding and deleting bones). Undo steps are the caller's, with
 * {@link snapshotArmature} and {@link restoreArmature}.
 *
 * @category Modeler
 */
export class ArmatureEdit {
    /** the selected joints, by key */
    readonly selection = new Set<string>();
    /** the meshes the armature's bones move */
    readonly skins: SkinnedMesh[];
    private readonly deltas = new Map<Bone, Matrix4>();
    /** per skin, each bone's deformation in the rest pose (kept as the bones change) */
    private readonly deform = new Map<SkinnedMesh, Map<Bone, Matrix4>>();
    private names = 0;

    constructor(readonly armature: Object3D, readonly root: Object3D) {
        captureRest(root);
        const bones = bonesOf(armature);
        for (const b of bones) {
            const rest = restOf(b);
            this.deltas.set(b, restMatrix(rest).invert().multiply(new Matrix4().compose(b.position, b.quaternion, b.scale)));
            setPose(b, rest);
        }
        armature.updateMatrixWorld(true);
        // a bone's tail along its +Y stays put as its children move
        for (const b of bones) {
            if (boneLength(b) !== undefined) continue;
            const t = boneTail(b);
            if (Math.abs(t.x) + Math.abs(t.z) < 1e-6 * Math.max(1, t.y)) setBoneLength(b, t.y);
        }
        this.skins = skinsOf(root, new Set(bones));
        root.updateMatrixWorld(true);
        for (const mesh of this.skins) {
            const map = new Map<Bone, Matrix4>();
            mesh.skeleton.bones.forEach((b, i) => map.set(b, b.matrixWorld.clone().multiply(mesh.skeleton.boneInverses[i])));
            this.deform.set(mesh, map);
        }
        EDITING.set(armature, this);
    }

    /** the armature's bones, parents first */
    get bones(): Bone[] { return bonesOf(this.armature); }

    /** a bone's pose, as a change of its rest pose (put back when editing ends) */
    deltaOf(bone: Bone): Matrix4 { return this.deltas.get(bone) ?? new Matrix4(); }
    /** @internal */
    setDelta(bone: Bone, delta: Matrix4): void { this.deltas.set(bone, delta.clone()); }

    /** @internal (a snapshot was put back) */
    restored(): void {
        this.syncSkins();
        const keys = new Set(this.joints().map((j) => j.key));
        for (const k of [...this.selection]) if (!keys.has(k)) this.selection.delete(k);
    }

    /** Ends editing: the bones as they stand become their rest pose, and the pose goes back on. */
    finish(): void {
        for (const b of this.bones) {
            const rest = poseOf(b);
            setRest(b, rest);
            restMatrix(rest).multiply(this.deltaOf(b)).decompose(b.position, b.quaternion, b.scale);
        }
        this.armature.updateMatrixWorld(true);
        EDITING.delete(this.armature);
    }

    /** whether a bone's head is its parent's tail */
    private connected(bone: Bone, ends: Map<Bone, { head: Vector3; tail: Vector3 }>): boolean {
        const p = bone.parent;
        if (!isBone(p)) return false;
        const pe = ends.get(p)!, be = ends.get(bone)!;
        return be.head.distanceTo(pe.tail) <= 1e-5 * Math.max(1, pe.head.distanceTo(pe.tail));
    }

    private ends(): Map<Bone, { head: Vector3; tail: Vector3 }> {
        this.armature.updateMatrixWorld(true);
        return new Map(this.bones.map((b) => [b, boneEnds(b)]));
    }

    /** the key of a bone's end, as a joint has it (a connected bone's head is its parent's tail) */
    keyOf(bone: Bone, end: BoneEnd, ends = this.ends()): string {
        if (end === 'head' && this.connected(bone, ends)) return keyOf(bone.parent as Bone, 'tail');
        return keyOf(bone, end);
    }

    /** The joints, in the world. */
    joints(): Joint[] {
        const ends = this.ends();
        const map = new Map<string, Joint>();
        const at = (key: string, p: Vector3) => {
            let j = map.get(key);
            if (!j) map.set(key, (j = { key, position: p.clone(), heads: [], tail: null }));
            return j;
        };
        for (const [b, e] of ends) {
            at(keyOf(b, 'tail'), e.tail).tail = b;
            at(this.keyOf(b, 'head', ends), e.head).heads.push(b);
        }
        return [...map.values()];
    }

    /** the bones both of whose ends are selected */
    selectedBones(): Bone[] {
        const ends = this.ends();
        return this.bones.filter((b) => this.selection.has(this.keyOf(b, 'head', ends)) && this.selection.has(keyOf(b, 'tail')));
    }

    /** the joints of these bones */
    jointsOf(bones: Bone[]): string[] {
        const ends = this.ends();
        return bones.flatMap((b) => [this.keyOf(b, 'head', ends), keyOf(b, 'tail')]);
    }

    /**
     * The joints under a point on screen (CSS px): the joint drawn there, else both ends of the
     * bone drawn there; or null.
     */
    pick(x: number, y: number, camera: Camera, width: number, height: number): string[] | null {
        const screen = (p: Vector3) => {
            const v = p.clone().project(camera);
            return { x: (v.x + 1) / 2 * width, y: (1 - v.y) / 2 * height, z: v.z };
        };
        let best: string | null = null, bestD = 9;
        for (const j of this.joints()) {
            const s = screen(j.position);
            if (s.z > 1) continue;
            const d = Math.hypot(s.x - x, s.y - y);
            if (d <= bestD) { best = j.key; bestD = d; }
        }
        if (best) return [best];
        const ends = this.ends();
        let bone: Bone | null = null;
        bestD = 7;
        for (const [b, e] of ends) {
            const a = screen(e.head), t = screen(e.tail);
            if (a.z > 1 || t.z > 1) continue;
            const dx = t.x - a.x, dy = t.y - a.y;
            const k = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
            const d = Math.hypot(a.x + dx * k - x, a.y + dy * k - y);
            if (d <= bestD) { bone = b; bestD = d; }
        }
        return bone ? this.jointsOf([bone]) : null;
    }

    /** The joints inside a rectangle on screen (CSS px). */
    inRect(rect: { x0: number; y0: number; x1: number; y1: number }, camera: Camera, width: number, height: number): string[] {
        const [x0, x1] = [Math.min(rect.x0, rect.x1), Math.max(rect.x0, rect.x1)];
        const [y0, y1] = [Math.min(rect.y0, rect.y1), Math.max(rect.y0, rect.y1)];
        return this.joints().filter((j) => {
            const v = j.position.clone().project(camera);
            const x = (v.x + 1) / 2 * width, y = (1 - v.y) / 2 * height;
            return v.z <= 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1;
        }).map((j) => j.key);
    }

    /**
     * Moves joints (world positions by key), from the bones as `start` has them: each bone with
     * a joint moved points from its head to its tail, keeping its roll as near as it can; the
     * others stay where they are. The skinned meshes don't move.
     */
    place(start: ArmatureSnapshot, moved: Map<string, Vector3>): void {
        for (const s of start.bones) {
            if (!s.bone.parent) continue;
            restMatrix(s.rest).decompose(s.bone.position, s.bone.quaternion, s.bone.scale);
            if (s.length === undefined) forgetBoneLength(s.bone); else setBoneLength(s.bone, s.length);
        }
        const ends = this.ends();
        const bones = this.bones;
        const world = new Map(bones.map((b) => [b, b.matrixWorld.clone()]));
        const target = new Map<Bone, Matrix4>();
        const pos = new Vector3(), quat = new Quaternion(), scale = new Vector3();
        const x = new Vector3(), y = new Vector3(), z = new Vector3();
        for (const b of bones) {
            const head = moved.get(this.keyOf(b, 'head', ends)), tail = moved.get(keyOf(b, 'tail'));
            if (!head && !tail) { target.set(b, world.get(b)!); continue; }
            const e = ends.get(b)!;
            const h = head ?? e.head, t = tail ?? e.tail;
            world.get(b)!.decompose(pos, quat, scale);
            y.subVectors(t, h);
            const length = y.length();
            if (length < 1e-9) y.copy(yAxis).applyQuaternion(quat); else y.divideScalar(length);
            x.set(1, 0, 0).applyQuaternion(quat);
            x.addScaledVector(y, -x.dot(y));
            if (x.lengthSq() < 1e-10) { x.set(0, 0, 1).applyQuaternion(quat).cross(y); }
            x.normalize();
            z.crossVectors(x, y).normalize();
            const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
            target.set(b, new Matrix4().compose(h, turn, scale));
            setBoneLength(b, Math.max(length, 1e-6) / (scale.y || 1));
        }
        for (const b of bones) {
            const parent = b.parent!;
            new Matrix4().copy(parent.matrixWorld).invert().multiply(target.get(b)!).decompose(b.position, b.quaternion, b.scale);
            b.updateMatrix();
            b.matrixWorld.multiplyMatrices(parent.matrixWorld, b.matrix);
        }
        this.settle();
    }

    /** the bones as they stand become their rest pose; the skins follow */
    private settle(): void {
        this.armature.updateMatrixWorld(true);
        for (const b of this.bones) setRest(b, poseOf(b));
        this.syncSkins();
    }

    /** keeps the skinned meshes where they are, whatever the bones do */
    private syncSkins(): void {
        this.armature.updateMatrixWorld(true);
        for (const mesh of this.skins) {
            const map = this.deform.get(mesh);
            if (!map) continue;
            mesh.skeleton.bones.forEach((b, i) => {
                const d = map.get(b);
                if (d) mesh.skeleton.boneInverses[i].copy(b.matrixWorld).invert().multiply(d);
            });
        }
    }

    private name(base: string): string {
        const used = new Set<string>();
        this.root.traverse((o) => used.add(o.name));
        const stem = base.replace(/\.\d{3}$/, '');
        let name = stem;
        while (used.has(name)) name = `${stem}.${String(++this.names).padStart(3, '0')}`;
        return name;
    }

    /**
     * E: a new bone from each selected tail, connected to it, with no length yet; selects their
     * tails, for the move that follows. Returns the new bones (none: no tail is selected).
     */
    extrude(): Bone[] {
        const from = this.joints().filter((j) => j.tail && this.selection.has(j.key)).map((j) => j.tail!);
        const made = from.map((parent) => {
            const bone = new Bone();
            bone.name = this.name(parent.name || 'Bone');
            bone.position.copy(boneTail(parent));
            setBoneLength(bone, 1e-6);
            parent.add(bone);
            this.deltas.set(bone, new Matrix4());
            return bone;
        });
        if (!made.length) return made;
        this.settle();
        this.selection.clear();
        for (const b of made) this.selection.add(keyOf(b, 'tail'));
        return made;
    }

    /** Shift+A: a bone a unit long, standing at the armature's origin, selected alone. */
    addBone(): Bone {
        const bone = new Bone();
        bone.name = this.name('Bone');
        setBoneLength(bone, 1);
        this.armature.add(bone);
        this.deltas.set(bone, new Matrix4());
        this.settle();
        this.selection.clear();
        for (const k of this.jointsOf([bone])) this.selection.add(k);
        return bone;
    }

    /**
     * X: deletes the selected bones. Their children go to the nearest bone left above them;
     * the weights they had in a skin go to that bone too. Returns why it can't (a bone that
     * moves a mesh with no bone above it to take its weights), or null.
     */
    deleteSelected(): string | null {
        const going = new Set(this.selectedBones());
        if (!going.size) return 'Select bones to delete: click a bone, or both its ends';
        const above = (b: Bone): Object3D => { let p = b.parent!; while (isBone(p) && going.has(p)) p = p.parent!; return p; };
        // where each skin's deleted bones' weights go
        const plans = this.skins.map((mesh) => {
            const list = mesh.skeleton.bones;
            const index = mesh.geometry.getAttribute('skinIndex') as BufferAttribute | undefined;
            const weight = mesh.geometry.getAttribute('skinWeight') as BufferAttribute | undefined;
            const to = list.map((b, i) => {
                if (!going.has(b)) return i;
                let p: Object3D | null = above(b);
                while (isBone(p) && !list.includes(p)) p = p.parent;
                return isBone(p) ? list.indexOf(p) : -1;
            });
            let stuck: string | null = null;
            if (index && weight) for (let v = 0; v < index.count && !stuck; v++) {
                for (let k = 0; k < index.itemSize; k++) {
                    const i = index.getComponent(v, k);
                    if (to[i] === -1 && weight.getComponent(v, k) > 0) { stuck = list[i].name || 'A bone'; break; }
                }
            }
            return { mesh, to, index, stuck };
        });
        const emptied = plans.find((p) => p.mesh.skeleton.bones.every((b) => going.has(b)));
        if (emptied) return `${emptied.mesh.name || 'A mesh'} would have no bones left to move it`;
        const stuck = plans.find((p) => p.stuck);
        if (stuck) return `${stuck.stuck} moves ${stuck.mesh.name || 'a mesh'}, and has no bone above it to take its weights`;
        for (const b of going) {
            const into = above(b);
            for (const c of [...b.children]) if (isBone(c) && !going.has(c)) into.attach(c);
        }
        for (const b of going) b.removeFromParent();
        for (const { mesh, to, index } of plans) {
            const list = mesh.skeleton.bones;
            if (!list.some((b) => going.has(b))) continue;
            const kept = list.map((b, i) => i).filter((i) => !going.has(list[i]));
            const renumber = new Map(kept.map((old, i) => [old, i]));
            if (index) {
                for (let v = 0; v < index.count; v++) for (let k = 0; k < index.itemSize; k++) {
                    const i = index.getComponent(v, k);
                    index.setComponent(v, k, renumber.get(to[i] === -1 ? kept[0] : to[i]) ?? 0);
                }
                index.needsUpdate = true;
            }
            mesh.bind(new Skeleton(kept.map((i) => list[i]), kept.map((i) => mesh.skeleton.boneInverses[i].clone())), mesh.bindMatrix);
        }
        this.selection.clear();
        this.settle();
        return null;
    }

    /** whether the armature still has bones */
    get empty(): boolean { return !this.bones.length; }
}
