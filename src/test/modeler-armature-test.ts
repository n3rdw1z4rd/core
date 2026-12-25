// The modeler's armature helpers: where bones end, the rest pose (the bind pose for skinned
// bones), and clearing a pose.
import { Bone, BufferGeometry, Float32BufferAttribute, Group, Quaternion, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { armatureOf, boneEnds, boneTail, bonesOf, captureRest, clearPose, isArmature, newArmature, setBoneLength } from '../modeler/armature';
import { assert, type TestSuite } from './assert';

const near = (a: Vector3, b: Vector3) => a.distanceTo(b) < 1e-6;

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
};
