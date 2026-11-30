// @ts-nocheck
// @TOM INFO › QUEST MANAGEMENT — the quests of this _ai (_ai/quests.yaml) and
// the ones this workspace picks. Host: src/handlers/questManagement-handler.ts
// posts {type: 'state', state} (questManagementState) on every change of
// quests.yaml, .gitignore, a workspace file or a quest folder, and after each
// action; {type: 'details', id, details} answers a click on a row.
// The page sends: ready, refresh, pick / unpick {ids}, allQuests,
// fix {kind, quest, fix}, details {id}, openRegistry, openPickFile,
// revealFolder {id}, newQuest, addQuest, status / pull / push / remove / migrate {ids},
// setUp (the host asks the rest in VS Code's dialogs). A row shows the outcome
// of the last of those actions for its quest (state.quests[].outcome). The filter narrows the rows by id and short description
// (select all takes the rows shown). The selection (checkboxes), the row shown
// in the details pane and the filter are kept in the view's state.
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
    var findingsEl = document.getElementById('findings');
    var messageEl = document.getElementById('message');
    var detailsEl = document.getElementById('details');
    var selectAllEl = document.getElementById('selectAll');
    var filterEl = document.getElementById('filter');
    var saved = (vscode.getState && vscode.getState()) || {};
    /** The selected quest ids. */
    var selected = {};
    (saved.selected || []).forEach(function (id) { selected[id] = true; });
    /** The quest shown in the details pane. */
    var active = saved.active || '';
    var filter = saved.filter || '';
    filterEl.value = filter;
    var state = { quests: [], findings: [] };

    function keepState() {
        if (vscode.setState) { vscode.setState({ selected: Object.keys(selected).filter(function (k) { return selected[k]; }), active: active, filter: filter }); }
    }
    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /** The state badge: its class and text. */
    function stateBadge(s) {
        s = s || {};
        var kind = s.kind || 'unknown';
        var label = {
            here: 'here', missing: 'missing here', notACheckout: 'not a checkout', clean: 'clean',
            uncommitted: 'uncommitted', unknown: 'unknown',
        }[kind] || kind;
        var cls = kind;
        if (kind === 'clean' || kind === 'uncommitted') {
            var ab = [];
            if (s.ahead) { ab.push('↑' + s.ahead); }
            if (s.behind) { ab.push('↓' + s.behind); }
            if (ab.length) { label += ' ' + ab.join(' '); if (kind === 'clean') { cls = 'ahead'; } }
            if (kind === 'clean' && !s.upstream) { label += ', no upstream'; }
        }
        return '<span class="badge state-' + esc(cls) + '" title="' + esc(s.error || label) + '">' + esc(label) + '</span>';
    }
    function typeLabel(t) { return { folder: 'folder', repo: 'single-quest repo', multi: 'multi-quest repo' }[t] || t; }

    /** The rows the filter shows. */
    function shown() {
        var f = filter.trim().toLowerCase();
        if (!f) { return state.quests; }
        return state.quests.filter(function (q) { return (q.id + ' ' + (q.shortDescription || '')).toLowerCase().indexOf(f) >= 0; });
    }

    function selectedIds() {
        return state.quests.map(function (q) { return q.id; }).filter(function (id) { return selected[id]; });
    }

    function renderMessage() {
        if (state.error || state.message) {
            messageEl.hidden = false;
            messageEl.className = 'message' + (state.error ? ' error' : '');
            messageEl.textContent = state.error || state.message;
        } else {
            messageEl.hidden = true;
        }
    }

    function renderFindings() {
        var f = state.findings || [];
        if (!state.available) { findingsEl.innerHTML = ''; return; }
        if (!f.length) {
            findingsEl.innerHTML = '<div class="findings clean"><span class="codicon codicon-pass"></span> Check: the quest folders, quests.yaml, the picks and the ignore block agree.</div>';
            return;
        }
        findingsEl.innerHTML = '<div class="findings"><div class="findings-head"><span class="codicon codicon-warning"></span> Check and fix — ' + f.length + ' finding' + (f.length === 1 ? '' : 's') + '</div>'
            + f.map(function (x, i) {
                return '<div class="finding" data-index="' + i + '"><div>' + esc(x.message) + '</div>'
                    + (x.fixLabels && x.fixLabels.length
                        ? '<div class="fixes">' + x.fixLabels.map(function (l) { return '<button data-fix="' + esc(l.fix) + '" data-index="' + i + '">' + esc(l.label) + '</button>'; }).join('') + '</div>'
                        : '')
                    + '</div>';
            }).join('') + '</div>';
    }

    function renderList() {
        if (!state.available) {
            listEl.innerHTML = '<div class="muted">' + esc(state.reason || 'Nothing to show.') + '</div>';
            return;
        }
        var head = '<div class="muted">' + esc(state.workspace ? (state.listed ? state.workspace + ' picks its quests (' + state.pickFile + ')' : state.workspace + ' has every quest (no pick list)') : 'No workspace folder')
            + (state.registryExists ? '' : ' — no quests.yaml yet: the folders below are not registered') + '</div>';
        if (!state.quests.length) { listEl.innerHTML = head + '<div class="muted">No quests.</div>'; return; }
        var rows = shown();
        if (!rows.length) { listEl.innerHTML = head + '<div class="muted">No quest matches the filter.</div>'; selectAllEl.checked = false; selectAllEl.indeterminate = false; return; }
        listEl.innerHTML = head + rows.map(function (q) {
            var where = q.type === 'folder' ? (q.shortDescription || '') : [q.repo ? q.repo : '', q.url || '', q.branch ? '@ ' + q.branch : ''].filter(Boolean).join(' ');
            return '<div class="row' + (q.id === active ? ' active' : '') + (q.registered ? '' : ' unregistered') + '" data-id="' + esc(q.id) + '" title="' + esc(q.shortDescription || q.id) + '">'
                + '<input type="checkbox" class="sel" data-id="' + esc(q.id) + '"' + (selected[q.id] ? ' checked' : '') + ' title="Select">'
                + '<span class="codicon ' + (q.picked ? 'codicon-pass-filled' : 'codicon-circle-large-outline off') + ' pick" title="' + (q.picked ? 'Picked by this workspace' : 'Not picked by this workspace') + '"></span>'
                + '<span class="id">' + esc(q.id) + '</span>'
                + '<span class="badge type-' + esc(q.type) + '">' + esc(q.type) + '</span>'
                + '<span class="where">' + esc(where) + '</span>'
                + stateBadge(q.state)
                + '</div>'
                + (q.outcome ? '<div class="outcome ' + (q.outcome.ok ? 'ok' : 'failed') + '" data-outcome="' + esc(q.id) + '"><span class="codicon ' + (q.outcome.ok ? 'codicon-check' : 'codicon-error') + '"></span> ' + esc(q.outcome.message) + '</div>' : '');
        }).join('');
        var ids = rows.map(function (q) { return q.id; });
        var n = ids.filter(function (id) { return selected[id]; }).length;
        selectAllEl.checked = n > 0 && n === ids.length;
        selectAllEl.indeterminate = n > 0 && n < ids.length;
    }

    function renderDetails(d) {
        if (!d) { detailsEl.hidden = true; detailsEl.innerHTML = ''; return; }
        var s = d.state || {};
        detailsEl.hidden = false;
        detailsEl.innerHTML = '<h3>' + esc(d.id) + (d.registered ? '' : ' <span class="muted">(not in quests.yaml)</span>') + '</h3>'
            + (d.shortDescription ? '<div class="field muted">' + esc(d.shortDescription) + '</div>' : '')
            + '<div class="field">Type: ' + esc(typeLabel(d.entry ? d.entry.type : 'folder')) + '</div>'
            + (d.entry && d.entry.repo ? '<div class="field">Repository: ' + esc(d.entry.repo) + '</div>' : '')
            + (d.url ? '<div class="field">URL: ' + esc(d.url) + '</div>' : '')
            + (d.branch ? '<div class="field">Branch: ' + esc(d.branch) + '</div>' : '')
            + '<div class="field">Folder: ' + esc(d.folder) + '</div>'
            + '<div class="field">State: ' + stateBadge(s)
            + (s.branch && d.branch && s.branch !== d.branch ? ' — checked out: ' + esc(s.branch) : '')
            + (s.url && d.url && s.url !== d.url ? ' — origin: ' + esc(s.url) : '') + '</div>'
            + '<div class="field">Files at the top' + (d.files.length ? ':' : ': none') + '</div>'
            + (d.files.length ? '<ul class="files">' + d.files.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '')
            + '<button data-reveal="' + esc(d.id) + '"><span class="codicon codicon-folder-opened"></span> Show in the Explorer</button>';
    }

    function render() {
        renderMessage();
        renderFindings();
        renderList();
    }

    document.getElementById('toolbar').addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('button[data-action]');
        if (!b) { return; }
        var action = b.getAttribute('data-action');
        if (['pick', 'unpick', 'status', 'pull', 'push', 'remove', 'migrate'].indexOf(action) >= 0) { vscode.postMessage({ type: action, ids: selectedIds() }); return; }
        vscode.postMessage({ type: action });
    });
    selectAllEl.addEventListener('change', function () {
        var on = selectAllEl.checked;
        shown().forEach(function (q) { selected[q.id] = on; });
        keepState();
        renderList();
    });
    filterEl.addEventListener('input', function () {
        filter = filterEl.value;
        keepState();
        renderList();
    });
    findingsEl.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('button[data-fix]');
        if (!b) { return; }
        var f = (state.findings || [])[Number(b.getAttribute('data-index'))];
        if (!f) { return; }
        vscode.postMessage({ type: 'fix', kind: f.kind, quest: f.quest, fix: b.getAttribute('data-fix') });
    });
    listEl.addEventListener('change', function (ev) {
        var box = ev.target;
        if (!box.classList || !box.classList.contains('sel')) { return; }
        selected[box.getAttribute('data-id')] = box.checked;
        keepState();
        renderList();
    });
    listEl.addEventListener('click', function (ev) {
        if (ev.target.classList && ev.target.classList.contains('sel')) { return; }
        var row = ev.target.closest && ev.target.closest('.row');
        if (!row) { return; }
        active = row.getAttribute('data-id');
        keepState();
        renderList();
        vscode.postMessage({ type: 'details', id: active });
    });
    detailsEl.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('button[data-reveal]');
        if (b) { vscode.postMessage({ type: 'revealFolder', id: b.getAttribute('data-reveal') }); }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') {
            state = msg.state || { quests: [], findings: [] };
            // A quest that is gone leaves the selection and the details pane.
            var ids = {};
            (state.quests || []).forEach(function (q) { ids[q.id] = true; });
            Object.keys(selected).forEach(function (id) { if (!ids[id]) { delete selected[id]; } });
            if (active && !ids[active]) { active = ''; renderDetails(null); }
            keepState();
            render();
            if (active) { vscode.postMessage({ type: 'details', id: active }); }
        } else if (msg.type === 'details' && msg.id === active) {
            renderDetails(msg.details);
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
