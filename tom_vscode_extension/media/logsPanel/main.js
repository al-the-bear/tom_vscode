// @ts-nocheck
/* global tomAccordion -- media/shared/accordion.js (loaded before this file): the one accordion implementation */
/*
 * The @LOGS bottom panel (tomAi.logsPanel) webview client: one accordion section, Logs, the read-only viewer of one
 * Anthropic session on this machine (media/questLogs/main.js, loaded after this file).
 *
 * The viewer script reads three globals of its host panel, defined here: `vscode` (the one host bridge),
 * `isExpanded` (it polls only while its section is open) and `qlogViewers` (its config, from __INIT__.questLogs).
 * The accordion is rendered here, before the viewer script runs, so the viewer finds its elements.
 *
 * @ts-nocheck like the other accordion panels (@CHAT, @WS): they share these globals, which a checked file would
 * redeclare.
 */

var vscode = acquireVsCodeApi();
// Publish the host bridge so shared webview components (media/shared/*.js) reuse it.
window.__tomVscodeApi = vscode;

var logsInit = (window.__INIT__ && window.__INIT__.questLogs) || {};
var qlogViewers = (logsInit.config && logsInit.config.viewers) || [];

(function () {
    // The codicons stylesheet (its URI is resolved by the extension host).
    var uri = window.__INIT__ && window.__INIT__.codiconsUri;
    if (uri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = String(uri);
        document.head.appendChild(link);
    }
})();

var sectionsConfig = [
    { id: 'logs', icon: '<span class="codicon codicon-output"></span>', title: 'Logs' },
];
var state = { expanded: ['logs'], pinned: [] };

/** The saved accordion state, only this panel's sections; the Logs section open when none is saved. */
function loadState() {
    try {
        var s = vscode.getState();
        var known = sectionsConfig.map(function (c) { return c.id; });
        if (s && Array.isArray(s.expanded)) { state.expanded = s.expanded.filter(function (id) { return known.indexOf(id) >= 0; }); }
        if (s && Array.isArray(s.pinned)) { state.pinned = s.pinned.filter(function (id) { return known.indexOf(id) >= 0; }); }
    } catch (e) { /* a fresh state */ }
}

// The webview state is shared with the viewer (its `qlog_*` keys): merge, never replace.
function saveState() {
    var all = vscode.getState() || {};
    all.expanded = state.expanded;
    all.pinned = state.pinned;
    vscode.setState(all);
}

var accordion = null;
function isExpanded(id) { return accordion ? accordion.isExpanded(id) : state.expanded.indexOf(id) >= 0; }

function getSectionContent(id) {
    if (id === 'logs') { return logsInit.html || '<div class="qlog-empty">No logs viewer.</div>'; }
    return '<div>Unknown section</div>';
}

loadState();
accordion = tomAccordion({
    container: document.getElementById('container'),
    sections: sectionsConfig,
    state: state,
    content: getSectionContent,
    save: saveState,
});
accordion.render();
