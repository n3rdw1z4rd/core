// The engine's player, in a real page with WebGL.
import { assert, type TestSuite } from '../assert';
import { createPlayer, memorySource, newProject } from '../../engine';

const host = () => {
    const el = document.createElement('div');
    el.style.cssText = 'width:320px;height:200px';
    document.body.append(el);
    return el;
};

export const engineTests: TestSuite = {
    async 'player: loads a project, draws it through its camera, and steps it'() {
        const el = host();
        const player = await createPlayer(el, memorySource(newProject('Test')), { autostart: false, input: false });
        try {
            assert.equal(player.canvas.parentElement, el);
            assert.equal(player.runtime.mode, 'play');
            player.step(1 / 60);
            assert.equal(player.camera().name, 'Camera'); // the scene's camera, not the fallback
            assert.equal(player.renderer.domElement.width, 320 * player.renderer.getPixelRatio());

            const cube = player.runtime.world.findByName('Cube')[0];
            const before = cube.rotation.y;
            player.step(0.5);
            assert.ok(cube.rotation.y > before, 'Spin turned the cube');

            // something was drawn: the cube's pink in the middle of the frame
            const gl = player.renderer.getContext();
            const px = new Uint8Array(4);
            player.step(0);
            gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            assert.ok(px[0] > px[2] && px[0] > 80, `expected the pink cube at the centre, got rgb(${px[0]}, ${px[1]}, ${px[2]})`);
        } finally {
            player.dispose();
            el.remove();
        }
        assert.equal(el.querySelector('canvas'), null);
    },

    async 'player: the loop runs on requestAnimationFrame and stops'() {
        const el = host();
        const player = await createPlayer(el, memorySource(newProject('Loop')), { input: false, mode: 'edit' });
        try {
            assert.ok(player.running);
            const frame = player.runtime.frame;
            await new Promise((r) => setTimeout(r, 200));
            assert.ok(player.runtime.frame > frame, 'frames advanced');
            player.stop();
            const stopped = player.runtime.frame;
            await new Promise((r) => setTimeout(r, 100));
            assert.equal(player.runtime.frame, stopped);
        } finally {
            player.dispose();
            el.remove();
        }
    },
};
