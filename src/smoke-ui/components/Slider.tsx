import { Signal } from '../../signal';
import { Row } from './Row';
import { COLOR_ACCENT, COLOR_FG_MUTED, SPACING_SM } from './tokens';

/**
 * A range input bound to a number Signal, with a readout (`format`, default `String`). The range
 * stretches to fill its row, so the readout never gets clipped in a narrow panel.
 *
 * From proc-gen, after protolife's Slider (`format`), also built in crumbledeep and voxel-crawler.
 */
export const Slider = ({ label, signal, min, max, step = 1, format = String }: {
    label: string,
    signal: Signal<number>,
    min: number,
    max: number,
    step?: number,
    /** how the value is shown, e.g. `(v) => v.toFixed(2)` */
    format?: (value: number) => string,
}) => (
    <Row label={label}>
        <span style={{ display: 'flex', alignItems: 'center', gap: SPACING_SM, flex: '1', minWidth: '0', marginLeft: SPACING_SM }}>
            <input
                type="range"
                min={String(min)}
                max={String(max)}
                step={String(step)}
                value={signal}
                onInput={(e: Event) => signal.set(Number((e.target as HTMLInputElement).value))}
                style={{ accentColor: COLOR_ACCENT, flex: '1', minWidth: '0' }}
            />
            <span style={{ minWidth: '3.5em', textAlign: 'right', color: COLOR_FG_MUTED }}>
                {Signal.computed(() => format(signal.get()))}
            </span>
        </span>
    </Row>
);
