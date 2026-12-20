import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, type TestSuite } from './assert';
import { exportGame, GAME_GLOBAL, physicsDimension, usesPhysics } from '../engine/export';
import { newProject } from '../engine/project';
import { EditorSession } from '../editor/session';
import { memoryStore } from '../editor/store';
import { zip } from '../editor/zip';

export const exportTests: TestSuite = {
    'export: a game is index.html, player.js and game.js, which holds the project'() {
        const files = newProject('My "Game" <1>');
        const out = exportGame(files, { player: '/* player */' });
        assert.deepEqual(Object.keys(out).sort(), ['game.js', 'index.html', 'player.js']);
        assert.equal(out['player.js'], '/* player */');
        assert.ok(out['index.html'].includes('<title>My &#34;Game&#34; &#60;1&#62;</title>'), 'the title is escaped');
        assert.ok(out['index.html'].indexOf('game.js') < out['index.html'].indexOf('player.js'), 'game.js loads first');
        assert.ok(!/type="module"/.test(out['index.html']), 'classic scripts, so it runs from disk');
        const scope: Record<string, unknown> = {};
        new Function('globalThis', out['game.js'])(scope);
        assert.deepEqual(scope[GAME_GLOBAL], files);

        let threw = false;
        try { exportGame({}, { player: '' }); } catch { threw = true; }
        assert.ok(threw, 'no project.json: refused');
    },

    'export: a game with bodies or colliders gets physics.js, loaded before the player; one without, not'() {
        const files = newProject('Physics');
        assert.ok(!usesPhysics(files), 'the new project has no physics');
        const without = exportGame(files, { player: '/* player */', physics: '/* rapier */' });
        assert.ok(!('physics.js' in without) && !without['index.html'].includes('physics.js'), 'left out');

        const scene = Object.keys(files).find((p) => p.endsWith('.scene.json'))!;
        const doc = JSON.parse(files[scene]);
        doc.entities[0].components.RigidBody = { type: 'dynamic' };
        const withBody = { ...files, [scene]: JSON.stringify(doc, null, 2) };
        assert.ok(usesPhysics(withBody), 'a body in a scene');
        assert.ok(usesPhysics({ ...files, 'prefabs/Crate.prefab.json': '{"entities":[{"components":{"Collider":{}}}]}' }), 'a collider in a prefab');
        const out = exportGame(withBody, { player: '/* player */', physics: '/* rapier */' });
        assert.equal(out['physics.js'], '/* rapier */');
        const html = out['index.html'];
        assert.ok(html.indexOf('physics.js') > html.indexOf('game.js') && html.indexOf('physics.js') < html.indexOf('player.js'), 'physics.js loads before player.js');
        // no physics script given: the game is still exported (the player will say what's missing)
        assert.ok(!('physics.js' in exportGame(withBody, { player: '' })), 'nothing to ship');
    },

    'export: which Rapier a game needs: 3D, unless its physics is 2D'() {
        const files = newProject('Flat');
        assert.equal(physicsDimension(files), '3d');
        const doc = JSON.parse(files['project.json']);
        doc.settings.physics.dimension = '2d';
        assert.equal(physicsDimension({ ...files, 'project.json': JSON.stringify(doc) }), '2d');
        assert.equal(physicsDimension({ 'project.json': '{ not json' }), '3d');
        assert.equal(physicsDimension({ 'project.json': '{}' }), '3d');
    },

    'export: zip writes an archive unzip reads back'() {
        const files = { 'index.html': '<p>hé</p>', 'sub/a.txt': 'x'.repeat(1000), 'bin.dat': new Uint8Array([0, 1, 2, 255]) };
        const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
        try {
            const path = join(dir, 'a.zip');
            writeFileSync(path, zip(files));
            // python's zipfile checks the CRCs and sizes
            const listed = execFileSync('python3', ['-c', `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
print(json.dumps({n: list(z.read(n)) for n in z.namelist()}))`, path]).toString();
            const back = JSON.parse(listed) as Record<string, number[]>;
            assert.deepEqual(Object.keys(back), Object.keys(files));
            assert.equal(new TextDecoder().decode(new Uint8Array(back['index.html'])), '<p>hé</p>');
            assert.equal(back['sub/a.txt'].length, 1000);
            assert.deepEqual(back['bin.dat'], [0, 1, 2, 255]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },

    async 'export: the session packs the project as it is, unsaved edits and scripts included'() {
        const s = new EditorSession();
        await s.open(memoryStore(newProject('Packed'), 'Packed'));
        const cube = s.world.findByName('Cube')[0];
        s.setTransform(cube.uuid, 'position', [3, 0, 0]);
        await s.newScript('Extra', 'export function update() {}');
        const files = await s.projectFiles();
        assert.deepEqual(Object.keys(files).sort(), ['components/Extra.js', 'components/Spin.js', 'project.json', 'scenes/main.scene.json']);
        const saved = JSON.parse(files['scenes/main.scene.json']).entities.find((e: any) => e.name === 'Cube');
        assert.deepEqual(saved.position, [3, 0, 0]);
        assert.ok(JSON.parse(files['project.json']).components.some((c: any) => c.name === 'Extra'));

        // in play mode: the scene as it was when play began
        s.play();
        s.world.findByName('Cube')[0].position.x = 99;
        const during = JSON.parse((await s.projectFiles())['scenes/main.scene.json']).entities.find((e: any) => e.name === 'Cube');
        assert.equal(during.position[0], 3);
        s.stop();
    },
};
