import { Signal } from '../../signal';
import { type Binding, type ScrollDevice, bindingLabel } from '../../input/bindings';
import { DEFAULT_NAVIGATION, type NavigationSettings, navigationBindings } from '../../input/navigation';
import { Checkbox } from './Checkbox';
import { Choices } from './Choices';
import { Slider } from './Slider';
import { injectStyle } from './style';
import { COLOR_BORDER, COLOR_FG_MUTED, FONT_SIZE_SM, SPACING_MD, SPACING_SM, SPACING_XS } from './tokens';

const CSS = `
.smoke-controls { display: flex; flex-direction: column; gap: ${SPACING_MD}; }
.smoke-controls h3 { margin: 0 0 ${SPACING_XS}; font-size: ${FONT_SIZE_SM}; font-weight: 600; color: ${COLOR_FG_MUTED}; text-transform: uppercase; letter-spacing: 0.04em; }
.smoke-controls-note { margin: ${SPACING_XS} 0 0; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG_MUTED}; }
.smoke-controls table { width: 100%; border-collapse: collapse; }
.smoke-controls td { padding: ${SPACING_XS} ${SPACING_SM} ${SPACING_XS} 0; vertical-align: top; border-bottom: 1px solid ${COLOR_BORDER}; }
.smoke-controls tr:last-child td { border-bottom: none; }
.smoke-controls td:first-child { white-space: nowrap; width: 7.5em; }
.smoke-controls-how { display: flex; flex-wrap: wrap; gap: ${SPACING_XS} ${SPACING_SM}; }
.smoke-controls-how kbd { font: inherit; padding: 0 ${SPACING_XS}; border: 1px solid ${COLOR_BORDER}; border-radius: 3px; white-space: nowrap; }
.smoke-controls-hint { color: ${COLOR_FG_MUTED}; white-space: nowrap; }
.smoke-controls-speed .smoke-row > span:first-child { min-width: 4em; }
.smoke-controls-foot { display: flex; justify-content: flex-end; }
`;

/**
 * Props for {@link ControlsPanel}.
 *
 * @category UI
 */
export interface ControlsPanelProps {
    /** the settings to show and change (a `ViewNavigation`'s, or several views' shared) */
    settings: Signal<NavigationSettings>,
    /** what the last scroll came from, for Auto's note (e.g. a `ViewNavigation`'s `scrollDevice`) */
    detected?: Signal<ScrollDevice>,
    /** the view orbits (a 3D view); false lists panning and zooming only. Default true. */
    orbit?: boolean,
    /** the right button looks around; the text says how to fly, if it can (e.g. 'WASD to fly') */
    look?: boolean | string,
    /** keyboard shortcuts to list: [keys, what they do] */
    keys?: [string, string][],
}

/** the ways of moving the view that work with this device setting */
function rows(settings: NavigationSettings, props: ControlsPanelProps): [string, string[], string?][] {
    const b = navigationBindings(settings, { orbit: props.orbit ?? true, look: !!props.look });
    const device = settings.device;
    const shown = (binding: Binding) => {
        if (binding.type === 'touchDrag') return false;
        if (device === 'mouse') return !(binding.type === 'scroll' && binding.device === 'trackpad') && binding.type !== 'pinch' && !(binding.type === 'motion' && binding.modifiers?.alt);
        if (device === 'trackpad') return !(binding.type === 'scroll' && binding.device === 'mouse') && !(binding.type === 'motion' && binding.button !== 'left');
        return true;
    };
    const labels = (list: Binding[]) => list.filter(shown).map((x) => bindingLabel(x));
    const out: [string, string[], string?][] = [];
    if (props.orbit ?? true) out.push(['Orbit', labels(b.orbit)]);
    out.push(['Pan', labels(b.pan)]);
    out.push(['Zoom', [...labels(b.zoom), ...labels(b.zoomDrag)]]);
    if (b.look.length && device !== 'trackpad') out.push(['Look around', labels(b.look), typeof props.look === 'string' ? props.look : undefined]);
    return out.filter(([, how]) => how.length);
}

/** a signal for one field of the settings, both ways */
function field<K extends keyof NavigationSettings>(settings: Signal<NavigationSettings>, key: K): Signal<NavigationSettings[K]> {
    const f = new Signal(settings.get()[key]);
    settings.subscribe((s) => f.set(s[key]));
    f.subscribe((v) => { if (settings.get()[key] !== v) settings.set({ ...settings.get(), [key]: v }); });
    return f;
}

