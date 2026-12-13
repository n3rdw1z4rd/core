import { Signal } from "@n3rdw1z4rd/core";
import { Choices, Panel, setTheme, Slider, Toggle } from "@n3rdw1z4rd/core/smoke-ui/components";

const accents = { pink: "#ff4477", green: "#22cc88", blue: "#4a9eff" } as const;

export default (el: HTMLElement) => {
    const accent = new Signal<keyof typeof accents>("pink");
    const level = new Signal(0.6);
    const on = new Signal(true);

    // scoped to this example: the rest of the page keeps its theme
    const stop = accent.subscribe((name) => setTheme({ accent: accents[name] }, el));

    el.append(
        <Panel title="themed">
            <Choices label="accent" signal={accent} options={[
                { value: "pink", label: "pink" }, { value: "green", label: "green" }, { value: "blue", label: "blue" },
            ]} />
            <Slider label="level" signal={level} min={0} max={1} step={0.01} format={(v) => v.toFixed(2)} />
            <Toggle label="on" signal={on} />
        </Panel>,
    );
    return stop;
};
