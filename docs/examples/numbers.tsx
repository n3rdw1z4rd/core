import { scrubNumbers } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const field = (label: string, attrs: Record<string, string>) => (
        <label style={{ display: "block", margin: "6px 0" }}>
            {label} <input type="number" {...attrs} aria-label={label} style={{ width: "80px" }} />
        </label>
    );

    el.append(
        field("width (1–256)", { min: "1", max: "256", step: "1", value: "32" }),
        field("scale (step 0.25)", { min: "0.25", step: "0.25", value: "1" }),
        field("offset (no limits)", { step: "1", value: "0" }),
        field("not scrubbed", { step: "1", value: "7", "data-no-scrub": "" }),
    );
    return scrubNumbers(el); // just this example's fields; returns the function that stops it
};
