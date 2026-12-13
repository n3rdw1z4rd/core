import { Signal } from '../../signal';
import { Row } from './Row';
import { COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, RADIUS_SM } from './tokens';

/**
 * A number input bound to a Signal. Commits on Enter or blur, kept within `min` and `max`; a value
 * that isn't a number puts the old one back. Carries `min`, `max` and `step`, so
 * scrubNumbers() (scroll and drag on number fields) works on it.
 *
 * From apparatus's NumberField (also ng; particles has an older copy).
 */
export const NumberField = ({ label, signal, min, max, step = 1, width = '6em' }: {
    label: string,
    signal: Signal<number>,
    min?: number,
    max?: number,
    step?: number,
    width?: string,
}) => {
    const commit = (input: HTMLInputElement) => {
        let value = parseFloat(input.value);

        if (Number.isFinite(value)) {
            if (min !== undefined) value = Math.max(min, value);
            if (max !== undefined) value = Math.min(max, value);
            signal.set(value);
        }

        input.value = String(signal.get());
    };

    const input = (
        <input
            type="number"
            inputMode="decimal"
            step={String(step)}
            value={Signal.computed(() => String(signal.get()))}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            onChange={(e: Event) => commit(e.target as HTMLInputElement)}
            style={{
                width,
                color: COLOR_FG,
                background: COLOR_BG_ELEVATED,
                border: `1px solid ${COLOR_BORDER}`,
                borderRadius: RADIUS_SM,
            }}
        />
    ) as HTMLInputElement;

    if (min !== undefined) input.min = String(min);
    if (max !== undefined) input.max = String(max);

    return <Row label={label}>{input}</Row>;
};
