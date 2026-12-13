import { Signal } from "@n3rdw1z4rd/core";
import { Button, Meter, Panel, Vec3Group } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const hp = new Signal(72);
    const [w, h, d] = [new Signal(16), new Signal(16), new Signal(8)];

    el.append(
        <Panel title="meters and vectors">
            <Meter label="health" value={hp} min={0} max={100} text={Signal.computed(() => `${hp.get()} / 100`)}
                color={Signal.computed(() => (hp.get() < 30 ? "var(--smoke-danger)" : "var(--smoke-success)"))} />
            <Meter value={Signal.computed(() => hp.get() / 100)} thin />
            <div style={{ display: "flex", gap: "6px", margin: "8px 0 12px" }}>
                <Button onClick={() => hp.set(Math.max(0, hp.get() - 15))}>hit</Button>
                <Button onClick={() => hp.set(Math.min(100, hp.get() + 15))}>heal</Button>
            </div>
            <Vec3Group title="size" x={w} y={h} z={d} fields step={1} min={1} max={256} />
        </Panel>,
    );
};
