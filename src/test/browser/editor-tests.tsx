// The editor, mounted in a real page: selection, the inspector, the gizmo's undoable moves,
// play and stop, and picking in the viewport.
import { assert, type TestSuite } from '../assert';
import { captureBinding, createEditor, loadPrefs, memoryStore, openSettings, type Editor } from '../../editor';
import { newProject, physicsOf } from '../../engine';

async function mount(): Promise<{ editor: Editor; host: HTMLElement; done: () => void }> {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
    document.body.append(host);
    // (given as the project to open at start, so the editor doesn't open its last one, or the
    // sample, after the test has begun)
    const store = memoryStore(newProject('Test'), 'Test');
    const editor = createEditor(host, { project: store });
    editor.viewport.stop(); // tests step frames themselves
    for (let i = 0; i < 500 && editor.session.project.get()?.store !== store; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(editor.session.project.get()?.store === store, 'the test project opened');
    return { editor, host, done: () => { editor.dispose(); host.remove(); } };
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

export const editorTests: TestSuite = {
    async 'editor: opens a project, lists it, and the inspector edits a selected entity'() {
        const { editor, host, done } = await mount();
        try {
            const s = editor.session;
            assert.ok(!host.querySelector('.editor-start'), 'no start screen');
            await frame();
            await frame();
            const rows = [...host.querySelectorAll('.editor-hierarchy [role=treeitem]')].map((r) => r.textContent ?? '');
            assert.ok(rows.some((t) => t.includes('Cube')), `the hierarchy lists the cube: ${rows.join(' | ')}`);

            const inspector = host.querySelector('.editor-inspector')!;
            assert.equal(inspector.classList.contains('editor-inspector-open'), false);
            const cube = s.world.findByName('Cube')[0];
            s.selection.set(cube.uuid);
            assert.ok(inspector.classList.contains('editor-inspector-open'), 'the inspector opens on select');
            assert.equal((inspector.querySelector('.editor-name') as HTMLInputElement).value, 'Cube');

            // position x, through its input: one undoable edit
            const x = inspector.querySelector<HTMLInputElement>('input[type=number]')!;
            x.value = '2';
            x.dispatchEvent(new Event('change', { bubbles: true }));
            x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            assert.equal(cube.position.x, 2);
            assert.equal(s.dirty.get(), true);
            s.undo();
            assert.equal(cube.position.x, 0);

            // a component's vector field (Mesh size): the axis edited changes, the others stay
            const size = [...inspector.querySelectorAll('.editor-vec3')].find((g) => g.querySelector('.editor-field-title')?.textContent === 'Size')!;
            const sx = size.querySelector<HTMLInputElement>('input[type=number]')!;
            sx.value = '2';
            sx.dispatchEvent(new Event('change', { bubbles: true }));
            assert.deepEqual(cube.userData.components.Mesh.size, { x: 2, y: 1, z: 1 });
            await frame();
            assert.equal(sx.value, '2');
            s.undo();
            assert.deepEqual(cube.userData.components.Mesh.size, { x: 1, y: 1, z: 1 });

            // a live value shows in its field after a frame
            cube.position.y = 3;
            await frame();
            await frame();
            const y = inspector.querySelectorAll<HTMLInputElement>('input[type=number]')[1];
            assert.equal(Number(y.value), 3);

            // Spin's Animate switch: on by default, and an undoable field edit
            const animate = inspector.querySelector<HTMLElement>('.editor-animate [role=switch]');
            assert.ok(animate, 'Spin has an Animate switch');
            assert.equal(animate!.getAttribute('aria-checked'), 'true');
            animate!.click();
            assert.equal(cube.userData.components.Spin.animate, false);
            assert.ok(!s.runtime.animates(cube, 'Spin'));
            s.undo();
            assert.equal(cube.userData.components.Spin.animate, true);
            // Mesh has no updates, so no switch
            assert.equal(inspector.querySelectorAll('.editor-animate').length, 1);

            // closing the inspector keeps the selection; a click on the selected entity reopens it
            inspector.querySelector<HTMLButtonElement>('button[title^="Close"]')!.click();
            assert.equal(inspector.classList.contains('editor-inspector-open'), false);
            assert.equal(s.selection.get(), cube.uuid);
            (editor.viewport as any).onSelectAgain(cube.uuid);
            assert.ok(inspector.classList.contains('editor-inspector-open'));
            // Esc closes it first, then deselects
            const esc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            esc();
            assert.equal(inspector.classList.contains('editor-inspector-open'), false);
            assert.equal(s.selection.get(), cube.uuid);
            esc();
            assert.equal(s.selection.get(), null);
            s.selection.set(cube.uuid);
            assert.ok(inspector.classList.contains('editor-inspector-open'), 'a new selection opens it again');

            // add and remove a component, through the session; the inspector rebuilds
            const sections = () => inspector.querySelectorAll('details').length;
            const before = sections();
            s.removeComponent(cube.uuid, 'Spin');
            assert.equal(sections(), before - 1);
            s.undo();
            assert.equal(sections(), before);
        } finally {
            done();
        }
    },

    async 'editor: a gizmo drag is one undoable move, and play/stop keeps edits but not the game'() {
        const { editor, done } = await mount();
        try {
            const s = editor.session;
            const cube = s.world.findByName('Cube')[0];
            s.selection.set(cube.uuid);
            const steps = s.history.version.get();

            // what the gizmo does: moves the object while dragging, then commits on release
            const gizmo = (editor.viewport as any).gizmo;
            gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
            cube.position.x = 1;
            cube.position.x = 1.5;
            gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
            assert.equal(cube.position.x, 1.5);
            assert.equal(s.history.version.get(), steps + 1);
            s.undo();
            assert.equal(cube.position.x, 0);

            s.play();
            editor.viewport.step(0.5);
            const floor = s.world.findByName('Floor')[0];
            s.setTransform(floor.uuid, 'position', [0, -1, 0]); // an edit while playing
            s.stop();
            assert.equal(s.mode.get(), 'edit');
            assert.ok(s.world.findByName('Floor')[0].position.y === -1, 'the edit made while playing is kept');
            assert.equal(s.dirty.get(), true);
        } finally {
            done();
        }
    },

    async 'physics: in play a body falls onto a collider and rests; stop puts it back'() {
        const { editor, done } = await mount();
        try {
            const s = editor.session;
            const floor = s.world.findByName('Floor')[0];
            const cube = s.world.findByName('Cube')[0];
            s.addComponent(floor.uuid, 'Collider', { size: { x: 12, y: 1, z: 12 }, center: { x: 0, y: -0.5, z: 0 } });
            s.setTransform(cube.uuid, 'position', [0, 3, 0]);
            s.addComponent(cube.uuid, 'RigidBody');
            s.addComponent(cube.uuid, 'Collider');
            const physics = physicsOf(s.runtime)!;
            await physics.load();
            editor.viewport.step(0.5);
            assert.equal(cube.position.y, 3); // nothing falls while editing

            s.play();
            for (let i = 0; i < 180; i++) editor.viewport.step(1 / 60);
            const playing = s.world.findByName('Cube')[0];
            assert.ok(Math.abs(playing.position.y - 0.5) < 0.03, `rests on the floor: y = ${playing.position.y}`);
            s.stop();
            assert.equal(s.world.findByName('Cube')[0].position.y, 3);
            assert.equal(physics.world, null);

            // the colliders are outlined
            const outlines = (editor.viewport as any).colliders;
            editor.viewport.step(0);
            assert.equal(outlines.size, 2);
            s.removeComponent(floor.uuid, 'Collider');
            editor.viewport.step(0);
            assert.equal(outlines.size, 1);
            // with 2D physics, the cube's outline is its square on the X–Y plane
            physics.configure({ ...physics.settings, dimension: '2d' });
            editor.viewport.step(0);
            const line = [...outlines.lines.values()][0].line;
            const zs = [...line.geometry.getAttribute('position').array].filter((_: number, i: number) => i % 3 === 2);
            assert.ok(zs.every((z: number) => z === 0), 'flat');
            assert.equal(line.geometry.getAttribute('position').count, 8); // four sides
            physics.configure({ ...physics.settings, dimension: '3d' });
        } finally {
            done();
        }
    },

    async 'editor: a click in the view selects what is under it'() {
        const { editor, host, done } = await mount();
        try {
            const v = editor.viewport;
            v.step(0);
            const cube = editor.session.world.findByName('Cube')[0];
            cube.updateMatrixWorld(true);
            const at = v.view.worldToScreen(cube.getWorldPosition(cube.position.clone()));
            const hit = v.pick(at.x, at.y);
            assert.equal(hit?.uuid, cube.uuid);

            // the sun has no shape: its marker picks it
            const sun = editor.session.world.findByName('Sun')[0];
            v.step(0);
            const sp = v.view.worldToScreen(sun.getWorldPosition(sun.position.clone()));
            if (sp.x > 0 && sp.y > 0 && sp.x < host.clientWidth && sp.y < host.clientHeight) {
                assert.equal(v.pick(sp.x, sp.y)?.uuid, sun.uuid);
            }
        } finally {
            done();
        }
    },

    async 'script editor: Code | Graph shows a script as a node graph, and graph edits become its code'() {
        // (the test page may have no localStorage: the view is then not remembered)
        const forget = () => { try { localStorage.removeItem('core-editor-script-view'); } catch { /* none */ } };
        forget();
        const { editor, host, done } = await mount();
        const until = async (what: string, ok: () => unknown) => {
            for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
            assert.ok(ok(), what);
        };
        try {
            const scripts = editor.scripts;
            await scripts.open('Spin');
            assert.equal(scripts.view.get(), 'code');
            await scripts.setView('graph');
            await until('the graph shows', () => host.querySelectorAll('.editor-graph .gnode').length > 0);
            assert.equal(host.querySelector<HTMLElement>('.editor-script-code')!.hidden, true);
            const titles = [...host.querySelectorAll('.editor-graph .gnode')].map((n) => n.querySelector('header, .gnode-head')?.textContent ?? n.textContent ?? '');
            assert.ok(titles.some((t) => t.includes('Number field')) && titles.filter((t) => t.includes('Change transform')).length === 3, titles.join(' | '));

            // the graph's keys only while it has the focus: A in the viewport doesn't open its node menu
            host.querySelector('.editor-canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
            assert.equal(document.querySelectorAll('.node-menu:not([hidden])').length, 0);

            // a change in the graph: Spin's speed defaults to 3, compiled and running
            const field = [...host.querySelectorAll('.editor-graph .gnode')].find((n) => n.textContent?.includes('Number field'))!;
            const input = field.querySelectorAll<HTMLInputElement>('input')[1];
            input.value = '3';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            scripts.flush();
            const s = editor.session;
            await until('the graph edit is compiled and running', () => /speed: \{ type: 'number', default: 3/.test(s.runtime.kind('Spin')?.source ?? ''));
            const source = await s.scriptSource('Spin');
            assert.ok(source.includes('/* @graph '), 'the graph is kept in the script');

            // the code view shows the code without the kept graph
            await scripts.setView('code');
            const shown = host.querySelector('.cm-content')!.textContent ?? '';
            assert.ok(shown.includes('default: 3') && !shown.includes('@graph'), shown);
        } finally {
            done();
            forget();
        }
    },

    async 'settings: project settings apply at once; editor settings are kept'() {
        const { editor, done } = await mount();
        const s = editor.session;
        let sheet: HTMLDialogElement | null = null;
        try {
            sheet = openSettings(s, editor.viewport, 'rendering');
            assert.ok(sheet.open);
            const bg = sheet.querySelector<HTMLInputElement>('[aria-label=Background]')!;
            bg.value = '#204060';
            bg.dispatchEvent(new Event('input', { bubbles: true }));
            assert.equal(s.project.get()!.doc.settings.background, '#204060');
            assert.equal('#' + (s.world.root as any).background.getHexString(), '#204060');
            assert.ok(s.dirty.get());

            // the input map: add an action, its bindings reach the game's input
            // physics: gravity, applied to the runtime's physics at once
            (sheet.querySelector('[role=tab]:nth-child(4)') as HTMLElement).click();
            const gyLabel = [...sheet.querySelectorAll('span')].find((x) => x.textContent === 'Gravity Y')!;
            const gy = gyLabel.parentElement!.querySelector('input')!;
            gy.value = '-3';
            gy.dispatchEvent(new Event('input', { bubbles: true }));
            gy.dispatchEvent(new Event('change', { bubbles: true }));
            assert.equal(s.project.get()!.doc.settings.physics.gravity.y, -3);
            assert.equal(physicsOf(s.runtime)!.settings.gravity.y, -3);
            // 3D or 2D: 2D hides gravity's Z, and the runtime's physics is 2D at once
            const zRow = [...sheet.querySelectorAll('span')].find((x) => x.textContent === 'Gravity Z')!.parentElement!;
            assert.equal(zRow.closest('[hidden]'), null);
            const dim = sheet.querySelector<HTMLSelectElement>('select[aria-label=Physics]')!;
            dim.value = '2d';
            dim.dispatchEvent(new Event('change', { bubbles: true }));
            assert.equal(s.project.get()!.doc.settings.physics.dimension, '2d');
            assert.equal(s.project.get()!.doc.settings.physics.gravity.y, -3); // kept
            assert.equal(physicsOf(s.runtime)!.dimension, '2d');
            assert.ok(zRow.closest('[hidden]'), 'no Z in 2D');

            (sheet.querySelector('[role=tab]:nth-child(5)') as HTMLElement).click();
            const add = [...sheet.querySelectorAll('button')].find((b) => b.textContent === '+ Add action')!;
            add.click();
            const names = Object.keys(s.project.get()!.doc.settings.input);
            assert.ok(names.includes('action1'), names.join());

            // editor settings: saved for next time (where the page may keep any: not the headless
            // runner's blank page)
            let storage = true;
            try { localStorage.setItem('probe', '1'); } catch { storage = false; }
            editor.viewport.flySpeed.set(12.5);
            await new Promise((r) => setTimeout(r, 300));
            if (storage) assert.equal(loadPrefs().flySpeed, 12.5);
            else assert.equal(loadPrefs().flySpeed, 6); // the defaults, and no error
        } finally {
            sheet?.close();
            editor.viewport.flySpeed.set(6);
            await new Promise((r) => setTimeout(r, 300));
            done();
        }
    },

    async 'settings: capturing a binding takes the next key, and Escape cancels'() {
        const key = (code: string, type = 'keydown') => window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
        let pending = captureBinding();
        await new Promise((r) => setTimeout(r, 20));
        key('KeyJ');
        key('KeyJ', 'keyup');
        assert.deepEqual(await pending, { type: 'key', code: 'KeyJ' });

        pending = captureBinding();
        await new Promise((r) => setTimeout(r, 20));
        key('Escape');
        key('Escape', 'keyup');
        assert.equal(await pending, null);
    },

    async 'editor: the version is at the left of the status bar'() {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;inset:0;width:1000px;height:640px';
        document.body.append(host);
        const editor = createEditor(host, { project: memoryStore(newProject('Version'), 'Version'), version: '9.9.9 · abc1234' });
        editor.viewport.stop();
        try {
            const first = host.querySelector('.editor-status')!.firstElementChild!;
            assert.equal(first.textContent, '9.9.9 · abc1234');
        } finally {
            editor.dispose();
            host.remove();
        }
        const { host: plain, done } = await mount();
        try {
            assert.equal(plain.querySelector('.editor-status-version'), null);
        } finally {
            done();
        }
    },
};

