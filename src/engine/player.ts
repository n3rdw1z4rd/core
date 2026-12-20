import { PCFSoftShadowMap, PerspectiveCamera, WebGLRenderer, type OrthographicCamera } from 'three';
import { InputActionMap } from '../input/input-action-map';
import { activeCamera, defineBuiltins } from './builtins';
import type { RunMode } from './kinds';
import { physicsOf } from './physics';
import { loadProject, type LoadedProject, type ProjectSource } from './project';
import { Runtime } from './runtime';

/** @category Engine */
export interface PlayerOptions {
    /** `'play'` (default) runs the game; `'edit'` skips the per-frame hooks of components whose `animate` is off, as the editor does */
    mode?: RunMode;
    /** a scene other than the project's start scene */
    scene?: string;
    /** start the loop at once; default true */
    autostart?: boolean;
    /** read keyboard, mouse and gamepads for the project's input actions; default true */
    input?: boolean;
}

/**
 * A project running in a page: the runtime, the renderer, the loop.
 *
 * @category Engine
 */
export interface Player {
    readonly runtime: Runtime;
    readonly renderer: WebGLRenderer;
    readonly project: LoadedProject;
    readonly canvas: HTMLCanvasElement;
    /** whether the loop is running */
    readonly running: boolean;
    /** starts the loop (requestAnimationFrame) */
    start(): void;
    /** stops the loop; the game freezes where it is */
    stop(): void;
    /** advances one frame by `dt` seconds and renders it, with the loop stopped (tests, stepping) */
    step(dt?: number): void;
    /** the camera the last frame was drawn with */
    camera(): PerspectiveCamera | OrthographicCamera;
    /** stops, removes the canvas, frees the renderer */
    dispose(): void;
}

/**
 * Runs a project in `container`: makes a canvas that fills it, a runtime with the built-in
 * components, loads the project, and draws it through its primary camera (a default camera if
 * the scene has none). An exported game is a page that calls this.
 *
 * ```ts
 * const player = await createPlayer(document.body, fetchSource('./game/'));
 * ```
 *
 * @category Engine
 */
export async function createPlayer(container: HTMLElement, source: ProjectSource, options: PlayerOptions = {}): Promise<Player> {
    const runtime = new Runtime({ input: options.input === false ? null : new InputActionMap({ defaults: false }) });
    defineBuiltins(runtime);
    const project = await loadProject(runtime, source, { scene: options.scene });
    for (const e of project.errors) console.error(`[engine] ${e.message}`);
    for (const m of project.missing) console.error(`[engine] ${m.path}: ${m.message}`);
    // physics from the first frame: load Rapier now, if the scene has bodies or colliders
    const physics = physicsOf(runtime);
    if (physics?.needed()) await physics.load();

    const renderer = new WebGLRenderer({ antialias: true });
    const settings = project.doc.settings;
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, settings.maxPixelRatio ?? 2));
    renderer.shadowMap.enabled = settings.shadows;
    renderer.shadowMap.type = PCFSoftShadowMap;
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.tabIndex = 0; // focusable, for keys
    container.appendChild(canvas);

    const fallback = new PerspectiveCamera(50, 1, 0.1, 1000);
    fallback.position.set(0, 3, 8);
    fallback.lookAt(0, 0, 0);
    let current: PerspectiveCamera | OrthographicCamera = fallback;

    let width = 0;
    let height = 0;
    const resize = () => {
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        if (w === width && h === height) return;
        width = w;
        height = h;
        renderer.setSize(w, h, false);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(container);
    resize();

    runtime.setMode(options.mode ?? 'play');

    const render = () => {
        const aspect = width / height;
        current = activeCamera(runtime, aspect) ?? fallback;
        if (current === fallback) {
            fallback.aspect = aspect;
            fallback.updateProjectionMatrix();
        }
        renderer.render(runtime.world.root, current);
    };

    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
        frame = requestAnimationFrame(loop);
        const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
        last = now;
        resize();
        runtime.update(dt);
        render();
    };

    const player: Player = {
        runtime,
        renderer,
        project,
        canvas,
        get running() {
            return frame !== 0;
        },
        start() {
            if (frame) return;
            last = 0;
            frame = requestAnimationFrame(loop);
        },
        stop() {
            cancelAnimationFrame(frame);
            frame = 0;
        },
        step(dt = 1 / 60) {
            resize();
            runtime.update(dt);
            render();
        },
        camera: () => current,
        dispose() {
            player.stop();
            observer?.disconnect();
            runtime.dispose();
            runtime.input?.dispose();
            renderer.dispose();
            canvas.remove();
        },
    };

    if (options.autostart !== false) player.start();
    return player;
}
