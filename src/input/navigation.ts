import { Signal } from '../signal';
import { type Binding, type ScrollDevice, motion, mouse, pinch, scroll, touchDrag } from './bindings';
import { Input } from './input';
import { InputManager } from './input-manager';
import type { WheelMode } from './wheel';

/**
 * How a view is moved with the mouse and trackpad: the settings a {@link ViewNavigation} reads,
 * and the Controls panel edits. Plain JSON, to keep in localStorage.
 *
 * @category Input
 */
export interface NavigationSettings {
    /**
     * What scrolling does: `'mouse'` zooms, `'trackpad'` orbits with two fingers (Shift: pans)
     * and zooms with a pinch, `'auto'` tells them apart by itself.
     */
    device: WheelMode,
    /** which mouse button orbits when dragged; the other one (middle) pans with `'right'` */
    orbitButton: 'middle' | 'right',
    /** multiplies orbiting, default 1 */
    orbitSpeed: number,
    /** multiplies panning, default 1 */
    panSpeed: number,
    /** multiplies zooming, default 1 */
    zoomSpeed: number,
    /** scrolling down zooms in, not out */
    invertZoom: boolean,
    /** dragging up orbits down, not up */
    invertOrbitY: boolean,
}

/**
 * The settings a view starts with: auto, the middle button orbits (as in Blender), normal speed.
 *
 * @category Input
 */
export const DEFAULT_NAVIGATION: Readonly<NavigationSettings> = {
    device: 'auto', orbitButton: 'middle', orbitSpeed: 1, panSpeed: 1, zoomSpeed: 1, invertZoom: false, invertOrbitY: false,
};

/**
 * Settings read back from storage: anything missing or wrong is the default.
 *
 * @category Input
 */
export function navigationSettings(saved: unknown): NavigationSettings {
    const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<NavigationSettings>;
    const d = DEFAULT_NAVIGATION;
    const speed = (v: unknown, fallback: number) => (typeof v === 'number' && v >= 0.1 && v <= 5 ? v : fallback);
    return {
        device: s.device === 'mouse' || s.device === 'trackpad' || s.device === 'auto' ? s.device : d.device,
        orbitButton: s.orbitButton === 'right' ? 'right' : 'middle',
        orbitSpeed: speed(s.orbitSpeed, d.orbitSpeed),
        panSpeed: speed(s.panSpeed, d.panSpeed),
        zoomSpeed: speed(s.zoomSpeed, d.zoomSpeed),
        invertZoom: s.invertZoom === true,
        invertOrbitY: s.invertOrbitY === true,
    };
}

/**
 * What a view can do; {@link ViewNavigation} calls these.
 *
 * @category Input
 */
export interface NavigationTarget {
    /** turn around the target by a screen delta, px; without it (a 2D view), orbiting pans */
    orbit?(dx: number, dy: number): void,
    /** move the view by a screen delta, px: the world follows the pointer */
    pan(dx: number, dy: number): void,
    /** zoom by `factor` (above 1: closer) about `x, y`, px from the element's top-left */
    zoom(factor: number, x: number, y: number): void,
    /** look around while the right button is held (only when the middle button orbits) */
    look?(dx: number, dy: number): void,
}

/**
 * The view moves, by what does them, for {@link navigationBindings}.
 *
 * @category Input
 */
export type NavigationAction = 'orbit' | 'pan' | 'zoom' | 'zoomDrag' | 'look';

/**
 * The bindings for each way of moving a view, by the settings: what {@link ViewNavigation} binds,
 * and what the Controls panel lists. A view without `orbit` gets its orbiting bindings as panning.
 *
 * @category Input
 */
export function navigationBindings(settings: NavigationSettings, features: { orbit?: boolean, look?: boolean } = {}): Record<NavigationAction, Binding[]> {
    const orbit = features.orbit ?? true;
    const right = settings.orbitButton === 'right';
    const button = right ? 'right' : 'middle';

    const orbiting: Binding[] = [motion(button), motion('left', { alt: true }), scroll('trackpad', undefined, -1)];
    const panning: Binding[] = [
        motion(button, { shift: true }), motion('left', { alt: true, shift: true }), scroll('trackpad', { shift: true }, -1), touchDrag(2),
        ...(right ? [motion('middle')] : []),
    ];

    return {
        orbit: orbit ? orbiting : [],
        pan: orbit ? panning : [...orbiting, ...panning],
        zoom: [scroll('mouse'), pinch()],
        zoomDrag: [motion(button, { ctrl: true })],
        look: orbit && features.look && !right ? [motion('right')] : [],
    };
}

