import { Signal } from '../../signal';
import { Row } from './Row';
import { ensureTheme } from './theme';
import { COLOR_ACCENT, COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, RADIUS_SM, SPACING_SM } from './tokens';

export interface ChoiceOption<T> {
    value: T,
    label: string,
    title?: string,
}

/**
 * A segmented control: one button per option, the current one lit. A `radiogroup` whose buttons
 * update in place (no re-render); arrow keys, Home and End move the choice.
 *
 * Built in voxel-crawler (Choices), voxel-editor (Choice), homepage (Seg) and voxel-slasher
 * (MoveToggle); this takes the radio pattern from MoveToggle and the options array from Seg.
 */
export const Choices = <T,>({ label, signal, options }: {
    /** shown as a row label; leave out for the buttons alone */
    label?: string,
    signal: Signal<T>,
    options: ChoiceOption<NoInfer<T>>[],
}) => {
    ensureTheme();

    const buttons = options.map((option) => (
        <button
            type="button"
            role="radio"
            aria-checked={Signal.computed(() => String(signal.get() === option.value))}
            tabindex={Signal.computed(() => (signal.get() === option.value ? '0' : '-1'))}
            title={option.title ?? option.label}
            onClick={() => signal.set(option.value)}
            style={{
                padding: `0 ${SPACING_SM}`,
                border: 'none',
                borderRadius: RADIUS_SM,
                cursor: 'pointer',
                color: Signal.computed(() => (signal.get() === option.value ? COLOR_BG : COLOR_FG)),
                background: Signal.computed(() => (signal.get() === option.value ? COLOR_ACCENT : COLOR_BG_ELEVATED)),
            }}
        >{option.label}</button>
    ) as HTMLButtonElement);

    const onKeyDown = (e: KeyboardEvent) => {
        const current = options.findIndex((o) => o.value === signal.get());
        const last = options.length - 1;
        const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(current + 1, last)
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(current - 1, 0)
            : e.key === 'Home' ? 0
            : e.key === 'End' ? last
            : -1;
        if (next < 0) return;
        e.preventDefault();
        signal.set(options[next].value);
        buttons[next].focus();
    };

    const group = (
        <div
            role="radiogroup"
            aria-label={label ?? ''}
            onKeyDown={onKeyDown}
            style={{ display: 'inline-flex', gap: '1px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS_SM }}
        >{buttons}</div>
    );

    return label ? <Row label={label}>{group}</Row> : group;
};
