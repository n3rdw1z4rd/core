import { SPACING_SM } from "./tokens";
import { ensureTheme } from "./theme";

export const Row = ({ label, children }: { label: string; children?: any }) => {
    ensureTheme();

    return (
        <div
            className="smoke-row"
            style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: SPACING_SM,
            }}
        >
            <span>{label}</span>

            {children}
        </div>
    );
};
