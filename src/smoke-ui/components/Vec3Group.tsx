import type { Signal } from "../../signal";
import { NumberField } from "./NumberField";
import { Slider } from "./Slider";
import { COLOR_FG_MUTED, SPACING_XS, SPACING_MD } from "./tokens";

/**
 * Three values under one title, x, y and z: sliders by default, or number fields (`fields`), for
 * sizes and positions where typing a value matters more than dragging (voxel-editor's
 * `SizeFields`). `min` and `max` are required for sliders and optional for fields.
 */
export const Vec3Group = ({
    title,
    x, y, z,
    min, max, step,
    fields,
}: {
    title: string;
    x: Signal<number>;
    y: Signal<number>;
    z: Signal<number>;
    step?: number;
} & (
    | { fields?: false; min: number; max: number }
    | { fields: true; min?: number; max?: number }
)) => {
    const axes: [string, Signal<number>][] = [["x", x], ["y", y], ["z", z]];
    return (
        <div style={{ marginBottom: SPACING_MD }}>
            <div style={{
                color: COLOR_FG_MUTED,
                marginBottom: SPACING_XS,
            }}>{title}</div>

            {axes.map(([label, signal]) => fields
                ? <NumberField label={label} signal={signal} min={min} max={max} step={step} />
                : <Slider label={label} signal={signal} min={min ?? 0} max={max ?? 1} step={step} />)}
        </div>
    );
};
