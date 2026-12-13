import { Signal } from "../../../signal";
import { fromSpec, validate, type DockSpec, type DockState } from "./windows";

/**
 * Where an app's dock windows are: their places, sizes, snaps and which are rolled up (a signal:
 * `state`), kept in this browser under `storageKey` (null: not kept). A kept layout that doesn't
 * fit the windows there are (one added or taken away since) gives way to the defaults.
 */
export class DockLayout {
    readonly state: Signal<DockState[]>;
    private readonly defaults: DockState[];
    private readonly storageKey: string | null;
    private saveTimer?: ReturnType<typeof setTimeout>;

    constructor(storageKey: string | null, defaults: DockSpec[]) {
        this.storageKey = storageKey;
        this.defaults = defaults.map(fromSpec);
        const ids = this.defaults.map((d) => d.id);
        if (new Set(ids).size !== ids.length) throw new Error("DockLayout: two windows with the same id");
        this.state = new Signal(this.load(ids) ?? this.defaults);
        this.state.subscribe(() => this.saveSoon());
        // (leaving before it's kept: keep it now)
        if (typeof window !== "undefined") window.addEventListener("pagehide", () => { if (this.saveTimer) this.save(); });
    }

    /** window `id`'s state */
    get(id: string): DockState | undefined {
        return this.state.get().find((d) => d.id === id);
    }

    /** Rolls window `id` up to its title bar, or down again. */
    toggle(id: string): void {
        this.state.set(this.state.get().map((d) => (d.id === id ? { ...d, collapsed: !d.collapsed } : d)));
    }

    /** Back to the app's own layout. */
    reset(): void {
        this.state.set(this.defaults.map((d) => ({ ...d })));
    }

    private load(ids: string[]): DockState[] | null {
        if (!this.storageKey) return null;
        try {
            return validate(JSON.parse(localStorage.getItem(this.storageKey) ?? "null"), ids);
        } catch {
            return null;
        }
    }

    /** (a drag changes the state at every move: kept a moment after it settles) */
    private saveSoon(): void {
        if (!this.storageKey) return;
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => this.save(), 150);
    }

    private save(): void {
        clearTimeout(this.saveTimer);
        this.saveTimer = undefined;
        if (!this.storageKey) return;
        try {
            localStorage.setItem(this.storageKey, JSON.stringify(this.state.get()));
        } catch { /* not kept */ }
    }
}
