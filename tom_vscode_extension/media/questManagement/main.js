// @ts-nocheck
// @TOM MANAGEMENT › QUEST MANAGEMENT — the quests of this _ai (the folder quests are
// the folders, the repo-based quests have a descriptor in _ai/quest_repos/)
// and the ones this workspace picks. Host: src/handlers/questManagement-handler.ts
// posts {type: 'state', state} (questManagementState) on every change of a
// descriptor, .gitignore, a workspace file or a quest folder, and after each
// action; {type: 'markdown', id, title, html} answers a click on a quest's
// description (shown in the shared Markdown overlay, media/shared/mdOverlay.js).
// The page sends: ready, refresh, pick / unpick {ids}, allQuests,
// fix {kind, quest, fix}, describe {id}, chip {id}, newQuest, addQuest,
// status / pull / push / remove / migrate {ids}, setUp (the host asks the rest
// in VS Code's dialogs). A row shows the outcome of the last of those actions
// for its quest (state.quests[].outcome).
//
// Marks work as the Quest TODO panel's: a round mark per row, numbered in the
// order marked; a shift-click marks every row from the last marked one to the
// clicked one; a click on a marked row's mark unmarks it. *All* marks every
// row shown, numbered from top to bottom, and a second click unmarks them.
// The actions take the marked quests in the order marked. The filter narrows
// the rows by id and short description. The marks and the filter are kept in
// the view's state.
/* global acquireVsCodeApi, tomMdOverlayShow */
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
    var selectAllEl = document.getElementById('selectAll');
    var filterEl = document.getElementById('filter');
    var saved = (vscode.getState && vscode.getState()) || {};
    /** The marked quest ids, in the order marked. */
    var marks = Array.isArray(saved.marks) ? saved.marks.slice() : [];
    /** The last id marked: where a shift-click starts. */
    var lastMarked = saved.lastMarked || '';
    var filter = saved.filter || '';
    filterEl.value = filter;
    var state = { quests: [], findings: [] };

    function keepState() {
        if (vscode.setState) { vscode.setState({ marks: marks, lastMarked: lastMarked, filter: filter }); }
    }
    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /** The state chip: its class, text and what a click does. */
    function stateChip(q) {
        var s = q.state || {};
        if (!q.registered) {
            var untracked = s.kind !== 'missing';
            return '<span class="badge chip state-untracked" data-chip="' + esc(q.id) + '" title="'
                + (untracked ? 'An untracked repo quest: a checkout without a descriptor in _ai/quest_repos/. Click to create its descriptor.'
                    : 'Not here, and no descriptor says where it is cloned from. Click to create its descriptor; a second click then clones it.')
                + '">' + (untracked ? 'no descriptor' : 'not here, no descriptor') + '</span>';
        }
        var kind = s.kind || 'unknown';
        var label = {
            here: 'here', missing: 'not here', notACheckout: 'not a checkout', clean: 'here', uncommitted: 'uncommitted', unknown: 'unknown',
        }[kind] || kind;
        var cls = kind;
        if (kind === 'clean' || kind === 'uncommitted') {
            var ab = [];
            if (s.ahead) { ab.push('↑' + s.ahead); }
            if (s.behind) { ab.push('↓' + s.behind); }
            if (ab.length) { label += ' ' + ab.join(' '); if (kind === 'clean') { cls = 'ahead'; } }
            if (kind === 'clean' && !s.upstream) { label += ', no upstream'; }
        }
        var action = kind === 'missing' ? 'Click to clone it here.' : 'Click to show its folder in the Explorer.';
        return '<span class="badge chip state-' + esc(cls) + '" data-chip="' + esc(q.id) + '" title="' + esc((s.error ? s.error + ' — ' : '') + action) + '">' + esc(label) + '</span>';
    }

    /** The rows the filter shows. */
    function shown() {
        var f = filter.trim().toLowerCase();
        if (!f) { return state.quests; }
        return state.quests.filter(function (q) { return (q.id + ' ' + (q.shortDescription || '')).toLowerCase().indexOf(f) >= 0; });
    }

    /** The marked ids of quests that exist, in the order marked. */
    function markedIds() {
        var ids = {};
        state.quests.forEach(function (q) { ids[q.id] = true; });
        return marks.filter(function (id) { return ids[id]; });
    }

    /** Mark or unmark a quest; with shift, every row shown from the last marked one to it. */
    function toggleMark(id, shift) {
        var at = marks.indexOf(id);
        if (at >= 0) {
            marks.splice(at, 1);
            if (lastMarked === id) { lastMarked = marks.length ? marks[marks.length - 1] : ''; }
        } else if (shift && lastMarked && marks.indexOf(lastMarked) >= 0) {
            var order = shown().map(function (q) { return q.id; });
            var from = order.indexOf(lastMarked);
            var to = order.indexOf(id);
            if (from >= 0 && to >= 0) {
                var step = to >= from ? 1 : -1;
                for (var i = from + step; step > 0 ? i <= to : i >= to; i += step) {
                    if (marks.indexOf(order[i]) < 0) { marks.push(order[i]); }
                }
            } else {
                marks.push(id);
            }
            lastMarked = id;
        } else {
            marks.push(id);
            lastMarked = id;
        }
        keepState();
        renderList();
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
            findingsEl.innerHTML = '<div class="findings clean"><span class="codicon codicon-pass"></span> Check: the quest folders, the descriptors, the picks and the ignore block agree.</div>';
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

    function renderSelectAll(rows) {
        var n = rows.filter(function (q) { return marks.indexOf(q.id) >= 0; }).length;
        selectAllEl.checked = n > 0 && n === rows.length;
        selectAllEl.indeterminate = n > 0 && n < rows.length;
    }

    /** wsview1: the recorded repositories that lie in a workspace not cloned on this machine. */
    function absentBadge(q) {
        if (!q.inAbsentWorkspace || !q.inAbsentWorkspace.length) { return ''; }
        var names = q.inAbsentWorkspace.map(function (r) { return r.repository + ' (workspace ' + r.workspace + ')'; }).join(', ');
        var workspaces = q.inAbsentWorkspace.map(function (r) { return r.workspace; }).filter(function (w, i, a) { return a.indexOf(w) === i; });
        return '<span class="badge state-absent-workspace" title="Its repositories ' + esc(names) + ' lie in a workspace not on this machine: add it in WORKSPACES">'
            + 'workspace not here: ' + esc(workspaces.join(', ')) + '</span>';
    }

    function renderList() {
        if (!state.available) {
            listEl.innerHTML = '<div class="muted">' + esc(state.reason || 'Nothing to show.') + '</div>';
            return;
        }
        var head = '<div class="muted">' + esc(state.workspace ? (state.listed ? state.workspace + ' picks its quests (' + state.pickFile + ')' : state.workspace + ' has every quest (no pick list)') : 'No workspace folder') + '</div>';
        if (!state.quests.length) { listEl.innerHTML = head + '<div class="muted">No quests.</div>'; renderSelectAll([]); return; }
        var rows = shown();
        if (!rows.length) { listEl.innerHTML = head + '<div class="muted">No quest matches the filter.</div>'; renderSelectAll([]); return; }
        listEl.innerHTML = head + rows.map(function (q) {
            var at = marks.indexOf(q.id);
            var where = q.type === 'folder' ? (q.shortDescription || '') : (q.shortDescription || [q.repo ? q.repo : '', q.url || '', q.branch ? '@ ' + q.branch : ''].filter(Boolean).join(' '));
            return '<div class="row' + (at >= 0 ? ' marked' : '') + (q.registered ? '' : ' unregistered') + '" data-id="' + esc(q.id) + '">'
                + '<span class="mark' + (at >= 0 ? ' on' : '') + '" data-mark="' + esc(q.id) + '" title="' + (at >= 0 ? 'Marked ' + (at + 1) + ': click to unmark' : 'Mark (shift: every quest from the last marked one)') + '">' + (at >= 0 ? (at + 1) : '') + '</span>'
                + '<span class="codicon ' + (q.picked ? 'codicon-pass-filled' : 'codicon-circle-large-outline off') + ' pick" title="' + (q.picked ? 'Picked by this workspace' : 'Not picked by this workspace') + '"></span>'
                + nameHtml(q)
                + '<span class="badge type-' + esc(q.type) + '">' + esc(q.type) + '</span>'
                + '<span class="where" data-describe="' + esc(q.id) + '" title="Show the quest\'s description">' + esc(where || '(no description)') + '</span>'
                + stateChip(q)
                + absentBadge(q)
                + '</div>'
                + (q.outcome ? '<div class="outcome ' + (q.outcome.ok ? 'ok' : 'failed') + '" data-outcome="' + esc(q.id) + '"><span class="codicon ' + (q.outcome.ok ? 'codicon-check' : 'codicon-error') + '"></span> ' + esc(q.outcome.message) + '</div>' : '');
        }).join('');
        renderSelectAll(rows);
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
        if (['pick', 'unpick', 'status', 'pull', 'push', 'remove', 'migrate'].indexOf(action) >= 0) { vscode.postMessage({ type: action, ids: markedIds() }); return; }
        vscode.postMessage({ type: action });
    });
    selectAllEl.addEventListener('change', function () {
        var rows = shown().map(function (q) { return q.id; });
        if (selectAllEl.checked) {
            // Every row shown, numbered from top to bottom.
            marks = marks.filter(function (id) { return rows.indexOf(id) < 0; }).concat(rows);
            lastMarked = rows.length ? rows[rows.length - 1] : '';
        } else {
            marks = marks.filter(function (id) { return rows.indexOf(id) < 0; });
            lastMarked = marks.length ? marks[marks.length - 1] : '';
        }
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
    /**
     * A quest's name as a link (vscimpb210), its hover saying where it goes: this window's quest, another window that
     * has it open (brought to the front), or a new window (asked first).
     */
    function nameHtml(q) {
        var tip = q.window === 'this' ? 'This window\'s quest'
            : q.window === 'window' ? 'Go to the ' + q.id + ' window'
                : 'Open ' + q.id + ' in a new window';
        return '<a href="#" class="id quest-link' + (q.window === 'this' ? ' this' : '') + '" data-open-quest="' + esc(q.id) + '" title="' + esc(tip) + '">' + esc(q.id) + '</a>';
    }

    listEl.addEventListener('click', function (ev) {
        var t = ev.target;
        // A quest's name (vscimpb210): its window to the front, or (asked first) a new window on it.
        var open = t.closest && t.closest('[data-open-quest]');
        if (open) { ev.preventDefault(); vscode.postMessage({ type: 'openQuest', id: open.getAttribute('data-open-quest') }); return; }
        var mark = t.closest && t.closest('[data-mark]');
        if (mark) { toggleMark(mark.getAttribute('data-mark'), !!ev.shiftKey); return; }
        var chip = t.closest && t.closest('[data-chip]');
        if (chip) { vscode.postMessage({ type: 'chip', id: chip.getAttribute('data-chip') }); return; }
        var describe = t.closest && t.closest('[data-describe]');
        if (describe) { vscode.postMessage({ type: 'describe', id: describe.getAttribute('data-describe') }); }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') {
            state = msg.state || { quests: [], findings: [] };
            // A quest that is gone loses its mark.
            var ids = {};
            (state.quests || []).forEach(function (q) { ids[q.id] = true; });
            marks = marks.filter(function (id) { return ids[id]; });
            if (lastMarked && !ids[lastMarked]) { lastMarked = marks.length ? marks[marks.length - 1] : ''; }
            keepState();
            render();
        } else if (msg.type === 'markdown') {
            if (typeof tomMdOverlayShow === 'function') { tomMdOverlayShow(msg.title || msg.id || '', msg.html || ''); }
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
