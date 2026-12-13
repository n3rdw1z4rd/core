import { Signal } from '../signal';

/**
 * One undoable edit. `apply` and `revert` must work from ids, not object references: after
 * play mode ends, the world is reloaded from its snapshot and the edits made while playing are
 * applied again to the new objects.
 *
 * @category Editor
 */
export interface Command {
    /** shown in the Undo / Redo tooltips, e.g. "Move Cube" */
    label: string;
    apply(): void;
    revert(): void;
    /**
     * Edits that come in quick succession (dragging a slider) can fold into one: return true if
     * `next` was merged into this one (this command now applies `next`'s end state).
     */
    merge?(next: Command): boolean;
}

/**
 * One recorded step: a command applied (pushed or redone), or undone.
 *
 * @category Editor
 */
export interface RecordedStep {
    command: Command;
    undo: boolean;
}

/**
 * The undo history: a list of commands and a position in it.
 *
 * @category Editor
 */
export class History {
    /** how long after an edit the next one may still merge into it, ms */
    mergeWindow = 600;
    /** the most commands kept */
    limit = 500;

    readonly canUndo = new Signal(false);
    readonly canRedo = new Signal(false);
    /** bumped on every change, for "unsaved" tracking */
    readonly version = new Signal(0);

    private readonly done: Command[] = [];
    private readonly undone: Command[] = [];
    private lastAt = 0;
    private sealed = true;
    private recording: RecordedStep[] | null = null;

    /** Applies a command and records it. */
    push(command: Command, now = Date.now()): void {
        command.apply();
        const last = this.done[this.done.length - 1];
        if (!this.sealed && last?.merge && now - this.lastAt < this.mergeWindow && last.merge(command)) {
            this.lastAt = now;
            this.changed();
            return;
        }
        this.done.push(command);
        if (this.done.length > this.limit) this.done.shift();
        this.undone.length = 0;
        this.recording?.push({ command, undo: false });
        this.lastAt = now;
        this.sealed = false;
        this.changed();
    }

    /** The next command won't merge into the last one (e.g. a slider drag ended). */
    seal(): void {
        this.sealed = true;
    }

    undo(): Command | undefined {
        const c = this.done.pop();
        if (!c) return undefined;
        c.revert();
        this.undone.push(c);
        this.recording?.push({ command: c, undo: true });
        this.sealed = true;
        this.changed();
        return c;
    }

    redo(): Command | undefined {
        const c = this.undone.pop();
        if (!c) return undefined;
        c.apply();
        this.done.push(c);
        this.recording?.push({ command: c, undo: false });
        this.sealed = true;
        this.changed();
        return c;
    }

    /** The last command applied: what Undo would undo. Compared to tell whether a document is back where it was saved. */
    get head(): Command | undefined {
        return this.done[this.done.length - 1];
    }

    /** The label of what Undo would undo. */
    get undoLabel(): string | undefined {
        return this.done[this.done.length - 1]?.label;
    }

    get redoLabel(): string | undefined {
        return this.undone[this.undone.length - 1]?.label;
    }

    /**
     * Starts recording what happens to the history (each apply, undo and redo, in order), until
     * {@link History.stopRecording}. Used for play mode: when play ends the world is put back as it
     * was, then the recording is replayed onto it, so the edits made while playing are kept.
     */
    startRecording(): void {
        this.sealed = true;
        this.recording = [];
    }

    /** Stops recording; returns what was recorded, oldest first. */
    stopRecording(): RecordedStep[] {
        const steps = this.recording ?? [];
        this.recording = null;
        this.sealed = true;
        return steps;
    }

    clear(): void {
        this.done.length = 0;
        this.undone.length = 0;
        this.sealed = true;
        this.changed();
    }

    private changed(): void {
        this.canUndo.set(this.done.length > 0);
        this.canRedo.set(this.undone.length > 0);
        this.version.set(this.version.get() + 1);
    }
}
