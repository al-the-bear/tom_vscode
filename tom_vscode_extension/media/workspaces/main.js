// @ts-nocheck
// @TOM MANAGEMENT › WORKSPACES — the Tom root's workspaces on this machine (wsview1).
// Host: src/handlers/workspacesView-handler.ts posts {type: 'loading'} and
// {type: 'state', state} (WorkspacesState: root, rows, unavailable, message, error)
// when the view shows, on Refresh, after each action and when a tom_workspaces
// terminal closes. The page sends: ready, refresh, register, and per workspace
// {path}: add, remove, reveal. The host asks the rest in VS Code's dialogs and runs
// tom_workspaces in a terminal.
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
    var state = null;

    function esc(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function button(action, p, icon, label, title, disabled) {
        return '<button data-action="' + action + '" data-path="' + esc(p) + '" title="' + esc(title) + '"' + (disabled ? ' disabled' : '') + '>' +
            '<span class="codicon codicon-' + icon + '"></span> ' + esc(label) + '</button>';
    }

    function branchText(w) {
        if (!w.branch) {return '';}
        var b = esc(w.branch);
        if (w.present && w.checkedOut && w.checkedOut !== w.branch) {b += ' <span class="warn" title="The branch checked out differs from the entry\'s">(checked out: ' + esc(w.checkedOut) + ')</span>';}
        return '<span class="branch codicon-text" title="The entry\'s branch"><span class="codicon codicon-git-branch"></span> ' + b + '</span>';
    }

    function renderRow(w) {
        var cls = w.present ? (w.clean === false || w.ahead || w.behind ? 'state dirty' : 'state clean') : 'state absent';
        var repos = typeof w.repositories === 'number'
            ? '<span class="repos" title="The repositories below it for this host: cloned here / listed">' + esc(w.repositoriesPresent || 0) + ' / ' + esc(w.repositories) + ' repos</span>'
            : '';
        var actions = w.present
            ? button('reveal', w.path, 'folder-opened', 'Open folder', 'Reveal the folder in the Explorer') +
              button('remove', w.path, 'trash', 'Remove from this machine…', 'Delete the folder and every clone in it from this machine (checked, then the name typed)')
            : button('add', w.path, 'cloud-download', 'Add to this machine', w.parentAbsent ? 'Its parent workspace is not on this machine: add that one first' : 'Clone it and its repositories here (tom_workspaces --add, in a terminal)', w.parentAbsent);
        return '<div class="ws depth-' + Math.min(w.depth, 6) + (w.present ? '' : ' is-absent') + '" data-path="' + esc(w.path) + '">' +
            '<div class="ws-head"><span class="ws-name">' + esc(w.name) + '</span> <span class="ws-path">' + esc(w.path) + '</span>' +
            ' <span class="' + cls + '">' + esc(w.stateText) + '</span></div>' +
            '<div class="ws-facts">' + branchText(w) + repos + '</div>' +
            '<div class="actions">' + actions + '</div></div>';
    }

    function render() {
        if (!state) {return;}
        if (state.message || state.error) {
            messageEl.hidden = false;
            messageEl.className = 'message' + (state.error ? ' error' : '');
            messageEl.textContent = state.error || state.message;
        } else {
            messageEl.hidden = true;
        }
        if (state.unavailable) {
            listEl.innerHTML = '<div class="muted">' + esc(state.unavailable) + '</div>';
        } else if (!state.rows.length) {
            listEl.innerHTML = '<div class="muted">This root\'s repos.yaml lists no workspace. Register new workspace… adds one.</div>';
        } else {
            listEl.innerHTML = state.rows.map(renderRow).join('');
        }
    }

    document.addEventListener('click', function (ev) {
        var el = ev.target.closest('[data-action]');
        if (!el || el.disabled) {return;}
        var msg = { type: el.dataset.action };
        if (el.dataset.path) {msg.path = el.dataset.path;}
        vscode.postMessage(msg);
    });

    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'loading') { listEl.classList.add('loading'); }
        if (m.type === 'state') { listEl.classList.remove('loading'); state = m.state; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
