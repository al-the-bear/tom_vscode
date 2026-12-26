// @ts-nocheck
// The run list (the idea remote_control, part-queue; handlers/queueRunList.ts): a window's runs when its relay does not
// work, so its Prompt Queue cannot open on the remote. Drawn from the first-paint model (window.__INIT__.model) and
// every `runList` message the master posts; a button posts `runAction {run, action}` — the master sends the window
// request (Pause / Resume `controlRun`, Proceed `proceedRun`, Resend `resendItem`) and the bridge's result shows it.
// Test seam: window.__tomRunList {render, model}.
(function () {
    var vscode = acquireVsCodeApi();
    var model = (window.__INIT__ && window.__INIT__.model) || { runs: [], note: '' };

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    function render() {
        var list = document.getElementById('runList');
        var note = document.getElementById('runListNote');
        if (note) { note.textContent = model.note || ''; }
        if (!list) { return; }
        list.innerHTML = '';
        var runs = Array.isArray(model.runs) ? model.runs : [];
        if (!runs.length) { list.appendChild(el('p', 'run-list-empty', 'This window has no runs to show.')); return; }
        runs.forEach(function (r) {
            var card = el('section', 'run-card');
            card.dataset.run = r.run;
            var head = el('div', 'run-card-head');
            head.appendChild(el('span', 'run-card-name', r.run));
            head.appendChild(el('span', 'run-card-state', r.state));
            card.appendChild(head);
            if (r.position) { card.appendChild(el('p', 'run-card-line', 'At ' + r.position + (r.subject ? ' — ' + r.subject : ''))); }
            if (r.detail) { card.appendChild(el('p', 'run-card-line', r.detail)); }
            card.appendChild(el('p', 'run-card-line', r.pending + ' pending'));
            if (r.failed) { card.appendChild(el('p', 'run-card-line run-card-failed', 'Failed: ' + r.failed.title + (r.failed.reason ? ' (' + r.failed.reason + ')' : ''))); }
            var actions = el('div', 'run-card-actions');
            (r.actions || []).forEach(function (a, i) {
                var b = el('button', i === 0 ? 'primary' : '', a.label);
                b.type = 'button';
                b.title = a.title || a.label;
                b.dataset.action = a.action;
                b.addEventListener('click', function () {
                    b.disabled = true;
                    vscode.postMessage({ type: 'runAction', run: r.run, action: a.action });
                });
                actions.appendChild(b);
            });
            card.appendChild(actions);
            list.appendChild(card);
        });
    }

    window.addEventListener('message', function (e) {
        var m = e.data;
        if (m && m.type === 'runList' && m.model) { model = m.model; render(); }
    });
    window.__tomRunList = { render: render, model: function () { return model; } };

    function start() { render(); vscode.postMessage({ type: 'ready' }); }
    // The script stands at the end of the body: its list is there already (else wait for the document).
    if (document.getElementById('runList') || document.readyState !== 'loading') { start(); } else { document.addEventListener('DOMContentLoaded', start); }
})();
