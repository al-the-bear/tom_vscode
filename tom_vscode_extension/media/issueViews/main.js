// @ts-nocheck
/*
 * The issue views of @TOM TODO (src/handlers/issueViews-handler.ts), one page per view, `__INIT__.mode`:
 *   incoming      INCOMING ISSUES — the open reports of this quest's incoming repositories not yet taken in: report,
 *                 title, author, the panel's status, `awaiting-confirmation`; facets status and repository (a
 *                 repository that could not be read is greyed); a click opens the report.
 *   accepted      ACCEPTED ISSUES — the quest's issue items: id, title, product, the lifecycle status, severity, the
 *                 candidate or change items, the GitHub report; facets status, product, severity; Archived shows the
 *                 archive too; a click on the id opens the item in its issue file.
 *   verification  ISSUE VERIFICATION — per issue its tests with their states as issuekit reports them; facets issue
 *                 status and test state.
 * Posts: ready, refresh, archived {on}, openExternal {url}, openItem {file, id}.
 */
(function () {
    'use strict';
    var vscode = acquireVsCodeApi();
    var init = window.__INIT__ || {};
    var mode = init.mode || 'accepted';
    var E = window.TomIssueEngine;
    var esc = E.esc;
    var root = document.getElementById('root');
    var LIFECYCLE = ['new', 'analyzed', 'assigned', 'testing', 'verifying', 'resolved', 'closed', 'blocked', 'duplicate', 'wontfix'];
    var SEVERITY = ['critical', 'high', 'normal', 'low'];
    var state = null;

    function stateClass(s) {
        var v = String(s || '').toLowerCase();
        if (/^(ok|pass|passed|✓|\+)$/.test(v)) { return 'state-ok'; }
        if (/^(x|fail|failed|error|✗)$/.test(v)) { return 'state-fail'; }
        return 'state-none';
    }
    function stateValue(s) {
        var c = stateClass(s);
        return c === 'state-ok' ? 'passing' : c === 'state-fail' ? 'failing' : 'not run';
    }

    var views = {
        incoming: {
            facets: [{ key: 'status', label: 'Status' }, { key: 'repo', label: 'Repository' }],
            greyedFacet: 'repo',
            valueOf: function (r, f) { return f === 'status' ? (r.awaitingConfirmation ? [r.status, 'awaiting-confirmation'] : r.status) : r.repo; },
            searchFields: function (r) { return [r.title, r.author, r.repo + '#' + r.number, (r.labels || []).join(' ')]; },
            renderRow: function (r) {
                return '<div class="ie-row"><a class="id" data-url="' + esc(r.url || '') + '">' + esc(r.repo + '#' + r.number) + '</a>'
                    + '<span class="title">' + esc(r.title) + '</span>'
                    + '<span class="chip">' + esc(r.status) + '</span>'
                    + (r.awaitingConfirmation ? '<span class="chip awaiting" title="The reporter is asked to confirm">awaiting-confirmation</span>' : '')
                    + '<span class="meta">' + esc(r.author) + '</span></div>';
            },
            empty: '<div class="ie-empty">No open report waits in this quest\'s incoming repositories.</div>',
            toolbarHtml: '<button class="ie-btn" data-act="refresh" title="Read the repositories again">↻</button>',
        },
        accepted: {
            facets: [{ key: 'status', label: 'Status', order: LIFECYCLE }, { key: 'product', label: 'Product' }, { key: 'severity', label: 'Severity', order: SEVERITY }],
            valueOf: function (r, f) { return f === 'product' ? (r.product || '') : r[f]; },
            searchFields: function (r) { return [r.id, r.title, r.product, r.candidate, (r.changeItems || []).join(' '), r.report ? r.report.repo + '#' + r.report.number : '']; },
            renderRow: function (r) {
                var links = [];
                if (r.candidate) { links.push('candidate ' + esc(r.candidate)); }
                if (r.changeItems && r.changeItems.length) { links.push('change ' + esc(r.changeItems.join(', '))); }
                if (r.report) { links.push('<a data-url="' + esc(r.report.url || '') + '">' + esc(r.report.repo + '#' + r.report.number) + '</a>'); }
                return '<div class="ie-row' + (r.archived ? ' archived' : '') + '"><a class="id" data-file="' + esc(r.file) + '" data-id="' + esc(r.id) + '" title="Open it in ' + esc(r.file) + '">' + esc(r.id) + '</a>'
                    + '<span class="title">' + esc(r.title) + (r.archived ? ' <span class="meta">(archived)</span>' : '') + '</span>'
                    + (r.product ? '<span class="meta">' + esc(r.product) + '</span>' : '')
                    + '<span class="chip">' + esc(r.status) + '</span>'
                    + '<span class="chip sev-' + esc(r.severity) + '">' + esc(r.severity) + '</span>'
                    + (links.length ? '<span class="meta">' + links.join(' · ') + '</span>' : '') + '</div>';
            },
            empty: '<div class="ie-empty">No issue item in this quest.</div>',
            toolbarHtml: '<label class="meta"><input type="checkbox" data-act="archived"> Archived</label><button class="ie-btn" data-act="refresh" title="Read the issue files again">↻</button>',
        },
        verification: {
            facets: [{ key: 'status', label: 'Issue status', order: LIFECYCLE }, { key: 'state', label: 'Test state', order: ['failing', 'not run', 'passing'] }],
            valueOf: function (g, f) { return f === 'status' ? g.status : g.tests.map(function (t) { return stateValue(t.state); }); },
            searchFields: function (g) { return [g.issue, g.title].concat(g.tests.map(function (t) { return t.testId + ' ' + t.project; })); },
            renderRow: function (g) {
                return '<div class="group"><div class="ie-row"><span class="id">' + esc(g.issue) + '</span><span class="title">' + esc(g.title) + '</span><span class="chip">' + esc(g.status) + '</span></div>'
                    + '<div class="tests">' + (g.tests.length ? g.tests.map(function (t) {
                        return '<div class="test"><span class="id">' + esc(t.testId) + '</span><span class="meta">' + esc(t.project) + (t.module ? ' / ' + esc(t.module) : '') + '</span>'
                            + '<span class="' + stateClass(t.state) + '" title="' + esc(t.run ? 'run ' + t.run : 'no testkit run names it') + '">' + esc(t.state) + '</span></div>';
                    }).join('') : '<div class="meta">no test found yet (issuekit :scan --update)</div>') + '</div></div>';
            },
            empty: '<div class="ie-empty">No issue of this quest has test entries.</div>',
            toolbarHtml: '<button class="ie-btn" data-act="refresh" title="Ask issuekit again">↻</button>',
        },
    };

    var view = views[mode];
    root.innerHTML = '';
    var engine = E.create(root, view);

    root.addEventListener('click', function (ev) {
        var a = ev.target.closest('[data-act="refresh"]');
        if (a) { vscode.postMessage({ type: 'refresh' }); return; }
        var file = ev.target.closest('a[data-file]');
        if (file) { vscode.postMessage({ type: 'openItem', file: file.getAttribute('data-file'), id: file.getAttribute('data-id') }); return; }
        var url = ev.target.closest('a[data-url]');
        if (url && url.getAttribute('data-url')) { vscode.postMessage({ type: 'openExternal', url: url.getAttribute('data-url') }); }
    });
    root.addEventListener('change', function (ev) {
        var box = ev.target.closest('input[data-act="archived"]');
        if (box) { vscode.postMessage({ type: 'archived', on: box.checked }); }
    });

    function noteHtml(s) {
        if (!s.quest) { return '<div class="note">No quest is open in this window.</div>'; }
        var parts = [];
        if (mode === 'incoming') {
            parts.push(s.repos && s.repos.length ? 'Incoming repositories of ' + esc(s.quest) + ': ' + s.repos.map(esc).join(', ') + '.' : 'Quest ' + esc(s.quest) + ' takes in no repository (its products\' projects, issue_intake in its quest.yaml).');
            if (s.refused && s.refused.length) { parts.push('Refused — another quest takes them in too: ' + s.refused.map(esc).join(', ') + '.'); }
            if (s.loading) { parts.push('Reading…'); }
        }
        if (mode === 'verification' && s.issuekit && s.issuekit !== 'ok') {
            parts.push(s.issuekit === 'missing' ? 'issuekit was not found: the test states are not known.' : 'issuekit gave no test states: ' + esc(s.issuekit));
        }
        return parts.map(function (p) { return '<div class="note">' + p + '</div>'; }).join('');
    }

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type !== 'state') { return; }
        state = msg.state || {};
        engine.setNote(noteHtml(state));
        engine.setGreyed(state.greyed || []);
        engine.setRows(mode === 'verification' ? (state.groups || []) : (state.rows || []));
        var box = root.querySelector('input[data-act="archived"]');
        if (box) { box.checked = !!state.archived; }
    });

    vscode.postMessage({ type: 'ready' });
})();
