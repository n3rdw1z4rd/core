// The modeler's armature helpers: where bones end, the rest pose (the bind pose for skinned
// bones), and clearing a pose.
import { Bone, BufferGeometry, Float32BufferAttribute, Group, Quaternion, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { ArmatureEdit, restoreArmature, snapshotArmature } from '../modeler/armature-edit';
import { armatureOf, boneEnds, boneTail, bonesOf, captureRest, clearPose, isArmature, newArmature, setBoneLength } from '../modeler/armature';
import { assert, type TestSuite } from './assert';

const near = (a: Vector3, b: Vector3) => a.distanceTo(b) < 1e-6;

/** a 2 m strip on two bones, lower (0 to 1 m) and upper (1 to 2 m), in an armature "Rig" */
function skinnedArm() {
    const root = new Group();
    const rig = new Group(); rig.name = 'Rig';
    const lower = new Bone(); lower.name = 'Lower';
    const upper = new Bone(); upper.name = 'Upper';
    upper.position.set(0, 1, 0);
    lower.add(upper);
    setBoneLength(lower, 1);
    setBoneLength(upper, 1);
    rig.add(lower);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 1, 0, 0, 2, 0], 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
    const mesh = new SkinnedMesh(geometry);
    root.add(rig, mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new Skeleton([lower, upper]));
    /** where a vertex is drawn, through the skin */
    const drawn = (i: number) => {
        root.updateMatrixWorld(true);
        mesh.skeleton.update();
        const p = new Vector3();
        mesh.getVertexPosition(i, p);
        return mesh.applyBoneTransform(i, p).applyMatrix4(mesh.matrixWorld);
    };
    return { root, rig, lower, upper, mesh, drawn };
}

