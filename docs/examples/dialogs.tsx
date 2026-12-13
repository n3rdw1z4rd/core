import { Signal } from "@n3rdw1z4rd/core";
import { alertBox, Button, confirmBox, promptBox, Sheet, Tabs, toast } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const open = new Signal(false);
    const answer = new Signal("");

    el.append(
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button onClick={() => open.set(true)}>Settings…</Button>
            <Button onClick={async () => {
                const ok = await confirmBox("Empty the trash?", "3 documents go for good.", "Empty", "Cancel", true);
                answer.set(ok ? "emptied" : "kept");
            }}>Confirm…</Button>
            <Button onClick={() => alertBox("Saved", "Everything is kept in this browser.")}>Alert…</Button>
            <Button onClick={async () => {
                const v = await promptBox("New user", {
                    message: "Make an account.",
                    fields: [
                        { name: "name", label: "Name", required: true },
                        { name: "role", label: "Role", type: "select", options: [
                            { value: "player", label: "Player" }, { value: "designer", label: "Designer" },
                        ] },
                        { name: "admin", label: "Admin", type: "checkbox" },
                    ],
                });
                answer.set(v ? `made ${v.name} (${v.role}${v.admin ? ", admin" : ""})` : "cancelled");
            }}>Prompt…</Button>
            <Button onClick={() => toast("Saved", { kind: "success" })}>Toast</Button>
            <Button onClick={() => toast("Something went wrong", { kind: "error" })}>Error toast</Button>
        </div>,
        <p style={{ opacity: 0.7 }}>{answer}</p>,
        <Sheet title="Settings" open={open}>
            <Tabs pages={[
                { id: "view", label: "View", content: <p>The view's settings</p> },
                { id: "interface", label: "Interface", content: <p>The panels</p> },
                { id: "about", label: "About", content: <p>About this example</p> },
            ]} />
        </Sheet>,
    );
};