/**
 * Options for {@link ViewNavigation}.
 *
 * @category Input
 */
export interface ViewNavigationOptions {
    /** the settings, live (changes rebind at once); default {@link DEFAULT_NAVIGATION} */
    settings?: Signal<NavigationSettings>,
    /** while this says true, nothing moves the view (a running tool that uses the wheel) */
    paused?: () => boolean,
    /** told when looking around starts (the right button goes down) and ends */
    onLook?: (looking: boolean) => void,
}

/**
 * Orbits, pans and zooms a view with the mouse, a trackpad and touch, by {@link NavigationSettings}:
 * its own {@link InputManager} on the view's element, with the bindings from
 * {@link navigationBindings}. Clicks are left to the view.
 *
 * ```ts
 * const nav = new ViewNavigation(canvas, {
 *     orbit: (dx, dy) => camera.rotate(dx, dy),
 *     pan: (dx, dy) => camera.pan(dx, dy),
 *     zoom: (f, x, y) => camera.zoomAt(x, y, f),
 * }, { settings });
 * ```
 *
 * @category Input
 */
export class ViewNavigation {
    /** the manager it reads input with */
    readonly input: InputManager;
    /** what the last scroll came from, for the Controls panel's note */
    readonly scrollDevice = new Signal<ScrollDevice>('mouse');
    /** the settings it follows */
    readonly settings: Signal<NavigationSettings>;

    private readonly source: Input;
    private readonly off: (() => void)[] = [];

    constructor(readonly element: HTMLElement | EventTarget, readonly target: NavigationTarget, options: ViewNavigationOptions = {}) {
        this.settings = options.settings ?? new Signal<NavigationSettings>({ ...DEFAULT_NAVIGATION });
        this.source = new Input(element);
        this.input = new InputManager({ input: this.source, updateOnInput: true, defaults: false, preventContextMenu: false });
        this.input.onScrollDeviceChange.subscribe((d) => this.scrollDevice.set(d));

        const paused = options.paused ?? (() => false);
        const s = () => this.settings.get();
        const on = (action: string, run: (e: { delta: { x: number, y: number }, scale: number, x: number, y: number }) => void) =>
            this.off.push(this.input.onAction(action, 'moved', (e) => { if (!paused()) run(e); }));

        on('orbit', (e) => target.orbit?.(e.delta.x * s().orbitSpeed, e.delta.y * s().orbitSpeed * (s().invertOrbitY ? -1 : 1)));
        on('pan', (e) => target.pan(e.delta.x * s().panSpeed, e.delta.y * s().panSpeed));
        on('zoom', (e) => {
            const k = s().zoomSpeed * (s().invertZoom ? -1 : 1);
            const factor = Math.pow(e.scale, Math.abs(s().zoomSpeed)) * Math.exp(-e.delta.y * 0.0015 * k);
            if (factor !== 1) target.zoom(factor, e.x, e.y);
        });
        on('zoomDrag', (e) => {
            const r = (element as Element).getBoundingClientRect?.();
            target.zoom(Math.exp(-e.delta.y * 0.01 * s().zoomSpeed), (r?.width ?? 0) / 2, (r?.height ?? 0) / 2);
        });
        on('look', (e) => target.look?.(e.delta.x, e.delta.y));
        if (options.onLook) {
            this.off.push(this.input.onAction('looking', 'pressed', () => options.onLook!(true)));
            this.off.push(this.input.onAction('looking', 'released', () => options.onLook!(false)));
        }

        const bind = (settings: NavigationSettings) => {
            this.input.wheelMode = settings.device;
            const bindings = navigationBindings(settings, { orbit: !!target.orbit, look: !!target.look });
            this.input.actions.clear();
            for (const [name, list] of Object.entries(bindings)) this.input.actions.add(name, list);
            this.input.actions.add('looking', bindings.look.length ? [mouse('right')] : []);
        };
        this.off.push(this.settings.subscribe(bind));
    }

    /** Stops listening. */
    dispose(): void {
        for (const off of this.off) off();
        this.input.dispose();
        this.source.dispose();
    }
}
