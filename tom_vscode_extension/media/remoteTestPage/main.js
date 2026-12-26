// @ts-nocheck
// The Remote Bridge's test page — see src/handlers/__tests__/remoteBridge.test.ts. Posts `ready` on load (its session
// answers `state` with the whole state), `increment`, `act`, `notAllowed` and `copyPrompt` (kept in the page).
(function () {
    var vscode = acquireVsCodeApi();
    function $(id) { return document.getElementById(id); }
    window.addEventListener('message', function (e) {
        var m = e.data || {};
        if (m.type === 'state') {
            $('rtState').textContent = m.label;
            $('rtCount').textContent = String(m.count);
        }
    });
    $('rtIncrement').addEventListener('click', function () { vscode.postMessage({ type: 'increment' }); });
    $('rtAct').addEventListener('click', function () { vscode.postMessage({ type: 'act' }); });
    $('rtRefused').addEventListener('click', function () { vscode.postMessage({ type: 'notAllowed' }); });
    $('rtCopy').addEventListener('click', function () { vscode.postMessage({ type: 'copyPrompt', text: 'copied text' }); });
    vscode.postMessage({ type: 'ready' });
})();
