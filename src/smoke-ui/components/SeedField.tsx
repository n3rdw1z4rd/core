import { Signal } from '../../signal';
import { Row } from './Row';
import { COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, RADIUS_SM, SPACING_XS } from './tokens';
import { Button } from './Button';

/** largest seed the field hands out when randomizing */
const MAX_SEED = 2 ** 31 - 1;

/**
 * A whole-number seed field (commits on Enter or blur; anything else puts the old seed back), with
 * a button that picks a new random seed.
 *
 * From apparatus's SeedInput (also ng and particles), which was wired to its app store; this one
 * takes the Signal.
 */
export const SeedField = ({ signal, label = 'seed' }: { signal: Signal<number>, label?: string }) => {
    const commit = (input: HTMLInputElement) => {
        const value = parseInt(input.value, 10);
        if (Number.isFinite(value) && value >= 0) signal.set(value);
        input.value = String(signal.get());
    };

    return (
        <Row label={label}>
            <span style={{ display: 'flex', gap: SPACING_XS }}>
                <input
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="go"
                    value={Signal.computed(() => String(signal.get()))}
                    title="Enter to apply"
                    onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    onChange={(e: Event) => commit(e.target as HTMLInputElement)}
                    style={{
                        width: '7em',
                        color: COLOR_FG,
                        background: COLOR_BG_ELEVATED,
                        border: `1px solid ${COLOR_BORDER}`,
                        borderRadius: RADIUS_SM,
                    }}
                />
                <Button title="random seed" onClick={() => signal.set(Math.floor(Math.random() * MAX_SEED))}>🎲</Button>
            </span>
        </Row>
    );
};
