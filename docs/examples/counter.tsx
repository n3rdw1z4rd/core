import { Signal } from "@n3rdw1z4rd/core";

export default (el: HTMLElement) => {
    const count = new Signal(0);
    const label = Signal.computed(() => `Clicked ${count.get()} time${count.get() === 1 ? "" : "s"}`);
    const even = Signal.computed(() => (count.get() % 2 === 0 ? "#4caf50" : "#e0a030"));

    el.append(
        <div>
            <h3 style={{ color: even, margin: "0 0 12px" }}>{label}</h3>
            <button onClick={() => count.set(count.get() + 1)}>+1</button>{" "}
            <button onClick={() => count.set(0)}>reset</button>
        </div>,
    );
};
