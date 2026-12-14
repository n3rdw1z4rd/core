import { assert, type TestSuite } from './assert';
import { newProject } from '../engine/project';
import { History, type Command } from '../editor/history';
import { EditorSession } from '../editor/session';
import { memoryStore } from '../editor/store';

const counter = () => {
    const state = { v: 0 };
    const add = (n: number): Command & { n: number } => ({
        label: `add ${n}`,
        n,
        apply() { state.v += this.n; },
        revert() { state.v -= this.n; },
        merge(next) {
            const m = next as unknown as { n: number };
            // next has been applied already; fold its amount into this step
            this.n += m.n;
            return true;
        },
    });
    return { state, add };
};

/** A project whose cube has a script, with animate off, that moves it up while playing. */
function project() {
    const files = newProject('Test');
    const doc = JSON.parse(files['project.json']);
    doc.components.push({ name: 'Rise', file: 'components/Rise.js' });
    files['project.json'] = JSON.stringify(doc);
    files['components/Rise.js'] = `
        export function update(entity, self, ctx) { entity.position.y += 1; }
    `;
    const scene = JSON.parse(files['scenes/main.scene.json']);
    scene.entities.find((e: any) => e.name === 'Cube').components.Rise = { animate: false };
    files['scenes/main.scene.json'] = JSON.stringify(scene);
    return memoryStore(files, 'Test');
}

async function opened() {
    const s = new EditorSession();
    await s.open(project());
    const cube = s.world.findByName('Cube')[0];
    return { s, cube, uuid: cube.uuid };
}

