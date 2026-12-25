// An app's keyboard shortcuts as commands on an InputManager's contexts: each with a name to
// show, default keys the user can change, and what it runs. The keys are actions' bindings, so
// the manager routes them (contexts, areas, modifiers); the keymap adds the names, the
// rebinding, and saving.
import { Signal } from '../signal';
import { type Binding, type KeyBinding, bindingLabel, bindingsEqual, shortcut } from './bindings';
import type { ActionEvent, InputContext } from './input-context';
import type { InputManager } from './input-manager';

/**
 * One command of a {@link Keymap}.
 *
 * @category Input
 */
export interface KeymapCommand {
    /** its action's name in its context, unique in the keymap (e.g. `edit.extrude`) */
    readonly id: string,
    /** what it does, as a list shows it */
    readonly label: string,
    /** the heading it's listed under (e.g. "Edit mode") */
    readonly group: string,
    /** the context its keys work in */
    readonly context: InputContext,
    /** the keys it starts with */
    readonly defaults: readonly Binding[],
}

/**
 * Options for {@link Keymap.add}.
 *
 * @category Input
 */
export interface KeymapAddOptions {
    /** the heading it's listed under; default the context's name */
    group?: string,
    /** runs again while the keys are held (undo, redo); default false */
    repeat?: boolean,
}

/**
 * The saved form of a {@link Keymap}'s changes ({@link Keymap.toJSON}): the keys of each command
 * the user changed, by id.
 *
 * @category Input
 */
export type KeymapJSON = Record<string, Binding[]>;

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);

/**
 * An app's keyboard shortcuts: commands, each in an {@link InputContext} of one
 * {@link InputManager}, with default keys the user can change ({@link Keymap.capture}) and that
 * are kept as JSON ({@link Keymap.toJSON}). Menus can show {@link Keymap.label}, and smoke-ui's
 * `KeysPanel` lists and rebinds them.
 *
 *     const input = new InputManager({ updateOnInput: true, defaults: false });
 *     const edit = input.addContext('edit', { when: () => editing });
 *     const keys = new Keymap(input, JSON.parse(localStorage.getItem('keys') ?? '{}'));
 *     keys.add(input.main, 'undo', 'Undo', [shortcut('KeyZ', { mod: true })], undo, { group: 'General', repeat: true });
 *     keys.add(edit, 'edit.extrude', 'Extrude', [shortcut('KeyE')], extrude, { group: 'Edit mode' });
 *     keys.changed.subscribe(() => localStorage.setItem('keys', JSON.stringify(keys.toJSON())));
 *
 * Two commands clash when they share a key and could run at the same time: in the same context,
 * or one of them in the manager's main context and neither going first (see {@link Keymap.conflicts}).
 *
 * @category Input
 */
export class Keymap {
    /** bumped on every change of keys */
    readonly changed = new Signal(0);
    private readonly _commands = new Map<string, KeymapCommand>();
    private readonly _offs: (() => void)[] = [];
    private _saved: KeymapJSON;

    /** `saved`: changes from {@link Keymap.toJSON}, applied to commands as they are added */
    constructor(readonly manager: InputManager, saved: unknown = {}) {
        this._saved = Keymap._read(saved);
    }

    /** the commands, in the order added */
    get commands(): KeymapCommand[] { return [...this._commands.values()]; }

    /** the headings, in the order first used */
    get groups(): string[] { return [...new Set(this.commands.map((c) => c.group))]; }

    /** the command with this id */
    command(id: string): KeymapCommand | undefined { return this._commands.get(id); }

    /** Adds a command to `context`, with its default keys (or the saved ones); `run` is called as they're pressed. */
    add(context: InputContext, id: string, label: string, defaults: Binding[], run: (event: ActionEvent) => void, options: KeymapAddOptions = {}): KeymapCommand {
        if (this._commands.has(id)) throw new Error(`Keymap: "${id}" is already added`);
        const command: KeymapCommand = { id, label, group: options.group ?? context.name, context, defaults: defaults.map((b) => ({ ...b })) };
        this._commands.set(id, command);
        context.actions.add(id, this._saved[id] ?? defaults, options.repeat ? { repeat: true } : {});
        this._offs.push(context.onAction(id, 'pressed', run));
        return command;
    }

    /** a command's keys now */
    bindings(id: string): Binding[] {
        const command = this._need(id);
        return [...command.context.actions.get(id)!.bindings];
    }

    /** A command's keys as text, for menus: the first one (`'Ctrl+Z'`, `'⌘Z'` on a Mac); '' if it has none. */
    label(id: string): string {
        const first = this.bindings(id)[0];
        return first ? this.bindingLabel(first) : '';
    }

    /** a binding as text, by the manager's platform and keyboard layout */
    bindingLabel(binding: Binding): string {
        return bindingLabel(binding, this.manager.keyLabels, { mac: this.manager.mac });
    }

