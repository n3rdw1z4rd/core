// Armatures: bones, their rest pose and where each one ends (its tail), for drawing and posing.
// three.js bones are objects with a place and a turn but no length; a bone's tail is where it
// points: its length along its own +Y (as Blender exports bones, and as the modeler makes them),
// else its first child bone, else a guess.
import { Bone, Group, Matrix4, Quaternion, Vector3, type Object3D, type SkinnedMesh } from 'three';

/** a bone's rest pose, as its local place, turn and size */
interface Rest {
    position: Vector3;
    quaternion: Quaternion;
    scale: Vector3;
}

// (kept beside the bones, not in userData: glTF export would write userData out as extras)
const REST = new WeakMap<Bone, Rest>();
const LENGTH = new WeakMap<Bone, number>();

/** whether an object is a bone */
export const isBone = (o: Object3D | null | undefined): o is Bone => !!o && (o as Bone).isBone === true;

/** whether an object is an armature: not a bone, with bones under it */
export const isArmature = (o: Object3D | null | undefined): boolean =>
    !!o && !isBone(o) && o.children.some(isBone);

/** the armature a bone belongs to (its nearest ancestor that isn't a bone), or the object itself if it is one */
export function armatureOf(o: Object3D | null | undefined): Object3D | null {
    if (!o) return null;
    if (isArmature(o)) return o;
    if (!isBone(o)) return null;
    let at: Object3D | null = o;
    while (at && isBone(at)) at = at.parent;
    return at;
}

/** an armature's bones, parents before children */
export function bonesOf(armature: Object3D): Bone[] {
    const out: Bone[] = [];
    const walk = (o: Object3D) => { for (const c of o.children) if (isBone(c)) { out.push(c); walk(c); } };
    walk(armature);
    return out;
}

/** The bone's length, if it was given one (made in the modeler); else undefined. */
export const boneLength = (bone: Bone): number | undefined => LENGTH.get(bone);

/** Gives a bone a length: its tail is that far along its own +Y. */
export function setBoneLength(bone: Bone, length: number): void {
    LENGTH.set(bone, Math.max(1e-6, length));
}

/** Where a bone ends, in its own space. */
export function boneTail(bone: Bone): Vector3 {
    const length = LENGTH.get(bone);
    if (length !== undefined) return new Vector3(0, length, 0);
    const child = bone.children.find(isBone);
    if (child && child.position.lengthSq() > 1e-12) return child.position.clone();
    // a leaf: along +Y, half its parent's length (or a tenth of a unit), in its own (scaled) space
    const parent = isBone(bone.parent) ? bone.parent : null;
    const guess = parent ? boneTail(parent).length() * 0.5 : 0.1;
    return new Vector3(0, guess || 0.1, 0);
}

/** A bone's head and tail in world space. */
export function boneEnds(bone: Bone): { head: Vector3; tail: Vector3 } {
    bone.updateWorldMatrix(true, false);
    return { head: new Vector3().setFromMatrixPosition(bone.matrixWorld), tail: boneTail(bone).applyMatrix4(bone.matrixWorld) };
}

/**
 * Notes the rest pose of every bone under `root`: for bones a skinned mesh uses, the pose in
 * which it was bound (where its mesh is undeformed); for the others, the pose they have now.
 * Bones already noted keep theirs.
 */
export function captureRest(root: Object3D): void {
    root.updateWorldMatrix(true, true);
    // the bind pose of skinned bones, in world space
    const bound = new Map<Bone, Matrix4>();
    root.traverse((o) => {
        const skinned = o as SkinnedMesh;
        if (!skinned.isSkinnedMesh || !skinned.skeleton) return;
        skinned.skeleton.bones.forEach((b, i) => {
            const inverse = skinned.skeleton.boneInverses[i];
            if (inverse && !bound.has(b)) bound.set(b, inverse.clone().invert());
        });
    });
    const restWorld = new Map<Bone, Matrix4>();
    const worldOf = (b: Bone): Matrix4 => {
        let m = restWorld.get(b);
        if (m) return m;
        const local = REST.get(b);
        if (local) {
            const parent = b.parent ? (isBone(b.parent) ? worldOf(b.parent) : b.parent.matrixWorld) : new Matrix4();
            m = new Matrix4().multiplyMatrices(parent, new Matrix4().compose(local.position, local.quaternion, local.scale));
        } else {
            m = bound.get(b) ?? b.matrixWorld.clone();
        }
        restWorld.set(b, m);
        return m;
    };
    root.traverse((o) => {
        if (!isBone(o) || REST.has(o)) return;
        const parentWorld = o.parent ? (isBone(o.parent) ? worldOf(o.parent) : o.parent.matrixWorld) : new Matrix4();
        const local = new Matrix4().copy(parentWorld).invert().multiply(worldOf(o));
        const rest: Rest = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() };
        local.decompose(rest.position, rest.quaternion, rest.scale);
        REST.set(o, rest);
    });
}

/** A bone's rest pose (noting the armature's first, if it wasn't). */
export function restOf(bone: Bone): BonePose {
    if (!REST.has(bone)) captureRest(armatureOf(bone) ?? bone);
    const r = REST.get(bone)!;
    return { position: r.position.clone(), quaternion: r.quaternion.clone(), scale: r.scale.clone() };
}

/** Sets a bone's rest pose (armature edit mode does). */
export function setRest(bone: Bone, pose: BonePose): void {
    REST.set(bone, { position: pose.position.clone(), quaternion: pose.quaternion.clone(), scale: pose.scale.clone() });
}

/** Takes a bone's length away: its tail is found as for a bone from a file. */
export function forgetBoneLength(bone: Bone): void {
    LENGTH.delete(bone);
}

/** what a pose transform clears */
export type PoseChannel = 'location' | 'rotation' | 'scale';

/** A bone's local place, turn and size now. */
export interface BonePose { position: Vector3; quaternion: Quaternion; scale: Vector3 }

/** a copy of a bone's pose, to put back later */
export const poseOf = (b: Bone): BonePose => ({ position: b.position.clone(), quaternion: b.quaternion.clone(), scale: b.scale.clone() });

/** puts a pose on a bone */
export function setPose(b: Bone, pose: BonePose): void {
    b.position.copy(pose.position);
    b.quaternion.copy(pose.quaternion);
    b.scale.copy(pose.scale);
    b.updateMatrixWorld(true);
}

/** Puts one channel of these bones back to their rest pose (Alt+G, Alt+R, Alt+S). Returns whether any changed. */
export function clearPose(bones: Bone[], channel: PoseChannel): boolean {
    let changed = false;
    for (const b of bones) {
        if (!REST.has(b)) captureRest(armatureOf(b) ?? b);
        const rest = REST.get(b)!;
        if (channel === 'location' && !b.position.equals(rest.position)) { b.position.copy(rest.position); changed = true; }
        if (channel === 'rotation' && !b.quaternion.equals(rest.quaternion)) { b.quaternion.copy(rest.quaternion); changed = true; }
        if (channel === 'scale' && !b.scale.equals(rest.scale)) { b.scale.copy(rest.scale); changed = true; }
        b.updateMatrixWorld(true);
    }
    return changed;
}

/** A new armature with one bone, its tail `length` straight up. */
export function newArmature(name = 'Armature', length = 1): Group {
    const armature = new Group();
    armature.name = name;
    const bone = new Bone();
    bone.name = 'Bone';
    setBoneLength(bone, length);
    armature.add(bone);
    captureRest(armature);
    return armature;
}
