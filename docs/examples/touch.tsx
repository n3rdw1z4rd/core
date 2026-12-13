import { Signal } from "@n3rdw1z4rd/core";
import { BottomSheet, PadButton, Stick } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const stick = new Signal("x 0.00 · y 0.00");
    const presses = new Signal(0);
    const sheet = new Signal(0.35);

    el.style.padding = "0"; // the bottom sheet fills its positioned container
    el.append(
        <div style={{ display: "flex", alignItems: "center", gap: "32px", padding: "24px" }}>
            <Stick label="move" onChange={(x, y) => stick.set(`x ${x.toFixed(2)} · y ${y.toFixed(2)}`)} />
            <PadButton label="A" repeat onPress={() => presses.set(presses.get() + 1)} />
            <div>
                <div>{stick}</div>
                <div>A: {presses}</div>
            </div>
        </div>,
        <BottomSheet label="inventory" fraction={sheet}>
            <p style={{ padding: "0 16px" }}>Drag the grip to make this sheet taller or shorter.</p>
        </BottomSheet>,
    );
};
