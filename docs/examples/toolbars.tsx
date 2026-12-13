import { Signal } from "@n3rdw1z4rd/core";
import { ActionBar, ActionButton, Menu, Select, StatusBar, toast } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const playing = new Signal(false);
    const paused = new Signal(false);
    const message = new Signal<string | { text: string; error?: boolean } | null>("Ready");
    const recent = ["castle.vox", "tree.vox", "boat.vox"];

    el.append(
        <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
            <Menu label="File" items={() => [
                { label: "New…", shortcut: "Alt+N", onSelect: () => message.set("New document") },
                { label: "Recent", items: () => recent.map((r) => ({ label: r, onSelect: () => message.set(`Opened ${r}`) })) },
                { label: "Export", items: [{ label: ".vox", onSelect: () => toast("Exported .vox") }, { label: ".obj", disabled: true }] },
                "separator",
                { note: "3 recent files" },
            ]} />
            <Select placeholder="Examples" options={[{ value: "pendulum", label: "Pendulum" }, { value: "tower", label: "Tower" }]}
                onPick={(v) => message.set(`Loaded ${v}`)} />
        </div>,
        <ActionBar label="playback">
            <ActionButton label="play / stop" icon={Signal.computed(() => (playing.get() ? "stop" : "play"))} active={playing}
                onClick={() => { playing.set(!playing.get()); paused.set(false); }} />
            <ActionButton label="pause" icon={Signal.computed(() => (paused.get() ? "play" : "pause"))}
                hidden={Signal.computed(() => !playing.get())} onClick={() => paused.set(!paused.get())} />
            <ActionButton label="restart" icon="restart" onClick={() => message.set({ text: "Nothing to restart", error: true })} />
            <ActionButton label="fit" icon="fit" onClick={() => message.set("Framed")} />
        </ActionBar>,
        <div style={{ marginTop: "16px" }}>
            <StatusBar inline message={message} hint="Arrow keys move along the bar">
                {Signal.computed(() => (playing.get() ? (paused.get() ? "paused" : "playing") : "stopped"))}
            </StatusBar>
        </div>,
    );
};
