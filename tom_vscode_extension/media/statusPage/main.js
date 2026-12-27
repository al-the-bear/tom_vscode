// @ts-nocheck
// Status Page bootstrap (standalone webview panel).
//
// Phase B.11 webview restructuring: replaces the inline <script> formerly built
// by getStatusPageHtml() in src/handlers/statusPage-handler.ts. Loaded BEFORE
// listeners.js so the shared globals it publishes are in place when the listener
// functions (and the shared completion component) run:
//   - window.__statusAvailableLlmTools : the LLM tool list, passed via init
//     (listeners.js reads it instead of the former server-side interpolation).
//   - var vscode / window.__tomVscodeApi : the host bridge, reused by
//     listeners.js (ambient global) and media/shared/completion.js.
//
// The data-driven body HTML is generated server-side (getEmbeddedStatusHtml) and
// delivered via postMessage ({type:'statusData', html}) — the §3 content-injection
// pattern, identical to the @WS accordion embed. @ts-nocheck: bootstrap glue that
// references ambient globals declared in the sibling listeners.js script.
/* global spApplyStatusHtml, spRevealSection */

var vscode = acquireVsCodeApi();
// Publish the bridge so media/shared/completion.js reuses it (acquireVsCodeApi
// may be called only once per webview).
window.__tomVscodeApi = vscode;

// First-paint data. listeners.js reads window.__statusAvailableLlmTools at the
// top of its LLM-configs editor block, so it MUST be set before that runs.
var __INIT__ = window.__INIT__ || {};
window.__statusAvailableLlmTools = __INIT__.availableLlmTools || [];
// The codicons stylesheet (the overview of editors and pages shows their icons): no placeholder exists for
// node_modules assets, so the host passes its webview URI.
if (__INIT__.codiconsUri) {
    var __codiconLink = document.createElement('link');
    __codiconLink.rel = 'stylesheet';
    __codiconLink.href = __INIT__.codiconsUri;
    document.head.appendChild(__codiconLink);
}

// Inject a fresh status body: spApplyStatusHtml (listeners.js, shared with the @WS Settings section) keeps the
// folded sections, the values typed and not saved yet, the focus and the scroll position, then wires the listeners.
function applyStatusData(html) {
    spApplyStatusHtml(document.getElementById('settings-status-panel'), html);
}

window.addEventListener('message', function (e) {
    var msg = e.data;
    if (!msg || !msg.type) { return; }
    if (msg.type === 'statusData') {
        applyStatusData(msg.html);
    }
    if (msg.type === 'revealSection' && typeof spRevealSection === 'function') {
        spRevealSection(msg.section);
    }
});

// Pull the initial render (race-free: the host replies once this listener is
// registered, rather than us depending on a push that may arrive pre-load).
vscode.postMessage({ type: 'getStatusData' });