export const modelerArmatureTests: TestSuite = {
    'armature: a new one has one bone a unit long; armatureOf finds it from a bone; tails come from a length, a child, or a guess'() {
        const armature = newArmature('Rig', 2);
        assert.ok(isArmature(armature));
        const [bone] = bonesOf(armature);
        assert.equal(armatureOf(bone), armature);
        assert.ok(near(boneEnds(bone).tail, new Vector3(0, 2, 0)), 'its length, up its +Y');

        const child = new Bone();
        child.position.set(1, 0, 0);
        const parent = new Bone();
        parent.add(child);
        assert.ok(near(boneTail(parent), new Vector3(1, 0, 0)), 'no length: its first child');
        assert.ok(near(boneTail(child), new Vector3(0, 0.5, 0)), 'a leaf: half its parent');
        setBoneLength(child, 0.25);
        assert.ok(near(boneTail(child), new Vector3(0, 0.25, 0)));
        assert.equal(armatureOf(new Group()), null);
    },

    'armature: the rest pose of a skinned bone is its bind pose, though it is opened posed; clearing puts each channel back'() {
        const root = new Group();
        const lower = new Bone(), upper = new Bone();
        upper.position.set(0, 1, 0);
        lower.add(upper);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 2, 0, 1, 2, 0], 3));
        geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
        geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
        const mesh = new SkinnedMesh(geometry);
        root.add(lower, mesh);
        root.updateMatrixWorld(true);
        mesh.bind(new Skeleton([lower, upper]));
        // posed after binding: turned and moved
        upper.rotation.z = 1;
        upper.position.set(0, 1.5, 0);
        upper.scale.setScalar(2);
        captureRest(root);

        assert.ok(clearPose([upper], 'rotation'));
        assert.ok(upper.quaternion.angleTo(new Quaternion()) < 1e-6, 'rotation: the bind pose');
        assert.ok(Math.abs(upper.position.y - 1.5) < 1e-9 && upper.scale.x === 2, 'only rotation');
        clearPose([upper], 'location');
        clearPose([upper], 'scale');
        assert.ok(near(upper.position, new Vector3(0, 1, 0)) && near(upper.scale, new Vector3(1, 1, 1)));
        assert.ok(!clearPose([upper], 'scale'), 'nothing left to clear');
    },

    'armature edit: the bones stand at rest and the skin stays put as joints move; a connected head follows the tail of its parent; leaving puts the pose back'() {
        const { root, rig, lower, upper, drawn } = skinnedArm();
        upper.rotation.z = 0.5; // posed
        root.updateMatrixWorld(true);
        const posedTop = drawn(2);
        const edit = new ArmatureEdit(rig, root);
        assert.ok(upper.quaternion.angleTo(new Quaternion()) < 1e-9, 'at rest while editing');
        const rest = [0, 1, 2].map(drawn);
        assert.ok(near(rest[2], new Vector3(0, 2, 0)), 'the mesh at rest');

        // the joint between the bones: lower's tail, upper's head
        const joints = edit.joints();
        assert.equal(joints.length, 3);
        const knee = edit.keyOf(lower, 'tail');
        assert.equal(edit.keyOf(upper, 'head'), knee);
        const start = snapshotArmature(rig, root);
        edit.place(start, new Map([[knee, new Vector3(0.5, 1, 0)]]));
        assert.ok(near(boneEnds(lower).tail, new Vector3(0.5, 1, 0)), 'lower points to the new knee');
        assert.ok(near(boneEnds(upper).head, new Vector3(0.5, 1, 0)), 'upper starts there');
        assert.ok(near(boneEnds(upper).tail, new Vector3(0, 2, 0)), 'and still ends where it did');
        [0, 1, 2].forEach((i) => assert.ok(near(drawn(i), rest[i]), `vertex ${i} stays put`));

        // undo: the snapshot puts it back
        restoreArmature(start);
        assert.ok(near(boneEnds(lower).tail, new Vector3(0, 1, 0)));
        [0, 1, 2].forEach((i) => assert.ok(near(drawn(i), rest[i])));

        // leaving: the pose goes back on
        edit.finish();
        assert.ok(Math.abs(upper.rotation.z - 0.5) < 1e-9, 'posed again');
        assert.ok(near(drawn(2), posedTop), 'the mesh posed as before');
    },

    'armature edit: E extrudes a connected bone from a tail; X deletes a bone, its weights going to its parent; undo brings it back'() {
        const { root, rig, lower, upper, mesh, drawn } = skinnedArm();
        const edit = new ArmatureEdit(rig, root);
        edit.selection.add(edit.keyOf(upper, 'tail'));
        const [tip] = edit.extrude();
        assert.ok(tip && tip.parent === upper, 'a child of upper');
        assert.ok(near(boneEnds(tip).head, new Vector3(0, 2, 0)));
        const start = snapshotArmature(rig, root);
        edit.place(start, new Map([[edit.keyOf(tip, 'tail'), new Vector3(0, 3, 0)]]));
        assert.ok(near(boneEnds(tip).tail, new Vector3(0, 3, 0)), 'its tail where it was moved');

        const before = snapshotArmature(rig, root);
        const rest = [0, 1, 2].map(drawn);
        edit.selection.clear();
        for (const k of edit.jointsOf([upper])) edit.selection.add(k);
        assert.equal(edit.deleteSelected(), null);
        assert.ok(!upper.parent, 'upper is gone');
        assert.ok(tip.parent === lower, 'its child goes to lower');
        assert.ok(near(boneEnds(tip).head, new Vector3(0, 2, 0)), 'where it was');
        assert.equal(mesh.skeleton.bones.length, 1);
        [0, 1, 2].forEach((i) => assert.ok(near(drawn(i), rest[i]), `vertex ${i} stays put`));
        assert.equal(lower.children.filter((c) => (c as Bone).isBone).length, 1);

        restoreArmature(before);
        assert.ok(upper.parent === lower && tip.parent === upper, 'undo puts them back');
        assert.equal(mesh.skeleton.bones.length, 2);
        [0, 1, 2].forEach((i) => assert.ok(near(drawn(i), rest[i])));

        // the root bone moves the mesh with nothing above it
        edit.selection.clear();
        for (const k of edit.jointsOf([lower])) edit.selection.add(k);
        assert.ok(edit.deleteSelected()?.includes('no bone above'), 'refused');
        edit.finish();
    },
};
