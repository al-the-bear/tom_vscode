// @ts-nocheck
/* global vscode, sectionsConfig, sectionContents, state, onRenderComplete, tomAccordion -- media/shared/accordion.js */
/*
 * Accordion panel behaviour — the static body of getAccordionScript() in
 * src/handlers/accordionPanel.ts (Phase B.24 webview restructuring). The handler
 * prepends a small generated data-prefix that declares `vscode`,
 * `sectionsConfig`, `sectionContents` and `state`, then the shared accordion
 * (media/shared/accordion.js: the behaviour and the widths, the same as the
 * @CHAT panel's), then this file, then the consumer's `additionalScript`.
 * Because these all compose into ONE inline <script> (single acquireVsCodeApi()
 * call; onRenderComplete hoisting across the base + additionalScript), this file
 * is read via readMediaText and inlined rather than loaded as a separate
 * <script src>.
 */

function loadState() {
    try {
        var s = vscode.getState();
        if (s && s.expanded && Array.isArray(s.expanded)) state.expanded = s.expanded;
        if (s && s.pinned && Array.isArray(s.pinned)) state.pinned = s.pinned;
    } catch(e) {}
}

/*
 * Merge rather than replace: `vscode.setState` overwrites the whole state
 * object, and the accordion is not its only consumer — section fragments (the
 * Logs viewer's selected sub-tab, for one) persist their own keys in the same
 * place, and a plain setState(state) would drop them on the next toggle.
 */
function saveState() {
    var merged = state;
    try {
        merged = Object.assign({}, vscode.getState() || {}, state);
    } catch (e) { /* no prior state — the accordion's own keys are enough */ }
    vscode.setState(merged);
}

loadState();

/** The panel's accordion (media/shared/accordion.js). */
var accordion = tomAccordion({
    container: document.getElementById('container'),
    sections: sectionsConfig,
    state: state,
    content: function(id) { return sectionContents[id] || '<div class="sample-content">Unknown section</div>'; },
    save: saveState,
    onRender: function(initial) {
        if (initial) {
            document.querySelectorAll('[data-action]').forEach(function(el) { el.addEventListener('click', function() { handleAction(el.dataset.action, el.dataset.id); }); });
        }
        if (typeof onRenderComplete === 'function') onRenderComplete();
    },
});

// The names the consumers' scripts call (wsPanel's expandSection, the Logs viewer).
function isExpanded(id) { return accordion.isExpanded(id); }
function isPinned(id) { return accordion.isPinned(id); }
function toggleSection(id) { accordion.toggleSection(id); }
function render() { accordion.render(); }

function handleAction(action, id) {
    vscode.postMessage({ type: 'action', action: action, sectionId: id });
}

render();