export const editorSessionTests: TestSuite = {
    'history: undo and redo, merging quick edits until sealed'() {
        const { state, add } = counter();
        const h = new History();
        h.push(add(1), 0);
        h.push(add(2), 100); // within the merge window: folds into the first
        assert.equal(state.v, 3);
        h.undo();
        assert.equal(state.v, 0);
        h.redo();
        assert.equal(state.v, 3);
        h.seal();
        h.push(add(5), 200);
        h.push(add(1), 5000); // past the window: its own step
        assert.equal(state.v, 9);
        h.undo();
        h.undo();
        assert.equal(state.v, 3);
        assert.ok(h.canRedo.get());
        h.push(add(1), 6000); // a new edit drops the redo list
        assert.ok(!h.canRedo.get());
    },

    'history: recording lists applies and undos in order'() {
        const { add } = counter();
        const h = new History();
        const a = add(1);
        h.push(a);
        h.startRecording();
        const b = add(2);
        h.push(b);
        h.undo();
        h.undo(); // undoes a: made before recording started
        h.redo();
        const steps = h.stopRecording();
        assert.deepEqual(steps.map((s) => [s.command === a ? 'a' : 'b', s.undo]), [['b', false], ['b', true], ['a', true], ['a', false]]);
    },

    async 'session: opens a project in edit mode, with nothing to undo or save'() {
        const { s } = await opened();
        assert.equal(s.mode.get(), 'edit');
        assert.equal(s.world.size, 5);
        assert.ok(!s.dirty.get());
        assert.ok(!s.history.canUndo.get());
        assert.deepEqual(s.scriptErrors.get(), []);
    },

    async 'session: field and transform edits undo, merge while dragging, and mark the project unsaved'() {
        const { s, cube, uuid } = await opened();
        s.setField(uuid, 'Mesh', 'color', '#00ff00');
        assert.equal(cube.userData.components.Mesh.color, '#00ff00');
        assert.ok(s.dirty.get());
        s.setTransform(uuid, 'position', [1, 2, 3]);
        s.setTransform(uuid, 'position', [4, 5, 6]); // a drag: one step
        assert.deepEqual(cube.position.toArray(), [4, 5, 6]);
        s.undo();
        assert.deepEqual(cube.position.toArray(), [0, 0.75, 0]);
        s.undo();
        assert.equal(cube.userData.components.Mesh.color, '#ff4477');
        s.redo();
        assert.equal(cube.userData.components.Mesh.color, '#00ff00');
    },

    async 'session: adding, deleting, duplicating and moving entities undo'() {
        const { s, cube, uuid } = await opened();
        const added = s.addFromTemplate('sphere', [0, 2, 0]);
        assert.equal(s.selection.get(), added);
        assert.equal(s.entity(added)!.userData.components.Mesh.shape, 'sphere');
        s.undo();
        assert.equal(s.entity(added), undefined);
        assert.equal(s.selection.get(), null);
        s.redo();
        assert.ok(s.entity(added));

        s.reparent(added, uuid);
        assert.equal(s.world.parentOf(s.entity(added)!), cube);
        const copy = s.duplicate(uuid);
        assert.equal(s.entity(copy)!.name, 'Cube copy');
        assert.equal(s.world.childrenOf(s.entity(copy)!).length, 1); // the child came along
        assert.ok(s.world.childrenOf(s.entity(copy)!)[0].uuid !== added, 'the copy has new uuids');

        s.removeEntity(uuid);
        assert.equal(s.entity(uuid), undefined);
        assert.equal(s.entity(added), undefined);
        s.undo();
        assert.equal(s.world.parentOf(s.entity(added)!)!.uuid, uuid);
        s.undo(); // the duplicate
        s.undo(); // the reparent
        assert.equal(s.world.parentOf(s.entity(added)!), null);
    },

    async 'session: components add and remove, and removal undoes with its values'() {
        const { s, uuid } = await opened();
        s.setField(uuid, 'Mesh', 'roughness', 0.1);
        s.history.seal();
        s.removeComponent(uuid, 'Mesh');
        assert.equal(s.entity(uuid)!.userData.components.Mesh, undefined);
        s.undo();
        assert.equal(s.entity(uuid)!.userData.components.Mesh.roughness, 0.1);
        assert.ok(s.runtime.isRunning(s.entity(uuid)!, 'Mesh'));
        s.addComponent(uuid, 'Light', { kind: 'point' });
        assert.equal(s.entity(uuid)!.userData.components.Light.kind, 'point');
        s.undo();
        assert.equal(s.entity(uuid)!.userData.components.Light, undefined);
    },

    async 'session: stop puts the game back and keeps the edits made while playing'() {
        const { s, uuid } = await opened();
        s.setField(uuid, 'Mesh', 'color', '#111111');
        s.history.seal();
        s.play();
        s.runtime.update(0.1);
        s.runtime.update(0.1);
        assert.equal(s.entity(uuid)!.position.y, 2.75); // Rise moved it while playing

        s.setField(uuid, 'Mesh', 'roughness', 0.9); // an edit while playing
        const sphere = s.addFromTemplate('sphere');
        s.undo(); // ...and one taken back again
        s.undo(); // undoes an edit from before play
        assert.ok(!s.entity(sphere));
        s.addFromTemplate('cube');

        s.stop();
        const cube = s.entity(uuid)!;
        assert.equal(cube.position.y, 0.75); // the game went back
        assert.equal(cube.userData.components.Mesh.roughness, 0.4); // the undone edit stays undone
        assert.equal(cube.userData.components.Mesh.color, '#111111');
        assert.equal(s.world.findByName('Cube').length, 2); // the cube added while playing is kept
        assert.ok(!s.entity(sphere));
        assert.ok(s.dirty.get());
        assert.ok(s.runtime.isRunning(cube, 'Rise') && !s.runtime.animates(cube, 'Rise'));
    },

    async 'scripts: new, edit (a broken edit keeps the last good version), save, delete'() {
        const store = project();
        (store as any).kind = 'browser'; // so it can be saved
        const s = new EditorSession();
        await s.open(store);
        const cube = s.world.findByName('Cube')[0];

        // names are checked
        assert.ok(s.checkScriptName('9x'));
        assert.ok(s.checkScriptName('Spin'), 'taken by a script');
        assert.ok(s.checkScriptName('Mesh'), 'taken by a built-in');
        assert.equal(s.checkScriptName('Wobble'), null);

        await s.newScript('Wobble', `export const fields = { amount: { type: 'number', default: 1 } };
            export function update(entity, self) { entity.position.x += self.amount; }`);
        assert.ok(s.dirty.get());
        assert.deepEqual(s.scripts(), ['Spin', 'Rise', 'Wobble']);
        s.addComponent(cube.uuid, 'Wobble', { amount: 2 });
        s.runtime.update(0.1);
        assert.equal(cube.position.x, 2);

        // an edit that compiles: new fields, the old value kept
        assert.equal(await s.editScript('Wobble', `export const fields = { amount: { type: 'number', default: 1 }, extra: { type: 'boolean', default: true } };
            export function update(entity, self) { entity.position.x += self.amount * 10; }`), null);
        assert.deepEqual({ ...cube.userData.components.Wobble }, { amount: 2, extra: true, animate: true });
        s.runtime.update(0.1);
        assert.equal(cube.position.x, 22);

        // a broken edit: reported, the last good version keeps running, the draft is what's saved
        const broken = 'export const fields = {';
        const error = await s.editScript('Wobble', broken);
        assert.ok(error && /Wobble/.test(error.message));
        assert.deepEqual(s.scriptErrors.get().map((e) => e.component), ['Wobble']);
        s.runtime.update(0.1);
        assert.equal(cube.position.x, 42);
        assert.equal(await s.scriptSource('Wobble'), broken);

        await s.save();
        assert.ok(!s.dirty.get());
        assert.equal(store.files['components/Wobble.js'], broken);
        assert.ok(JSON.parse(store.files['project.json']).components.some((c: any) => c.name === 'Wobble'));

        // fixing it clears the error
        await s.editScript('Wobble', 'export function update() {}');
        assert.deepEqual(s.scriptErrors.get(), []);

        // delete: no longer listed or running; the components stay as saved
        s.deleteScript('Wobble');
        assert.deepEqual(s.scripts(), ['Spin', 'Rise']);
        assert.equal(s.runtime.kind('Wobble'), undefined);
        assert.ok('Wobble' in cube.userData.components);
        await s.save();
        assert.ok(!JSON.parse(store.files['project.json']).components.some((c: any) => c.name === 'Wobble'));

        // reopening: a script that doesn't compile can still be read, to fix it
        store.files['components/Spin.js'] = 'export const = ';
        await s.open(store);
        assert.equal(await s.scriptSource('Spin'), 'export const = ');
    },

    async 'session: undoing back to the saved state is saved again; settings changes count'() {
        const { s, uuid } = await opened();
        s.setField(uuid, 'Mesh', 'color', '#123456');
        assert.ok(s.dirty.get());
        s.undo();
        assert.ok(!s.dirty.get(), 'back where it was opened');
        s.redo();
        assert.ok(s.dirty.get());

        const target = memoryStore({}, 'Saved');
        (target as any).kind = 'browser';
        await s.saveTo(target, 'Saved');
        assert.ok(!s.dirty.get());
        s.setField(uuid, 'Mesh', 'color', '#222222'); // a quick edit after saving doesn't merge into the saved one
        s.undo();
        assert.ok(!s.dirty.get(), 'back to the save');
        s.undo();
        assert.ok(s.dirty.get(), 'before the save');
        s.redo();

        s.updateProject((d) => ({ ...d, settings: { ...d.settings, background: '#010203' } }));
        assert.ok(s.dirty.get());
        assert.equal('#' + (s.world.root as any).background.getHexString(), '#010203');
        await s.save();
        assert.ok(!s.dirty.get());
        assert.equal(JSON.parse(target.files['project.json']).settings.background, '#010203');
    },

    async 'session: save writes the project; a memory-only project needs saving somewhere'() {
        const { s, uuid } = await opened();
        s.setField(uuid, 'Mesh', 'color', '#123456');
        let refused = false;
        try { await s.save(); } catch { refused = true; }
        assert.ok(refused);

        const target = memoryStore({}, 'Elsewhere');
        (target as any).kind = 'browser';
        await s.saveTo(target, 'Elsewhere');
        assert.ok(!s.dirty.get());
        assert.deepEqual(Object.keys(target.files).sort(), ['components/Rise.js', 'components/Spin.js', 'project.json', 'scenes/main.scene.json']);
        assert.equal(JSON.parse(target.files['project.json']).name, 'Elsewhere');
        assert.ok(target.files['scenes/main.scene.json'].includes('#123456'));

        s.setField(uuid, 'Mesh', 'color', '#654321');
        await s.save();
        assert.ok(target.files['scenes/main.scene.json'].includes('#654321'));

        s.play();
        refused = false;
        try { await s.save(); } catch { refused = true; }
        assert.ok(refused, 'no saving while playing');
        s.stop();

        // reopening finds what was saved
        const again = new EditorSession();
        await again.open(target);
        assert.equal(again.world.findByName('Cube')[0].userData.components.Mesh.color, '#654321');
    },
};
