// @ts-nocheck
/*
 * The issue views (src/handlers/issueViews-handler.ts; ISSUE VERIFICATION in @TOM RELEASE, the others in @TOM PRODUCT), one page per view, `__INIT__.mode`:
 *   incoming      INCOMING ISSUES — the open reports of this quest's incoming repositories not yet taken in: report,
 *                 title, author, the panel's status, `awaiting-confirmation`; facets status and repository (a
 *                 repository that could not be read is greyed); a click opens the report.
 *   accepted      ACCEPTED ISSUES — the quest's issue items: id, title, product, the lifecycle status, severity, the
 *                 candidate or change items, the GitHub report; facets status, product, severity; Archived shows the
 *                 archive too; a click on the id opens the item in its issue file.
 *   verification  ISSUE VERIFICATION — per issue its tests with their states as issuekit reports them; facets issue
 *                 status and test state.
 * INCOMING and ACCEPTED show the selected product's issues (`state.scope`, 10_rcy7); Whole quest shows every issue.
 * Posts: ready, refresh, archived {on}, wholeQuest {on}, openExternal {url}, openItem {file, id}; the buttons (11_cex2): accept, reject, forward,
 * analyse, emergency {repo, number, title, url} on a report; move {id, to} (the status menu), analyse, emergency, planning,
 * confirmation {id, answer: confirmed | notFixed} on an issue; newIssue; verify {id}. A `result` message {ok, text} shows
 * as the note's last line.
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
    var lastResult = null;

    function disabledAttr(on, why) { return on ? '' : ' disabled title="' + esc(why) + '"'; }
    function reportData(r) {
        return ' data-repo="' + esc(r.repo) + '" data-number="' + esc(r.number) + '" data-title="' + esc(r.title) + '" data-url="' + esc(r.url || '') + '"';
    }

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
                    + (r.forwarded ? '<span class="chip forwarded" title="Forwarded to this quest from another">forwarded here</span>' : '')
                    + '<span class="meta">' + esc(r.author) + '</span>'
                    + '<span class="actions">'
                    + '<button class="ie-btn" data-btn="accept"' + reportData(r) + ' title="Accept: the issue item, its candidate in the owning product\'s candidates group">Accept</button>'
                    + '<button class="ie-btn" data-btn="reject"' + reportData(r) + ' title="Reject: the reason commented, the report closed">Reject</button>'
                    + '<button class="ie-btn" data-btn="forward"' + reportData(r) + ' title="Forward to quest…: the report belongs in another quest (labelled tom-quest:<quest> and commented)">Forward to quest…</button>'
                    + '<button class="ie-btn" data-btn="analyse"' + reportData(r) + disabledAttr(state && state.canAnalyse, 'The quest has no issue-evaluation process (category issue-acceptance)') + '>Analyse and decide</button>'
                    + '<button class="ie-btn" data-btn="emergency"' + reportData(r) + disabledAttr(state && state.canEmergency, 'No release start is registered yet') + '>Start emergency release</button>'
                    + '</span></div>';
            },
            empty: '<div class="ie-empty">No open report waits in this quest\'s incoming repositories.</div>',
            toolbarHtml: '<label class="meta" title="Every issue of the quest, not only the selected product\'s"><input type="checkbox" data-act="wholeQuest"> Whole quest</label><button class="ie-btn" data-act="refresh" title="Read the repositories again">↻</button>',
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
                    + (links.length ? '<span class="meta">' + links.join(' · ') + '</span>' : '')
                    + (r.awaiting ? '<span class="chip awaiting" title="The reporter is asked to confirm the fix">awaiting-confirmation</span>' : '')
                    + acceptedActions(r) + '</div>';
            },
            empty: '<div class="ie-empty">No issue item in this quest.</div>',
            toolbarHtml: '<button class="ie-btn" data-btn="newIssue" title="An internal issue, created in the quest; it gets its candidate">+ New issue</button><label class="meta"><input type="checkbox" data-act="archived"> Archived</label><label class="meta" title="Every issue of the quest, not only the selected product\'s"><input type="checkbox" data-act="wholeQuest"> Whole quest</label><button class="ie-btn" data-act="refresh" title="Read the issue files again">↻</button>',
        },
        verification: {
            facets: [{ key: 'status', label: 'Issue status', order: LIFECYCLE }, { key: 'state', label: 'Test state', order: ['failing', 'not run', 'passing'] }],
            valueOf: function (g, f) { return f === 'status' ? g.status : g.tests.map(function (t) { return stateValue(t.state); }); },
            searchFields: function (g) { return [g.issue, g.title].concat(g.tests.map(function (t) { return t.testId + ' ' + t.project; })); },
            renderRow: function (g) {
                var result = state && state.results ? state.results[g.issue] : undefined;
                return '<div class="group"><div class="ie-row"><span class="id">' + esc(g.issue) + '</span><span class="title">' + esc(g.title) + '</span><span class="chip">' + esc(g.status) + '</span>'
                    + (g.archived ? '' : '<span class="actions"><button class="ie-btn" data-btn="verify" data-id="' + esc(g.issue) + '" title="issuekit :verify: every test of the issue passes in the latest baselines">Verify</button></span>') + '</div>'
                    + (result ? '<div class="meta result" data-result="' + esc(g.issue) + '">' + esc(result) + '</div>' : '')
                    + '<div class="tests">' + (g.tests.length ? g.tests.map(function (t) {
                        return '<div class="test"><span class="id">' + esc(t.testId) + '</span><span class="meta">' + esc(t.project) + (t.module ? ' / ' + esc(t.module) : '') + '</span>'
                            + '<span class="' + stateClass(t.state) + '" title="' + esc(t.run ? 'run ' + t.run : 'no testkit run names it') + '">' + esc(t.state) + '</span></div>';
                    }).join('') : '<div class="meta">no test found yet (issuekit :scan --update)</div>') + '</div></div>';
            },
            empty: '<div class="ie-empty">No issue of this quest has test entries.</div>',
            toolbarHtml: '<button class="ie-btn" data-act="refresh" title="Ask issuekit again">↻</button>',
        },
    };

    /** ACCEPTED's buttons on an issue: the status menu, the emergency, release planning, the reporter's answer. */
    function acceptedActions(r) {
        if (r.archived) { return ''; }
        var id = esc(r.id);
        var moves = r.moves || [];
        var menu = moves.length
            ? '<select class="ie-move" data-btn="move" data-id="' + id + '" title="The issue flow\'s moves you may make, each its issuekit command"><option value="">Status…</option>'
                + moves.map(function (m) { return '<option value="' + esc(m.to) + '">' + esc(m.label) + (m.reopen ? ' (reopen)' : '') + '</option>'; }).join('') + '</select>'
            : '';
        var ended = ['closed', 'duplicate', 'wontfix'].indexOf(r.status) >= 0;
        var planned = !!(r.candidate || (r.changeItems && r.changeItems.length));
        return '<span class="actions">' + menu
            + (ended ? '' : '<button class="ie-btn" data-btn="analyse" data-id="' + id + '"' + (state && state.canAnalyse ? ' title="Analyse: the quest\'s issue-evaluation process on this issue item, in the planning run"' : disabledAttr(false, 'The quest has no issue-evaluation process (category issue-acceptance)')) + '>Analyse</button>')
            + (ended ? '' : '<button class="ie-btn" data-btn="emergency" data-id="' + id + '"' + disabledAttr(state && state.canEmergency && r.product, r.product ? 'No release start is registered yet' : 'The issue belongs to no product') + '>Start emergency release</button>')
            + '<button class="ie-btn" data-btn="planning" data-id="' + id + '"' + disabledAttr(planned && r.product, 'No candidate or change item yet') + '>Open in release planning</button>'
            + (r.awaiting ? '<button class="ie-btn" data-btn="confirmation" data-answer="confirmed" data-id="' + id + '" title="The reporter confirms the fix: the issue and the report close">Confirmed</button>'
                + '<button class="ie-btn" data-btn="confirmation" data-answer="notFixed" data-id="' + id + '" title="The reporter says it is not fixed: reopened, a new candidate">Not fixed</button>' : '')
            + '</span>';
    }

    var view = views[mode];
    root.innerHTML = '';
    var engine = E.create(root, view);

    root.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-btn]');
        if (b) {
            if (b.disabled) { return; }
            var msg = { type: b.getAttribute('data-btn') };
            ['repo', 'title', 'url', 'id', 'answer'].forEach(function (k) { var v = b.getAttribute('data-' + k); if (v) { msg[k] = v; } });
            var n = b.getAttribute('data-number');
            if (n) { msg.number = parseInt(n, 10); }
            vscode.postMessage(msg);
            return;
        }
        var a = ev.target.closest('[data-act="refresh"]');
        if (a) { vscode.postMessage({ type: 'refresh' }); return; }
        var file = ev.target.closest('a[data-file]');
        if (file) { vscode.postMessage({ type: 'openItem', file: file.getAttribute('data-file'), id: file.getAttribute('data-id') }); return; }
        var url = ev.target.closest('a[data-url]');
        if (url && url.getAttribute('data-url')) { vscode.postMessage({ type: 'openExternal', url: url.getAttribute('data-url') }); }
    });
    root.addEventListener('change', function (ev) {
        var sel = ev.target.closest('select[data-btn="move"]');
        if (sel) {
            if (sel.value) { vscode.postMessage({ type: 'move', id: sel.getAttribute('data-id'), to: sel.value }); }
            sel.value = '';
            return;
        }
        var box = ev.target.closest('input[data-act="archived"]');
        if (box) { vscode.postMessage({ type: 'archived', on: box.checked }); return; }
        var whole = ev.target.closest('input[data-act="wholeQuest"]');
        if (whole) { vscode.postMessage({ type: 'wholeQuest', on: whole.checked }); }
    });

    // The product scope of INCOMING and ACCEPTED in @TOM PRODUCT (10_rcy7).
    function scopeNote(sc) {
        if (!sc) { return ''; }
        if (sc.kind === 'noProducts') { return 'No products: every issue of the quest.'; }
        if (sc.kind === 'noSelection') { return 'No product selected: every issue of the quest.'; }
        if (sc.kind === 'wholeQuest') { return 'Whole quest: every issue, ' + esc(sc.product) + '\'s and the others.'; }
        return 'The issues of ' + esc(sc.product) + (sc.others ? ' — ' + sc.others + ' more in the quest (Whole quest).' : '.');
    }

    function noteHtml(s) {
        if (!s.quest) { return '<div class="note">No quest is open in this window.</div>'; }
        var parts = [];
        if (s.scope) { parts.push(scopeNote(s.scope)); }
        if (mode === 'incoming') {
            parts.push(s.repos && s.repos.length ? 'Incoming repositories of ' + esc(s.quest) + ': ' + s.repos.map(esc).join(', ') + '.' : 'Quest ' + esc(s.quest) + ' takes in no repository (its products\' projects, issue_intake in its quest.yaml).');
            if (s.refused && s.refused.length) { parts.push('Refused — another quest takes them in too: ' + s.refused.map(esc).join(', ') + '.'); }
            if (s.loading) { parts.push('Reading…'); }
        }
        if (mode === 'verification' && s.issuekit && s.issuekit !== 'ok') {
            parts.push(s.issuekit === 'missing' ? 'issuekit was not found: the test states are not known.' : 'issuekit gave no test states: ' + esc(s.issuekit));
        }
        var html = parts.map(function (p) { return '<div class="note">' + p + '</div>'; }).join('');
        if (lastResult) { html += '<div class="note result ' + (lastResult.ok ? 'ok' : 'refused') + '">' + esc(lastResult.text) + '</div>'; }
        return html;
    }

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'result') {
            lastResult = { ok: !!msg.ok, text: String(msg.text || '') };
            if (state) { engine.setNote(noteHtml(state)); }
            return;
        }
        if (msg.type !== 'state') { return; }
        state = msg.state || {};
        engine.setNote(noteHtml(state));
        engine.setGreyed(state.greyed || []);
        engine.setRows(mode === 'verification' ? (state.groups || []) : (state.rows || []));
        var box = root.querySelector('input[data-act="archived"]');
        if (box) { box.checked = !!state.archived; }
        var whole = root.querySelector('input[data-act="wholeQuest"]');
        if (whole) {
            whole.checked = !!(state.scope && state.scope.wholeQuest);
            // Without products, or no product selected, the view shows the whole quest anyway.
            whole.disabled = !state.scope || state.scope.kind === 'noProducts' || state.scope.kind === 'noSelection';
        }
    });

    vscode.postMessage({ type: 'ready' });
})();
