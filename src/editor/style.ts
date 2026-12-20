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
.editor-toolbar, .editor-left, .editor-inspector, .editor-status {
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
.editor-left {
    top: 56px; left: 8px; bottom: 40px; width: var(--editor-panel-w); z-index: 2;
    display: flex; flex-direction: column; overflow: hidden;
}
.editor[data-mode="play"] .editor-left { opacity: 0.85; }
.editor-pane { display: flex; flex-direction: column; min-height: 0; }
.editor-pane-title {
    display: flex; align-items: center; gap: 4px; width: 100%; padding: 4px 8px; flex: none;
    background: none; border: 0; color: var(--smoke-fg-muted); font: inherit; font-size: var(--smoke-font-size-sm);
    text-transform: uppercase; letter-spacing: 0.06em; text-align: left; cursor: pointer;
}
.editor-pane-title:hover { color: var(--smoke-fg); }
.editor-pane-caret { display: inline-block; transition: transform 0.15s ease; }
.editor-pane-title[aria-expanded="false"] .editor-pane-caret { transform: rotate(-90deg); }
.editor-pane-title[aria-expanded="false"] + .editor-pane-body { display: none; }
.editor-pane-files { border-top: 1px solid var(--smoke-border); }
.editor-pane-body { flex: 1 1 auto; min-height: 0; overflow: auto; }
.editor-hierarchy, .editor-files { padding: 0 6px 6px; }
.editor-splitter {
    flex: none; height: 6px; margin: -3px 0; position: relative; z-index: 1; cursor: row-resize; outline: none;
}
.editor-splitter:hover, .editor-splitter:focus-visible { background: color-mix(in srgb, var(--smoke-accent) 45%, transparent); }
.editor-drop-target { outline: 1px dashed var(--smoke-accent); outline-offset: 2px; border-radius: var(--smoke-radius-sm); }
.editor-context-menu { position: fixed; z-index: 1000; min-width: 180px; font-family: var(--smoke-font-mono); color: var(--smoke-fg); }
.editor-context-menu .editor-danger { color: var(--smoke-danger); }
.editor-inspector {
    top: 56px; right: 8px; bottom: 40px; width: calc(50% - 8px); overflow: auto; z-index: 2;
    transform: translateX(calc(100% + 16px)); transition: transform 0.25s ease; visibility: hidden;
}
.editor-inspector.editor-inspector-open { transform: none; visibility: visible; }
.editor-script {
    position: absolute; top: 56px; right: 8px; bottom: 40px; width: calc(50% - 8px); z-index: 3;
    display: flex; flex-direction: column; overflow: hidden;
    background: var(--smoke-bg); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-md);
    transform: translateX(calc(100% + 16px)); transition: transform 0.25s ease; visibility: hidden;
}
.editor-script.editor-script-open { transform: none; visibility: visible; }
.editor-script-head { display: flex; align-items: center; gap: var(--smoke-spacing-sm); padding: 6px 8px; border-bottom: 1px solid var(--smoke-border); }
.editor-script-title { flex: 1; font-family: ui-monospace, Menlo, Consolas, monospace; }
.editor-script-code { flex: 1; min-height: 0; overflow: hidden; padding: 0; color: var(--smoke-fg-muted); }
.editor-script-code > .cm-editor { height: 100%; }
.editor-script-status { padding: 6px 10px; border-top: 1px solid var(--smoke-border); font-size: var(--smoke-font-size-sm); color: var(--smoke-success); white-space: pre-wrap; max-height: 30%; overflow: auto; }
.editor-script-status.editor-script-error { color: var(--smoke-danger); }
.editor-script-views { display: flex; border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); overflow: hidden; }
.editor-script-views > button {
    padding: 2px 10px; border: 0; background: transparent; color: var(--smoke-fg-muted); font: inherit; cursor: pointer;
}
.editor-script-views > button + button { border-left: 1px solid var(--smoke-border); }
.editor-script-views > button:hover { color: var(--smoke-fg); }
.editor-script-views > button[aria-pressed="true"] { background: var(--smoke-accent); color: var(--smoke-bg); }
.editor-script-code[hidden] { display: none; }
.editor-graph { flex: 1; min-height: 0; display: flex; position: relative; }
.editor-graph[hidden] { display: none; }
.editor-graph > .graph { flex: 1; }
/* the graph isn't evaluated here (it's turned into code), so there's no result to show under its nodes */
.editor-graph .gnode-foot { display: none; }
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
.editor-component-head > .editor-icon-button:first-of-type { margin-left: auto; }
.editor-animate { margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px solid var(--smoke-border); }
.editor-note { color: var(--smoke-fg-muted); font-size: var(--smoke-font-size-sm); }
.editor-add-component { margin-top: var(--smoke-spacing-md); }
.editor-status {
    left: 8px; right: 8px; bottom: 8px; height: 26px; display: flex; align-items: center; gap: var(--smoke-spacing-md);
    padding: 0 10px; font-size: var(--smoke-font-size-sm); z-index: 2;
}
.editor-status-error { color: var(--smoke-danger); }
.editor-status-hint { margin-left: auto; color: var(--smoke-fg-muted); }
.editor-status-version { flex: none; white-space: nowrap; color: var(--smoke-fg-muted); font-variant-numeric: tabular-nums; }
.editor[data-mode="play"] .editor-status-mode { color: var(--smoke-warn); }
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
