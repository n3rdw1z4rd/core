// The editor's own styles. Colours and sizes come from smoke-ui's theme variables.
export const EDITOR_CSS = /* css */ `
.editor {
    position: relative; width: 100%; height: 100%; overflow: hidden;
    background: #0b0d12; color: var(--smoke-fg); font: var(--smoke-font-size-md) var(--smoke-font-mono);
    --editor-glass: color-mix(in srgb, var(--smoke-bg) 82%, transparent);
    --editor-panel-w: 260px;
}
.editor-stage { position: absolute; inset: 0; }
.editor-canvas { display: block; width: 100%; height: 100%; outline: none; touch-action: none; }
.editor-toolbar, .editor-hierarchy, .editor-inspector, .editor-status {
    position: absolute; background: var(--editor-glass); backdrop-filter: blur(8px);
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-md);
}
.editor-toolbar {
    top: 8px; left: 8px; right: 8px; display: flex; align-items: center; justify-content: space-between;
    gap: var(--smoke-spacing-sm); padding: 4px 6px; z-index: 3;
}
.editor-toolbar-group { display: flex; align-items: center; gap: 4px; }
.editor-icon-button {
    min-width: 28px; height: 28px; padding: 0 6px; display: inline-flex; align-items: center; justify-content: center;
    background: transparent; color: var(--smoke-fg); border: 1px solid transparent; border-radius: var(--smoke-radius-sm);
    cursor: pointer; font: inherit; font-size: 16px;
}
.editor-icon-button:hover:not(:disabled) { border-color: var(--smoke-border); background: var(--smoke-bg-elevated); }
.editor-icon-button:disabled { opacity: 0.35; cursor: default; }
.editor-icon-button[aria-pressed="true"] { color: var(--smoke-accent); border-color: var(--smoke-accent); }
.editor-play {
    display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 14px; cursor: pointer;
    background: var(--smoke-accent); color: #fff; border: 0; border-radius: 15px; font: inherit; font-weight: 600;
}
.editor-play:disabled { opacity: 0.4; cursor: default; }
.editor[data-mode="play"] .editor-play { background: var(--smoke-danger); }
.editor[data-mode="play"] .editor-toolbar { border-color: var(--smoke-danger); }
.editor-play-icon { display: inline-flex; }
.editor-hierarchy {
    top: 56px; left: 8px; bottom: 40px; width: var(--editor-panel-w); overflow: auto; padding: 6px; z-index: 2;
}
.editor[data-mode="play"] .editor-hierarchy { opacity: 0.85; }
.editor-inspector {
    top: 56px; right: 8px; bottom: 40px; width: calc(50% - 8px); overflow: auto; z-index: 2;
    transform: translateX(calc(100% + 16px)); transition: transform 0.25s ease; visibility: hidden;
}
.editor-inspector.editor-inspector-open { transform: none; visibility: visible; }
.editor-inspector-body { padding: var(--smoke-spacing-md); }
.editor-inspector-head { display: flex; align-items: center; gap: var(--smoke-spacing-sm); margin-bottom: var(--smoke-spacing-md); }
.editor-name, .editor-text {
    flex: 1; min-width: 0; padding: 4px 6px; font: inherit; color: var(--smoke-fg);
    background: var(--smoke-bg-elevated); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm);
}
.editor-name { font-size: 15px; font-weight: 600; }
.editor-color { width: 44px; height: 24px; padding: 0; border: 1px solid var(--smoke-border); background: none; }
.editor-vec3 { margin-bottom: var(--smoke-spacing-sm); }
.editor-field-title { color: var(--smoke-fg-muted); margin-bottom: 2px; }
.editor-vec3-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: 6px; }
.editor-field { margin-bottom: 2px; }
.editor-field[hidden] { display: none; }
.editor-readonly { opacity: 0.6; pointer-events: none; }
.editor-component-head { display: flex; align-items: center; gap: var(--smoke-spacing-sm); margin-bottom: var(--smoke-spacing-sm); }
.editor-component-head .editor-icon-button { margin-left: auto; }
.editor-runs { font-size: var(--smoke-font-size-sm); padding: 1px 6px; border-radius: 8px; border: 1px solid var(--smoke-border); }
.editor-runs-ambient { color: var(--smoke-success); border-color: var(--smoke-success); }
.editor-runs-play { color: var(--smoke-warn); border-color: var(--smoke-warn); }
.editor-note { color: var(--smoke-fg-muted); font-size: var(--smoke-font-size-sm); }
.editor-add-component { margin-top: var(--smoke-spacing-md); }
.editor-status {
    left: 8px; right: 8px; bottom: 8px; height: 26px; display: flex; align-items: center; gap: var(--smoke-spacing-md);
    padding: 0 10px; font-size: var(--smoke-font-size-sm); z-index: 2;
}
.editor-status-error { color: var(--smoke-danger); }
.editor-status-hint { margin-left: auto; color: var(--smoke-fg-muted); }
.editor[data-mode="play"] .editor-status-mode { color: var(--smoke-warn); }
.editor-start {
    position: absolute; inset: 0; display: grid; place-items: center; z-index: 5;
    background: color-mix(in srgb, #0b0d12 70%, transparent);
}
.editor-start[hidden] { display: none; }
.editor-start-card {
    width: min(520px, calc(100% - 32px)); max-height: calc(100% - 32px); overflow: auto; padding: 24px;
    background: var(--smoke-bg); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-md);
}
.editor-start h1 { margin: 0 0 16px; font-size: 20px; }
.editor-start h2 { margin: 20px 0 8px; font-size: 14px; color: var(--smoke-fg-muted); }
.editor-start-actions { display: grid; gap: 8px; }
.editor-start button, .editor-recent button {
    padding: 8px 12px; text-align: left; cursor: pointer; font: inherit; color: var(--smoke-fg);
    background: var(--smoke-bg-elevated); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm);
}
.editor-start button:hover, .editor-recent button:hover { border-color: var(--smoke-accent); }
.editor-start .editor-primary { background: var(--smoke-accent); color: #fff; border-color: transparent; font-weight: 600; }
.editor-recent { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.editor-recent button { width: 100%; display: flex; justify-content: space-between; gap: 8px; }
.editor-settings-page { padding-top: var(--smoke-spacing-md); min-height: 320px; }
.editor-settings-page .editor-text { max-width: 18em; }
.editor-button {
    padding: 4px 10px; cursor: pointer; font: inherit; color: var(--smoke-fg);
    background: var(--smoke-bg-elevated); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm);
}
.editor-button:hover { border-color: var(--smoke-accent); }
.editor-capturing { border-color: var(--smoke-accent); color: var(--smoke-accent); }
.editor-actions { display: grid; gap: var(--smoke-spacing-sm); margin-bottom: var(--smoke-spacing-md); }
.editor-action { padding: var(--smoke-spacing-sm); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); }
.editor-action-head { display: flex; gap: var(--smoke-spacing-sm); align-items: center; }
.editor-action-head .editor-text { font-weight: 600; }
.editor-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: var(--smoke-spacing-sm) 0; }
.editor-chip {
    display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px 2px 8px;
    background: var(--smoke-bg-elevated); border: 1px solid var(--smoke-border); border-radius: 10px;
}
.editor-chip button { background: none; border: 0; color: var(--smoke-fg-muted); cursor: pointer; font: inherit; padding: 0 4px; }
.editor-chip button:hover { color: var(--smoke-danger); }
.editor-action-options { display: flex; flex-wrap: wrap; gap: var(--smoke-spacing-md); align-items: center; }
.editor-settings-button { font-size: 17px; }
@media (max-width: 800px) {
    .editor { --editor-panel-w: 180px; }
    .editor-status-hint { display: none; }
}
`;