    /** Sets a command's keys. */
    set(id: string, bindings: Binding[]): void {
        const command = this._need(id);
        const action = command.context.actions.get(id)!;
        command.context.actions.add(id, bindings, action.repeat ? { repeat: action.repeat } : {});
        this._bump();
    }

    /** whether a command's keys differ from its defaults */
    isChanged(id: string): boolean {
        const now = this.bindings(id), defaults = this._need(id).defaults;
        return now.length !== defaults.length || now.some((b, i) => !bindingsEqual(b, defaults[i]));
    }

    /** Puts one command's keys back to its defaults, or every command's. */
    reset(id?: string): void {
        for (const command of id ? [this._need(id)] : this.commands) {
            const action = command.context.actions.get(command.id)!;
            command.context.actions.add(command.id, command.defaults.map((b) => ({ ...b })), action.repeat ? { repeat: action.repeat } : {});
        }
        this._bump();
    }

    /**
     * The other commands that `binding` would clash with, for `id`: those with the same key that
     * could run alongside it, in the same context, or one of the two in the manager's main
     * context with neither going first (an area, or a higher priority, takes the key on purpose).
     */
    conflicts(id: string, binding: Binding): KeymapCommand[] {
        const command = this._need(id);
        const main = this.manager.main;
        const level = (c: InputContext) => (c.element ? 1 : 0) * 1e6 + c.priority;
        return this.commands.filter((other) => other.id !== id
            && (other.context === command.context
                || ((other.context === main || command.context === main) && level(other.context) === level(command.context)))
            && this.bindings(other.id).some((b) => bindingsEqual(b, binding)));
    }

    /**
     * Waits for the user to press a key (with any modifiers) and gives it to a command: in place
     * of its `index`th key, or added if `index` is left out or past the end. Esc cancels. Resolves
     * with the key, or null if cancelled.
     */
    async capture(id: string, index?: number): Promise<KeyBinding | null> {
        this._need(id);
        const got = await this.manager.captureBinding({ modifiers: true, types: ['key'] });
        if (!got || got.type !== 'key' || MODIFIER_CODES.has(got.code)) return null;

        const m = got.modifiers ?? {};
        const binding = shortcut(got.code, { mod: this.manager.mac ? !!m.meta : !!m.ctrl, shift: !!m.shift, alt: !!m.alt });
        const list = this.bindings(id);
        if (index !== undefined && index < list.length) list[index] = binding; else list.push(binding);
        this.set(id, list.filter((b, i) => list.findIndex((x) => bindingsEqual(x, b)) === i));
        return binding;
    }

    /** Takes a command's `index`th key away. */
    remove(id: string, index: number): void {
        const list = this.bindings(id);
        list.splice(index, 1);
        this.set(id, list);
    }

    /** the changed commands' keys, to save */
    toJSON(): KeymapJSON {
        const out: KeymapJSON = {};
        // (kept: saved changes for commands this app hasn't added, e.g. another version's)
        for (const [id, bindings] of Object.entries(this._saved)) if (!this._commands.has(id)) out[id] = bindings;
        for (const command of this.commands) if (this.isChanged(command.id)) out[command.id] = this.bindings(command.id);
        return out;
    }

    /** Puts back keys from {@link Keymap.toJSON}; commands it leaves out get their defaults. */
    load(saved: unknown): void {
        this._saved = Keymap._read(saved);
        for (const command of this.commands) {
            const action = command.context.actions.get(command.id)!;
            command.context.actions.add(command.id, this._saved[command.id] ?? command.defaults.map((b) => ({ ...b })), action.repeat ? { repeat: action.repeat } : {});
        }
        this._bump();
    }

    /** Stops running the commands (their actions stay in the contexts). */
    dispose(): void {
        for (const off of this._offs.splice(0)) off();
    }

    private _need(id: string): KeymapCommand {
        const command = this._commands.get(id);
        if (!command) throw new Error(`Keymap: no command "${id}"`);
        return command;
    }

    private _bump(): void {
        // (saved changes stay as they now are, for toJSON)
        for (const command of this.commands) {
            if (this.isChanged(command.id)) this._saved[command.id] = this.bindings(command.id);
            else delete this._saved[command.id];
        }
        this.changed.set(this.changed.get() + 1);
    }

    /** keeps only well-formed key bindings, so a damaged save can't break the app */
    private static _read(saved: unknown): KeymapJSON {
        const out: KeymapJSON = {};
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out;
        for (const [id, list] of Object.entries(saved as Record<string, unknown>)) {
            if (!Array.isArray(list)) continue;
            out[id] = list.filter((b): b is Binding => !!b && typeof b === 'object' && (b as Binding).type === 'key' && typeof (b as KeyBinding).code === 'string');
        }
        return out;
    }
}
