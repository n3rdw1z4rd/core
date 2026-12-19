import { assert, type TestSuite } from './assert';
import { Runtime, defineBuiltins, loadProject, makePrefab, memorySource, newProject, parsePrefab, prefabPath } from '../engine';
import { EditorSession } from '../editor/session';
import { memoryStore } from '../editor/store';
import { defineComponent } from '../three/schema';

/** A runtime with a "Tree": a trunk with a crown under it, the crown pointing back at the trunk. */
function treeWorld() {
    const rt = new Runtime();
    defineBuiltins(rt);
    rt.define({ type: defineComponent('Link', { to: { type: 'entity', default: null } }, null), origin: 'builtin' });
    const trunk = rt.world.create('Trunk');
    trunk.position.set(4, 0, 2);
    trunk.scale.set(2, 2, 2);
    rt.world.addComponent(trunk, 'Mesh', { shape: 'cylinder' });
    const crown = rt.world.create('Crown', trunk);
    crown.position.set(0, 1, 0);
    rt.world.addComponent(crown, 'Mesh', { shape: 'sphere' });
    rt.world.addComponent(crown, 'Link', { to: trunk.uuid });
    return { rt, trunk, crown };
}

export const prefabTests: TestSuite = {
    'prefabs: a prefab is the entity and its children, its root at the origin'() {
        const { rt, trunk } = treeWorld();
        const prefab = makePrefab(rt.world, trunk, 'Tree');
        assert.equal(prefab.name, 'Tree');
        assert.equal(prefab.entities.length, 2);
        assert.deepEqual(prefab.entities[0].position, [0, 0, 0]);
        assert.deepEqual(prefab.entities[0].scale, [2, 2, 2]);
        assert.equal(prefab.entities[0].parent, null);
        assert.equal(prefab.entities[1].parent, prefab.entities[0].uuid);
        assert.equal(parsePrefab(JSON.stringify(prefab)).entities.length, 2);
        let refused = false;
        try { parsePrefab('{"format":"x"}'); } catch { refused = true; }
        assert.ok(refused);
        assert.equal(prefabPath('Tree'), 'prefabs/Tree.prefab.json');
        rt.dispose();
    },

    'prefabs: spawn makes a copy with new ids, placed, its links remapped'() {
        const { rt, trunk } = treeWorld();
        rt.prefabs.set('Tree', makePrefab(rt.world, trunk, 'Tree'));
        const a = rt.spawn('Tree', { position: [1, 0, 1] });
        const b = rt.spawn('Tree', { position: { x: -1, y: 0, z: -1 }, name: 'Other tree' });
        assert.ok(a.uuid !== b.uuid && a.uuid !== trunk.uuid);
        assert.deepEqual(a.position.toArray(), [1, 0, 1]);
        assert.equal(b.name, 'Other tree');
        const crown = rt.world.childrenOf(a)[0];
        assert.equal(crown.name, 'Crown');
        assert.equal(crown.userData.components.Link.to, a.uuid);
        assert.ok(crown.children.some((c) => c.name === 'Mesh'), 'its components run');
        let refused = false;
        try { rt.spawn('Nope'); } catch { refused = true; }
        assert.ok(refused);
        rt.dispose();
    },

    async 'prefabs: a project loads its prefabs; a broken one is listed as missing'() {
        const { rt: maker, trunk } = treeWorld();
        const files = newProject('P');
        const doc = JSON.parse(files['project.json']);
        doc.prefabs = ['prefabs/Tree.prefab.json', 'prefabs/Bad.prefab.json'];
        files['project.json'] = JSON.stringify(doc);
        files['prefabs/Tree.prefab.json'] = JSON.stringify(makePrefab(maker.world, trunk, 'Tree'));
        files['prefabs/Bad.prefab.json'] = '{}';
        const rt = new Runtime();
        defineBuiltins(rt);
        const loaded = await loadProject(rt, memorySource(files));
        assert.deepEqual([...rt.prefabs.keys()], ['Tree']);
        assert.deepEqual(loaded.missing.map((m) => m.path), ['prefabs/Bad.prefab.json']);
        maker.dispose();
        rt.dispose();
    },

    async 'session prefabs: save as prefab, place copies (undoable), save, reopen, export, delete'() {
        const store = memoryStore(newProject('Pre'), 'Pre');
        (store as any).kind = 'browser';
        const s = new EditorSession();
        await s.open(store);
        const cube = s.world.findByName('Cube')[0];
        assert.ok(s.checkPrefabName('a/b'));
        assert.equal(s.checkPrefabName('Crate'), null);

        s.savePrefab(cube.uuid, 'Crate');
        assert.deepEqual(s.prefabs(), ['Crate']);
        assert.ok(s.dirty.get());
        assert.deepEqual(s.project.get()!.doc.prefabs, ['prefabs/Crate.prefab.json']);

        const before = s.world.findByName('Crate').length;
        const uuid = s.placePrefab('Crate', [3, 0, 0]);
        const placed = s.entity(uuid)!;
        assert.equal(placed.name, 'Crate');
        assert.deepEqual(placed.position.toArray(), [3, 0, 0]);
        assert.ok(placed.userData.components.Spin, 'with its components');
        assert.equal(s.selection.get(), uuid);
        s.undo();
        assert.equal(s.world.findByName('Crate').length, before);
        s.redo();
        assert.ok(s.entity(uuid));

        await s.save();
        assert.ok(!s.dirty.get());
        assert.equal(JSON.parse(store.files['prefabs/Crate.prefab.json']).name, 'Crate');

        const again = new EditorSession();
        await again.open(store);
        assert.deepEqual(again.prefabs(), ['Crate']);
        assert.ok((await again.projectFiles())['prefabs/Crate.prefab.json']);

        again.deletePrefab('Crate');
        assert.deepEqual(again.prefabs(), []);
        assert.ok(again.entity(uuid), 'copies placed stay');
        await again.save();
        assert.deepEqual(JSON.parse(store.files['project.json']).prefabs, []);
    },
};
