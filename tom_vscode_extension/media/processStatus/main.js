// @ts-nocheck
// Process status editor — host: src/handlers/processStatus-handler.ts.
// The host posts { type: 'model', model } (the quest, the run, the process and its position, the run's files and
// documents, the spec root's status matrix); this script draws it. It posts:
//   { type: 'ready' }                                  on load;
//   { type: 'openFile', path, opener?, processId? }   a file or folder link (Markdown in the MD Browser);
//   { type: 'openLink', href }                        a link inside the rendered matrix (relative to quality/status.md);
//   { type: 'refresh' }                               regenerate the matrix (tomspecs :spec-status);
//   { type: 'setSpecRoot' }                           pick the run's spec root (chat variable spec-root).
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var root = document.getElementById('root');

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /** A file or folder of the model ({path, display, exists}) as a link, or its path in grey when it is missing. */
    function fileLink(f, label) {
        if (!f) { return '<span class="missing">—</span>'; }
        var text = esc(label || f.display);
        return f.exists
            ? '<a class="file" data-path="' + esc(f.path) + '" title="' + esc(f.path) + '">' + text + '</a>'
            : '<span class="missing" title="' + esc(f.path) + '">' + text + ' (not there yet)</span>';
    }

    function time(iso) {
        if (!iso) { return ''; }
        var d = new Date(iso);
        return isNaN(d.getTime()) ? esc(iso) : esc(d.toLocaleString());
    }

    function section(icon, title) {
        return '<h2><span class="codicon codicon-' + icon + '"></span> ' + esc(title) + '</h2>';
    }

    function processPart(m) {
        if (!m.process) {
            return section('type-hierarchy', 'Process') + '<div class="muted">This run follows no process yet: pick one in the PROCESS view.</div>';
        }
        var p = m.process;
        var run = m.stepRun
            ? (m.stepRun.held
                ? '<span class="chip held">held — see the queue</span>'
                : '<span class="chip running">running — ' + esc(m.stepRun.left) + ' item(s) left, then ' + esc(m.stepRun.to) + '</span>')
            : '';
        var html = section('type-hierarchy', 'Process')
            + '<div class="grid">'
            + '<span class="key">Process</span><span>' + esc(p.name) + ' <code>' + esc(p.id) + '</code>' + (p.valid ? '' : ' <span class="warn">(invalid definition)</span>') + '</span>'
            + '<span class="key">Position</span><span>' + esc(m.position) + (m.completed ? ' <span class="chip">finished</span>' : '') + run + '</span>'
            + (m.role ? '<span class="key">Role</span><span>' + esc(m.role) + '</span>' : '')
            + '</div>';
        if (m.levels && m.levels.length) {
            html += '<div class="sub muted">Levels of the process stack, bottom first:</div><ul class="plain">'
                + m.levels.map(function (l, i) { return '<li>' + (i + 1) + '. <code>' + esc(l.process) + '</code> — ' + esc(l.position) + '</li>'; }).join('') + '</ul>';
        }
        return html;
    }

    function filesPart(m) {
        var p = m.process;
        var html = section('files', 'Where its files are') + '<div class="grid">'
            + '<span class="key">Quest folder</span><span>' + fileLink(m.quest.folder) + '</span>'
            + '<span class="key">Run state</span><span>' + fileLink(m.stateFile) + '</span>';
        if (p) {
            html += '<span class="key">Definition</span><span>' + fileLink(p.definition) + '</span>'
                + '<span class="key">Description</span><span>' + fileLink(p.description) + '</span>';
        }
        html += '</div>';
        if (m.documents && m.documents.length) {
            html += '<div class="sub muted">The documents of this position:</div><ul class="plain">' + m.documents.map(function (d) {
                if (d.unresolved && d.unresolved.length) {
                    return '<li>' + esc(d.label) + ' <span class="missing">— ' + esc(d.unresolved.join(', ')) + ' not set</span></li>';
                }
                return '<li>' + esc(d.label) + ': ' + (d.exists
                    ? '<a class="file" data-path="' + esc(d.path) + '" data-opener="' + esc(d.opener) + '" data-process-id="' + esc(d.processId) + '">' + esc(d.display) + '</a>'
                    : '<span class="missing">' + esc(d.display) + ' (not there yet)</span>') + '</li>';
            }).join('') + '</ul>';
        }
        return html;
    }

    function specPart(s) {
        if (!s) { return ''; }
        var html = section('checklist', 'Specification status');
        if (!s.found) {
            html += '<div class="warn">' + esc(s.reason) + '</div>';
            if (s.candidates && s.candidates.length) {
                html += '<ul class="plain">' + s.candidates.map(function (c) { return '<li><code>' + esc(c) + '</code></li>'; }).join('') + '</ul>';
            }
            return html + '<div class="bar"><button class="secondary" data-action="setSpecRoot">Set spec root…</button></div>';
        }
        html += '<div class="grid">'
            + '<span class="key">Spec root</span><span>' + fileLink({ path: s.specRoot.path, display: s.specRoot.display, exists: true })
            + ' <span class="muted">(' + (s.from === 'variable' ? 'the run\'s spec-root' : 'found in the quest\'s repositories') + ')</span></span>'
            + '<span class="key">Matrix</span><span>' + fileLink(s.statusFile) + (s.updatedAt ? ' <span class="muted">written ' + time(s.updatedAt) + '</span>' : '') + '</span>'
            + '</div>';
        var busy = !!s.refreshing;
        html += '<div class="bar"><button class="primary" data-action="refresh"' + (busy ? ' disabled' : '') + '>'
            + (busy ? '<span class="codicon codicon-sync spin"></span> Regenerating…' : '<span class="codicon codicon-refresh"></span> Refresh')
            + '</button>'
            + '<button class="secondary" data-action="setSpecRoot">Set spec root…</button>'
            + (busy ? '<span class="muted">tomspecs :spec-status runs since ' + time(s.refreshing.since) + ' (a large specification takes about a minute)</span>' : '')
            + '</div>';
        if (s.lastRun && !s.lastRun.ok) {
            html += '<div class="error">The last run failed (' + time(s.lastRun.at) + '): ' + esc(s.lastRun.error || '') + '</div>';
        } else if (s.lastRun) {
            html += '<div class="muted">Regenerated ' + time(s.lastRun.at) + ' in ' + esc(s.lastRun.seconds) + ' s.</div>';
        }
        if (s.summary && s.summary.length) { html += '<pre class="summary">' + esc(s.summary.join('\n')) + '</pre>'; }
        html += s.html
            ? '<div class="matrix" id="matrix">' + s.html + '</div>'
            : '<div class="muted">No matrix yet' + (busy ? ' — it is being written.' : ': Refresh writes it.') + '</div>';
        return html;
    }

    function render(m) {
        var head = '<h1>' + esc(m.quest.id) + ' — run ' + esc(m.run.name) + '</h1>'
            + '<div class="sub muted">' + (m.run.subject ? esc(m.run.subject) + ' · ' : '') + esc(m.run.count) + ' run(s) in this quest</div>'
            + (m.quest.shortDescriptionHtml ? '<div class="short">' + m.quest.shortDescriptionHtml + '</div>' : '');
        root.innerHTML = head + processPart(m) + filesPart(m) + specPart(m.spec);
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) { return; }
        var action = t.closest('[data-action]');
        if (action) {
            if (!action.disabled) { vscode.postMessage({ type: action.getAttribute('data-action') }); }
            return;
        }
        var file = t.closest('[data-path]');
        if (file) {
            e.preventDefault();
            vscode.postMessage({ type: 'openFile', path: file.getAttribute('data-path'), opener: file.getAttribute('data-opener') || undefined, processId: file.getAttribute('data-process-id') || undefined });
            return;
        }
        var a = t.closest('#matrix a[href]');
        if (a) {
            e.preventDefault();
            vscode.postMessage({ type: 'openLink', href: a.getAttribute('href') });
        }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data;
        if (msg && msg.type === 'model' && msg.model) { render(msg.model); }
    });
    vscode.postMessage({ type: 'ready' });
})();
