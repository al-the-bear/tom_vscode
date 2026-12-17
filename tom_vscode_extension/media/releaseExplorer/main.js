// @ts-nocheck
// RELEASE EXPLORER — host: src/handlers/releaseExplorer-handler.ts; the page model: src/utils/releaseExplorerModel.ts.
// The host posts { type: 'page', page } or { type: 'empty', text }, { type: 'answer', action, ok, text } (what a
// button's tool answered) and { type: 'trace', item, text }. This script draws the sections and posts:
//   { type: 'ready' } on load, { type: 'refresh' };
//   { type: 'openRun' }, { type: 'openPrm' }, { type: 'openFolder' }, { type: 'openReport', file }, { type: 'openTodos' };
//   { type: 'trace', item } (a change item's row), { type: 'sync' }, { type: 'checkSync', point };
//   { type: 'proceedAnyway', id }, { type: 'redGreen', item }, { type: 'takeIn', from }, { type: 'replay', from };
//   the release todo's actions: { type: 'queuePhase', id }, { type: 'pause' }, { type: 'resume' }, { type: 'abort' },
//   { type: 'openReleaseRun' }, { type: 'editTodos' } (before it is queued), { type: 'replan' } (after).
// It never writes and never runs a check itself: each button is a message the host turns into a tool call.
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
    var page = null;
    var answer = null;
    var traces = {};

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function btn(cls, label, data) {
        var attrs = '';
        Object.keys(data || {}).forEach(function (k) { attrs += ' data-' + k + '="' + esc(data[k]) + '"'; });
        return '<button class="' + cls + '"' + attrs + '>' + esc(label) + '</button>';
    }
    var MARK = { yes: '✔', no: '✘', notAvailable: '–', notApplicable: '·', unknown: '?' };

    function header(h) {
        var html = '<section id="header"><h1>' + esc(h.productName) + ' <span class="chip">' + esc(h.product) + '@' + esc(h.version) + '</span>'
            + '<span class="light ' + esc(h.light) + '">● ' + esc(h.lightLabel) + '</span></h1>';
        html += '<div class="muted facts">' + [h.kind ? 'kind ' + h.kind : '', h.line ? 'line ' + h.line : '', h.base ? 'base ' + h.base : '', h.status, h.position ? 'at ' + h.position : '']
            .filter(Boolean).map(esc).join(' · ') + '</div>';
        if (h.reasons && h.reasons.length) { html += '<div class="muted reasons">' + h.reasons.map(esc).join('; ') + '</div>'; }
        if (h.atRiskReasons && h.atRiskReasons.length) { html += '<div class="risk">at risk: ' + h.atRiskReasons.map(esc).join('; ') + '</div>'; }
        if (h.notOnThisMachine) { html += '<div class="notice notHere">Not on this machine: the repository <b>' + esc(h.notOnThisMachine) + '</b> is not cloned here. The sections from the todo files and the run follow.</div>'; }
        if (h.error) {
            html += '<div class="notice error prmError">The release document ' + esc(h.error.message) + '<ul>'
                + h.error.findings.map(function (f) { return '<li><code>' + esc(f.code) + '</code> ' + (f.path ? '<code>' + esc(f.path) + '</code> ' : '') + esc(f.message) + '</li>'; }).join('')
                + '</ul></div>';
        }
        if (h.steps.length) {
            html += '<div class="steps">' + h.steps.map(function (s) {
                var label = esc(s.phase) + ' › ' + esc(s.step);
                var inner = s.report ? '<button class="link report" data-file="' + esc(s.report) + '">' + label + '</button>' : label;
                return '<span class="step ' + esc(s.state) + (s.gate ? ' gate' : '') + '" data-step="' + esc(s.phase + '/' + s.step) + '">' + inner + '</span>';
            }).join('') + '</div>';
        }
        html += '<div class="actions">'
            + (h.buttons.openRun ? btn('openRun', 'Open run') : '')
            + (h.buttons.openPrm ? btn('openPrm', 'Open PRM') : '')
            + (h.buttons.openFolder ? btn('openFolder', 'Open folder') : '')
            + btn('refresh', 'Refresh') + '</div>';
        if (answer) { html += '<div class="answer' + (answer.ok ? '' : ' bad') + '">' + esc(answer.action) + ': ' + esc(answer.text) + '</div>'; }
        return html + '</section>';
    }

    function changeSet(rows) {
        var html = '<section id="changeSet"><h2>Change set <span class="chip">' + rows.length + '</span></h2>';
        if (!rows.length) { return html + '<div class="muted">No change items.</div></section>'; }
        html += '<table><tr><th>Item</th><th>Title</th><th>Category</th><th>Source</th><th>Status</th><th title="specified · CodeSpecs · test · implemented · verified">Trace</th><th>Level</th></tr>';
        rows.forEach(function (r) {
            var strip = ['specified', 'codeSpecs', 'test', 'implemented', 'verified'].map(function (c) {
                return '<span class="mark ' + esc(r.trace[c]) + '" title="' + c + ': ' + esc(r.trace[c]) + '">' + MARK[r.trace[c]] + '</span>';
            }).join(' ');
            html += '<tr class="item" data-item="' + esc(r.id) + '"><td>' + esc(r.id) + '</td><td>' + esc(r.title) + '</td><td>' + esc(r.category) + '</td><td>' + esc(r.source)
                + '</td><td>' + esc(r.status) + '</td><td title="' + esc(r.traceAt ? 'traced ' + r.traceAt : 'not traced yet: click the row') + '">' + strip + '</td><td>'
                + (r.level.length ? r.level.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') : '') + '</td></tr>';
            if (traces[r.id]) { html += '<tr><td colspan="7"><div class="trace">' + esc(traces[r.id]) + '</div></td></tr>'; }
        });
        return html + '</table></section>';
    }

    function dependencies(d) {
        var html = '<section id="dependencies"><h2>Dependencies ' + btn('sync', 'Sync') + '</h2>';
        if (!d.providers.length) { html += '<div class="muted">No providers.</div>'; }
        d.providers.forEach(function (p) {
            html += '<h3>' + esc(p.name) + ' <span class="chip">' + esc(p.kind || 'kind ?') + '</span></h3>';
            if (!p.changes.length) { html += '<div class="muted">No dependency changes.</div>'; return; }
            html += '<table><tr><th>Change</th><th>Form</th><th>Status</th><th>State</th><th>By contract</th><th>By implementation</th><th>Provider release</th><th>Available</th><th>Needed by</th></tr>';
            p.changes.forEach(function (c) {
                html += '<tr class="dep' + (c.atRisk ? ' risk' : '') + '" data-dep="' + esc(c.id) + '"><td>' + esc(c.id) + ' ' + esc(c.title) + (c.atRisk ? ' <span class="risk">at risk</span>' : '')
                    + '</td><td>' + esc(c.form) + '</td><td>' + esc(c.status) + '</td><td>' + esc(c.state || '—') + '</td><td>' + esc(c.byContract || '—') + '</td><td>' + esc(c.byImplementation || '—')
                    + '</td><td>' + esc(c.providerRelease || '—') + '</td><td>' + esc(c.available || '—') + '</td><td>' + esc(c.due || '—') + '</td></tr>';
            });
            html += '</table>';
        });
        d.findings.forEach(function (f) { html += '<div class="muted">' + esc(f.check) + ' at ' + esc(f.at) + ': ' + f.findings.length + ' finding(s)</div>'; });
        return html + '</section>';
    }

    function syncPoints(points) {
        var html = '<section id="syncPoints"><h2>Synchronization points</h2>';
        if (!points.length) { return html + '<div class="muted">None.</div></section>'; }
        points.forEach(function (p) {
            html += '<div class="point" data-point="' + esc(p.id) + '"><b>' + esc(p.id) + '</b> with ' + esc(p.partnerProduct) + (p.partnerRelease ? '@' + esc(p.partnerRelease) : '')
                + ' <span class="chip">' + esc(p.state) + '</span> ' + btn('checkSync', 'Check', { point: p.id })
                + (p.checkedAt ? ' <span class="muted">checked ' + esc(p.checkedAt) + '</span>' : '')
                + '<ul>' + p.sections.map(function (s) { return '<li>' + esc(s.section) + ': <span class="verdict">' + esc(s.verdict) + '</span></li>'; }).join('') + '</ul></div>';
        });
        return html + '</section>';
    }

    // The release todo's actions (10_cex4): Edit before it is queued; Replan, Pause, Resume, Abort once it runs.
    function releaseTodoActions(rt) {
        if (!rt) { return ''; }
        var html = '<div class="rt-actions" data-release-todo="' + esc(rt.id) + '">release todo ' + esc(rt.id) + ' <span class="chip">' + esc(rt.status) + '</span> ';
        if (rt.editable) { html += btn('editTodos', 'Edit') + ' <span class="muted rt-mode">not queued yet: members and phases are edited through the release-todo tools</span> '; }
        if (rt.queued) {
            html += btn('replan', 'Replan') + btn('pause', 'Pause') + btn('resume', 'Resume') + btn('abort', 'Abort release todo')
                + ' <span class="muted rt-mode">queued: read-only but for Replan</span> ';
        }
        return html + btn('openReleaseRun', 'Open release run', { lane: rt.lane }) + '</div>';
    }

    function partners(list) {
        if (!list || !list.length) { return ''; }
        return '<h3>Partner members</h3>' + list.map(function (p) {
            return '<div class="partner" data-quest="' + esc(p.quest) + '"><b>' + esc(p.quest) + '</b> ' + p.members.map(function (m) {
                return '<span class="placed-member" data-member="' + esc(m.member) + '">' + esc(m.title) + ' <span class="chip">' + esc(m.status) + '</span>'
                    + (m.state !== 'queued' ? ' <span class="chip state-' + esc(m.state) + '">' + esc(m.state) + '</span>' : '') + '</span>';
            }).join(' · ') + '</div>';
        }).join('');
    }

    function board(b) {
        var html = '<section id="board"><h2>Release todos ' + btn('openTodos', 'Open release todos') + '</h2>' + releaseTodoActions(b.releaseTodo);
        if (!b.phases.length) { return html + '<div class="muted">No release phase todos.</div>' + partners(b.partners) + '</section>'; }
        html += '<table><tr><th>Quest</th>' + b.phases.map(function (p) {
            return '<th data-phase="' + esc(p.id) + '">' + esc(p.releasePhase || p.title) + ' <span class="chip">' + esc(p.status) + '</span>' + (p.queueable ? ' ' + btn('queuePhase', 'Queue', { id: p.id }) : '') + '</th>';
        }).join('') + '</tr>';
        b.quests.forEach(function (q) {
            html += '<tr><td>' + esc(q) + '</td>' + b.phases.map(function (p) {
                var cell = b.cells.filter(function (c) { return c.phase === p.id && c.quest === q; })[0];
                return '<td class="cell" data-cell="' + esc(p.id + '|' + q) + '">' + (cell ? cell.members.map(function (m) {
                    return '<div class="member' + (m.otherQuest ? ' other' : '') + '">' + esc(m.title) + ' <span class="chip">' + esc(m.status) + '</span>' + (m.otherQuest ? ' <span class="muted">(' + esc(q) + ')</span>' : '') + '</div>';
                }).join('') : '') + '</td>';
            }).join('') + '</tr>';
        });
        html += '</table>';
        b.holds.forEach(function (h) { html += '<div class="notice hold">Phase hold: ' + esc(h.text) + ' ' + btn('proceedAnyway', 'Proceed anyway', { id: h.id }) + '</div>'; });
        return html + partners(b.partners) + '</section>';
    }

    function defects(list) {
        var html = '<section id="defects"><h2>Defects</h2>';
        if (!list.length) { return html + '<div class="muted">No category F items.</div></section>'; }
        list.forEach(function (d) {
            html += '<div class="defect" data-item="' + esc(d.item) + '"><b>' + esc(d.item) + '</b> ' + esc(d.title) + ' ' + btn('redGreen', 'Run red-green', { item: d.item })
                + '<div class="muted">root cause ' + esc(d.rootCause || '—') + ' · clarifications ' + esc(d.clarifications.join(', ') || '—') + ' · red ' + esc(d.red) + ' · green ' + esc(d.green)
                + (d.escapeNote ? ' · escape note: ' + esc(d.escapeNote) : '') + '</div></div>';
        });
        return html + '</section>';
    }

    function owed(list) {
        var html = '<section id="owed"><h2>Take-ins and replays owed</h2>';
        if (!list.length) { return html + '<div class="muted">Nothing owed.</div></section>'; }
        list.forEach(function (o) {
            html += '<div class="owe">' + esc(o.id) + ': ' + esc(o.from) + (o.date ? ' <span class="muted">(' + esc(o.date) + ')</span>' : '') + ' '
                + (o.takeIn ? btn('takeIn', 'Take in', { from: o.from }) : '') + btn('replay', 'Replay', { from: o.from }) + '</div>';
        });
        return html + '</section>';
    }

    function reports(r) {
        var html = '<section id="reports"><h2>Change reports</h2>';
        if (!r.rounds.length && !r.release.length) { return html + '<div class="muted">No change report yet.</div></section>'; }
        r.rounds.forEach(function (x) { html += '<div>' + btn('link report', x.round, { file: x.file }) + '</div>'; });
        r.release.forEach(function (f) { html += '<div>' + btn('link report', 'release report: ' + f.split('/').pop(), { file: f }) + '</div>'; });
        return html + '</section>';
    }

    function render() {
        if (!page) { return; }
        var html = header(page.header);
        if (page.changeSet) { html += changeSet(page.changeSet); }
        if (page.dependencies) { html += dependencies(page.dependencies); }
        if (page.syncPoints) { html += syncPoints(page.syncPoints); }
        html += board(page.board);
        if (page.defects) { html += defects(page.defects); }
        if (page.owed) { html += owed(page.owed); }
        html += reports(page.reports);
        html += '<section id="line"><h2>Line</h2><div class="muted">line ' + esc(page.line) + ' — the lines strip comes with the release lines page.</div></section>';
        root.innerHTML = html;
    }

    root.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button') : null;
        if (b) {
            var d = b.dataset;
            if (b.classList.contains('report')) { vscode.postMessage({ type: 'openReport', file: d.file }); return; }
            var simple = ['openRun', 'openPrm', 'openFolder', 'refresh', 'sync', 'openTodos', 'editTodos', 'replan', 'pause', 'resume', 'abort', 'openReleaseRun'];
            for (var i = 0; i < simple.length; i++) { if (b.classList.contains(simple[i])) { vscode.postMessage({ type: simple[i] }); return; } }
            if (b.classList.contains('checkSync')) { vscode.postMessage({ type: 'checkSync', point: d.point }); return; }
            if (b.classList.contains('proceedAnyway')) { vscode.postMessage({ type: 'proceedAnyway', id: d.id }); return; }
            if (b.classList.contains('queuePhase')) { vscode.postMessage({ type: 'queuePhase', id: d.id }); return; }
            if (b.classList.contains('redGreen')) { vscode.postMessage({ type: 'redGreen', item: d.item }); return; }
            if (b.classList.contains('takeIn')) { vscode.postMessage({ type: 'takeIn', from: d.from }); return; }
            if (b.classList.contains('replay')) { vscode.postMessage({ type: 'replay', from: d.from }); return; }
            return;
        }
        var row = e.target.closest ? e.target.closest('tr.item') : null;
        if (row) { vscode.postMessage({ type: 'trace', item: row.dataset.item }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'page') { page = msg.page; render(); }
        else if (msg.type === 'answer') { answer = { action: msg.action, ok: msg.ok, text: msg.text }; render(); }
        else if (msg.type === 'trace') { traces[msg.item] = msg.text; render(); }
        else if (msg.type === 'empty') { page = null; root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>'; }
    });

    vscode.postMessage({ type: 'ready' });
})();
