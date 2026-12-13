/**
 * A {@link Signal} subscriber: called with the new value.
 *
 * @category Events & Timing
 */
export type Subscriber<T> = (value: T) => void;

// The Signals read while a ComputedSignal runs its calculation: Signal.get() adds itself here, so
// a ComputedSignal finds what it depends on without being told. Null when nothing is tracking.
let activeTracker: Set<Signal<any>> | null = null;

/** Runs `fn`, returning every Signal it read (nested tracking restores the outer tracker). */
function track(fn: () => void): Set<Signal<any>> {
    const deps = new Set<Signal<any>>();
    const previous = activeTracker;
    activeTracker = deps;

    try {
        fn();
    } finally {
        activeTracker = previous;
    }

    return deps;
}

/**
 * A value holder that notifies subscribers when the value changes (compared with `Object.is`).
 * Subscribers are called immediately with the current value when they subscribe.
 *
 * ```ts
 * const health = new Signal(100);
 * const unsubscribe = health.subscribe(value => console.log(value)); // logs 100
 *
 * health.set(80);  // logs 80
 * health.set(80);  // unchanged: nothing logged
 * unsubscribe();
 * ```
 *
 * The JSX runtime (`jsxImportSource: "@n3rdw1z4rd/core"`) binds a Signal passed as a child, a
 * prop or a style value to the DOM, and keeps it up to date.
 *
 * @category Events & Timing
 */
export class Signal<T> {
    private value: T;
    private readonly subscribers = new Set<Subscriber<T>>();

    constructor(initialValue: T) {
        this.value = initialValue;
    }

    /**
     * A read-only Signal whose value is `calc()`, recalculated whenever a Signal that `calc` read
     * changes. Dependencies are found on every run, so a branch in `calc` stays correct.
     *
     * ```ts
     * const w = new Signal(2), h = new Signal(3);
     * const area = Signal.computed(() => w.get() * h.get()); // 6
     * w.set(4);                                               // area is now 12
     * area.dispose();                                         // stop following w and h
     * ```
     */
    static computed<T>(calc: () => T): ComputedSignal<T> {
        return new ComputedSignal(calc);
    }

    /** Returns the current value. */
    get(): T {
        if (activeTracker) activeTracker.add(this);

        return this.value;
    }

    /** Sets the value and notifies subscribers; does nothing if it is the same (`Object.is`). */
    set(value: T): void {
        if (Object.is(this.value, value)) return;

        this.value = value;

        for (const subscriber of [...this.subscribers]) {
            subscriber(value);
        }
    }

    /** Adds a subscriber and calls it right away with the current value; returns a function that removes it. */
    subscribe(subscriber: Subscriber<T>): () => void {
        this.subscribers.add(subscriber);

        subscriber(this.value); // immediately notify

        return () => this.subscribers.delete(subscriber);
    }
}

/**
 * A read-only {@link Signal} computed from other Signals: made by {@link Signal.computed}.
 * Calling `set` on one throws; call `dispose` when it is no longer needed, so it stops following
 * the Signals it reads.
 *
 * @category Events & Timing
 */
export class ComputedSignal<T> extends Signal<T> {
    private unsubscribers: (() => void)[] = [];
    private disposed = false;

    /** Prefer {@link Signal.computed}. */
    constructor(private readonly calc: () => T) {
        super(undefined as T);
        this.recompute();
    }

    /** A ComputedSignal's value comes from its calculation: setting it throws. */
    override set(_value: never): never {
        throw new Error('ComputedSignal is read-only: its value comes from its calculation');
    }

    /** Stops following the Signals it reads; its value stays as it was. */
    dispose(): void {
        this.disposed = true;
        this.unsubscribe();
    }

    private unsubscribe(): void {
        for (const unsubscribe of this.unsubscribers) unsubscribe();
        this.unsubscribers = [];
    }

    private recompute(): void {
        if (this.disposed) return;

        this.unsubscribe();

        let value!: T;
        const deps = track(() => {
            value = this.calc();
        });

        for (const dep of deps) {
            let initial = true; // subscribe() calls back at once with the current value: skip that

            this.unsubscribers.push(dep.subscribe(() => {
                if (initial) {
                    initial = false;
                    return;
                }

                this.recompute();
            }));
        }

        super.set(value);
    }
}
