import { Signal } from "@n3rdw1z4rd/core";
import {
    Button, Checkbox, Choices, NumberField, Panel, scrubNumbers, Section, SeedField, Slider, Stat, Toggle, visibleWhen,
} from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const seed = new Signal(1337);
    const size = new Signal(24);
    const roughness = new Signal(0.35);
    const shape = new Signal<"sphere" | "cube" | "torus">("sphere");
    const wireframe = new Signal(false);
    const advanced = new Signal(false);
    const octaves = new Signal(4);
    const busy = new Signal(false);
    const runs = new Signal(0);

    const generate = () => {
        busy.set(true);
        setTimeout(() => { runs.set(runs.get() + 1); busy.set(false); }, 600);
    };

    el.append(
        <Panel title="generator">
            <SeedField signal={seed} />
            <Choices label="shape" signal={shape} options={[
                { value: "sphere", label: "sphere" },
                { value: "cube", label: "cube" },
                { value: "torus", label: "torus", title: "a ring" },
            ]} />
            <Slider label="roughness" signal={roughness} min={0} max={1} step={0.01} format={(v) => v.toFixed(2)} />
            <NumberField label="size" signal={size} min={1} max={256} />
            <Toggle label="wireframe" signal={wireframe} />
            <Section title="advanced">
                <Checkbox label="show extra" signal={advanced} />
                <div style={{ display: visibleWhen(advanced) }}>
                    <Slider label="octaves" signal={octaves} min={1} max={8} />
                </div>
            </Section>
            <Stat label="runs" value={runs} />
            <Stat label="status" value={Signal.computed(() => (busy.get() ? "working…" : "idle"))} color="#7c7" />
            <Button primary disabled={busy} onClick={generate}>generate</Button>
        </Panel>,
    );

    return scrubNumbers(el); // scroll or drag on the number field; returns its cleanup
};