/**
 * How the view is moved, for a Settings or Preferences window: which device is in use (and so
 * what scrolling does), a list of what moves the view with that choice, which mouse button
 * orbits, speeds, inverts, the app's keys, and a reset. The list follows the choices, so it only
 * shows what works now.
 *
 * ```tsx
 * <Sheet title="Preferences" open={open}>
 *     <ControlsPanel settings={settings} detected={nav.scrollDevice} look="WASD to fly" />
 * </Sheet>
 * ```
 *
 * @category UI
 */
export const ControlsPanel = (props: ControlsPanelProps) => {
    injectStyle('smoke-controls', CSS);
    const { settings } = props;

    const device = field(settings, 'device');
    const button = field(settings, 'orbitButton');
    const note = Signal.computed(() => {
        if (device.get() === 'mouse') return 'Scrolling zooms.';
        if (device.get() === 'trackpad') return 'Two fingers orbit, Shift + two fingers pan, a pinch zooms.';
        const seen = props.detected?.get();
        return `Tells a mouse wheel from a trackpad by itself${seen ? `: the last scroll was a ${seen === 'trackpad' ? 'trackpad' : 'mouse wheel'}` : ''}.`;
    });

    const table = document.createElement('table');
    table.setAttribute('aria-label', 'Moving the view');
    settings.subscribe((s) => {
        table.replaceChildren(...rows(s, props).map(([what, how, hint]) => (
            <tr><td>{what}</td><td><span className="smoke-controls-how">{[...how.map((h) => <kbd>{h}</kbd>), ...(hint ? [<span className="smoke-controls-hint">{hint}</span>] : [])]}</span></td></tr>
        ) as HTMLElement));
    });

    const orbitRow = (
        <div className="smoke-controls-orbit" style={{ display: Signal.computed(() => (device.get() === 'trackpad' || props.orbit === false ? 'none' : 'block')) }}>
            <Choices label="Orbit with" signal={button} options={[
                { value: 'middle', label: 'Middle button', title: 'Middle drag orbits, Shift + middle drag pans (as in Blender)' },
                { value: 'right', label: 'Right button', title: 'Right drag orbits, middle drag pans' },
            ]} />
        </div>
    );

    const speed = (v: number) => `${v.toFixed(2).replace(/\.?0+$/, '')}×`;

    return (
        <div className="smoke-controls">
            <section>
                <Choices label="I'm using" signal={device} options={[
                    { value: 'mouse', label: 'Mouse', title: 'Scrolling zooms (a mouse wheel)' },
                    { value: 'trackpad', label: 'Trackpad', title: 'Two fingers orbit, Shift + two fingers pan, a pinch zooms' },
                    { value: 'auto', label: 'Auto', title: 'Tell a mouse wheel from a trackpad by itself' },
                ]} />
                <p className="smoke-controls-note">{note}</p>
            </section>
            <section>
                <h3>Moving the view</h3>
                {table}
            </section>
            {orbitRow}
            <section className="smoke-controls-speed">
                <h3>Speed</h3>
                {(props.orbit ?? true) ? <Slider label="Orbit" signal={field(settings, 'orbitSpeed')} min={0.25} max={3} step={0.05} format={speed} /> : null}
                <Slider label="Pan" signal={field(settings, 'panSpeed')} min={0.25} max={3} step={0.05} format={speed} />
                <Slider label="Zoom" signal={field(settings, 'zoomSpeed')} min={0.25} max={3} step={0.05} format={speed} />
            </section>
            <section>
                <h3>Invert</h3>
                <Checkbox label="Zoom direction" signal={field(settings, 'invertZoom')} />
                {(props.orbit ?? true) ? <Checkbox label="Up and down when orbiting" signal={field(settings, 'invertOrbitY')} /> : null}
            </section>
            {props.keys?.length ? (
                <section>
                    <h3>Keys</h3>
                    <table aria-label="Keys">{props.keys.map(([keys, what]) => <tr><td><kbd>{keys}</kbd></td><td>{what}</td></tr>)}</table>
                </section>
            ) : null}
            <div className="smoke-controls-foot">
                <button type="button" title="Puts every setting here back as it started" onClick={() => settings.set({ ...DEFAULT_NAVIGATION })}>Reset to defaults</button>
            </div>
        </div>
    );
};
