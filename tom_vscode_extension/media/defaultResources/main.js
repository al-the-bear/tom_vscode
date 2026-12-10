// @ts-nocheck
// @TOM QUEST › DEFAULT RESOURCES — the quest's default resources (collab_execution 02_cex7).
// Host: src/handlers/defaultResources-handler.ts posts {type: 'state', state}
// (DefaultResourcesState: quest, resources [{resource, folder, absoluteFolder,
// projects [{name, path}]}], message, error) when the quest's configuration file
// changes and after each action. The page sends: ready, refresh, addProjects,
// addResource, revisioningMode (the quest's mode, state.revisioningMode {mode,
// written}), and per resource {resource}: remove, openFolder. The host asks the
// rest in VS Code's dialogs.
/* global acquireVsCodeApi */
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var listEl = document.getElementById('list');
    var messageEl = document.getElementById('message');
    var questEl = document.getElementById('quest');
    var modeEl = document.getElementById('mode');
    var modeValueEl = document.getElementById('modeValue');
    var addButtons = document.querySelectorAll('#head button[data-action^="add"]');
    var state = null;

    function esc(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function renderResource(r) {
        var where = r.folder
            ? '<span class="folder" title="' + esc(r.absoluteFolder) + '">' + esc(r.folder) + '</span>'
            : '<span class="muted not-cloned">not cloned here</span>';
        var projects = r.projects && r.projects.length
            ? '<details class="projects"><summary>' + r.projects.length + ' project' + (r.projects.length === 1 ? '' : 's') + '</summary><ul>' +
                r.projects.map(function (p) { return '<li><span class="project-name">' + esc(p.name) + '</span> <span class="muted">' + esc(p.path) + '</span></li>'; }).join('') +
                '</ul></details>'
            : '';
        return '<div class="resource" data-resource="' + esc(r.resource) + '">' +
            '<div class="resource-head"><code class="resource-text">' + esc(r.resource) + '</code>' +
            '<span class="actions">' +
            (r.absoluteFolder ? '<button data-action="openFolder" data-resource="' + esc(r.resource) + '" title="Reveal the folder in the Explorer"><span class="codicon codicon-folder-opened"></span></button>' : '') +
            '<button data-action="remove" data-resource="' + esc(r.resource) + '" title="Remove it from the default resources"><span class="codicon codicon-trash"></span></button>' +
            '</span></div>' +
            '<div class="resource-where">' + where + '</div>' + projects + '</div>';
    }

    function render() {
        if (!state) { return; }
        questEl.textContent = state.quest ? state.quest : '';
        // The quest's revisioning mode (06_cex1): as written, or the default main.
        modeEl.hidden = !state.quest || !state.revisioningMode;
        if (state.revisioningMode) {
            modeValueEl.textContent = state.revisioningMode.mode + (state.revisioningMode.written ? '' : ' (default)');
        }
        addButtons.forEach(function (b) { b.disabled = !state.quest; });
        if (state.message || state.error) {
            messageEl.hidden = false;
            messageEl.className = 'message' + (state.error ? ' error' : '');
            messageEl.textContent = state.error || state.message;
        } else {
            messageEl.hidden = true;
        }
        if (!state.quest) {
            listEl.innerHTML = '<div class="muted">This window has no quest.</div>';
        } else if (!state.resources.length) {
            listEl.innerHTML = '<div class="muted no-resources">' + esc(state.quest) + ' has no default resources. Add package… or Add resource… adds one.</div>';
        } else {
            listEl.innerHTML = state.resources.map(renderResource).join('');
        }
    }

    document.addEventListener('click', function (ev) {
        var el = ev.target.closest('button[data-action]');
        if (!el || el.disabled) { return; }
        var msg = { type: el.dataset.action };
        if (el.dataset.resource) { msg.resource = el.dataset.resource; }
        vscode.postMessage(msg);
    });

    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { state = m.state; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
