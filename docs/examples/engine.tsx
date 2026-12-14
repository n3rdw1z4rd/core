import { createPlayer, memorySource, newProject, type Player } from "@n3rdw1z4rd/core/engine";

// Bounces the entity. Its component on the cube has "animate" off, so it waits for play mode.
const BOUNCE = `
export const fields = { height: { type: 'number', default: 1 }, speed: { type: 'number', default: 4 } };
export function start(entity, self) { self.base = entity.position.y; }
export function update(entity, self, ctx) {
    entity.position.y = self.base + Math.abs(Math.sin(ctx.time * self.speed)) * self.height;
}
export function stop(entity, self) { entity.position.y = self.base; }
`;

export default (el: HTMLElement) => {
    el.style.padding = "0";
    el.style.position = "relative";

    // a new project's files, plus the Bounce script on the cube
    const files = newProject("Demo");
    const project = JSON.parse(files["project.json"]);
    project.components.push({ name: "Bounce", file: "components/Bounce.js" });
    files["project.json"] = JSON.stringify(project);
    files["components/Bounce.js"] = BOUNCE;
    const scene = JSON.parse(files["scenes/main.scene.json"]);
    scene.entities.find((e: any) => e.name === "Cube").components.Bounce = { height: 1, speed: 4, animate: false };
    files["scenes/main.scene.json"] = JSON.stringify(scene);

    const button = document.createElement("button");
    button.style.cssText =
        "position:absolute;top:10px;left:10px;padding:4px 14px;font:inherit;font-size:14px;cursor:pointer;" +
        "color:#fff;background:rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.25);border-radius:6px";
    el.append(button);

    let player: Player | null = null;
    let disposed = false;
    const label = () => (button.textContent = player?.runtime.mode === "play" ? "■ Stop" : "▶ Play");
    button.onclick = () => {
        player?.runtime.setMode(player.runtime.mode === "play" ? "edit" : "play");
        label();
    };

    // edit mode: Spin (animate on) turns the cube; Bounce (animate off) waits for play
    createPlayer(el, memorySource(files), { mode: "edit" }).then((p) => {
        if (disposed) return p.dispose();
        player = p;
        el.prepend(p.canvas); // under the button
        label();
    });

    return () => {
        disposed = true;
        player?.dispose();
    };
};
