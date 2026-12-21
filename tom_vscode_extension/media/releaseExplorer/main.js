// @ts-nocheck
// RELEASE EXPLORER — host: src/handlers/releaseExplorer-handler.ts; the page model: src/utils/releaseExplorerModel.ts.
// The host posts { type: 'page', page } or { type: 'empty', text }, { type: 'answer', action, ok, text } (what a
// button's tool answered) and { type: 'trace', item, text }. This script draws the sections and posts:
//   { type: 'ready' } on load, { type: 'refresh' };
//   { type: 'openRun' }, { type: 'openPrm' }, { type: 'openFolder' }, { type: 'openReport', file }, { type: 'openTodos' };
//   { type: 'trace', item } (a change item's row), { type: 'sync' }, { type: 'checkDeps' }, { type: 'checkSync', point };
//   { type: 'releaseNotes' }, { type: 'releaseView' } (the header, 10_rcy12);
//   { type: 'proceedAnyway', id }, { type: 'redGreen', item }, { type: 'takeIn', from }, { type: 'replay', from };
//   the release todo's actions: { type: 'queuePhase', id }, { type: 'pause' }, { type: 'resume' }, { type: 'abort' },
//   { type: 'openReleaseRun' }, { type: 'editTodos' } (before it is queued), { type: 'replan' } (after);
//   Needs attention (10_cex6): { type: 'retryItem' | 'cancelGroup' | 'proceedLeases' | 'openAsk', id }, { type: 'openLeases' };
//   the line strip (10_rcy9, drawn by media/shared/releaseLinesDraw.js): { type: 'openLines' }.
// It never writes and never runs a check itself: each button is a message the host turns into a tool call.
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    var SCRIPT_NONCE = (document.currentScript && document.currentScript.nonce) || '';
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
        if (h.extras) {
            // The FEATURE EXPLORER's header lines (10_cex6): state, ways, review setting, next heartbeat.
            var x = h.extras;
            html += '<div class="extras"><div class="state-line">' + esc(x.state) + '</div>'
                + (x.ways.length ? '<div class="muted ways">' + x.ways.map(function (w) { return esc((w.phase || w.phaseTodo) + ': ' + w.way); }).join(' · ') + '</div>' : '')
                + (x.review ? '<div class="muted review-line">' + esc(x.review) + '</div>' : '')
                + '<div class="muted heartbeat">next heartbeat ' + esc(x.nextHeartbeat || '—') + '</div></div>';
        }
        html += '<div class="actions">'
            + (h.buttons.openRun ? btn('openRun', 'Open run') : '')
            + (h.buttons.openPrm ? btn('openPrm', 'Open PRM') : '')
            + (h.buttons.openFolder ? btn('openFolder', 'Open folder') : '')
            // The release's notes and view (tomAi_releaseNotes / tomAi_releaseView, 10_rcy12), opened in the MD Browser.
            + (h.buttons.openPrm ? btn('releaseNotes', 'Release notes') + btn('releaseView', 'Release view') : '')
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
        var html = '<section id="dependencies"><h2>Dependencies ' + btn('sync', 'Sync') + ' ' + btn('checkDeps', 'Check') + '</h2>';
        if (!d.providers.length) { html += '<div class="muted">No providers.</div>'; }
        d.providers.forEach(function (p) {
            html += '<h3 class="provider" data-provider="' + esc(p.id) + '">' + esc(p.name) + ' <span class="chip">' + esc(p.kind || 'kind ?') + '</span></h3>';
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

    // A member's card (10_cex6): progress, mode, review, repositories; it opens to its todos.
    function card(d) {
        if (!d) { return ''; }
        var facts = [d.progress ? d.progress.done + '/' + d.progress.total + ' done' : '', d.mode ? 'mode ' + d.mode : '', d.review ? 'review ' + d.review : '', d.repositories.length ? d.repositories.join(', ') : ''].filter(Boolean);
        return '<div class="muted card-facts">' + facts.map(esc).join(' · ') + '</div>'
            + (d.todos.length ? '<details class="card-todos"><summary>' + d.todos.length + ' todo' + (d.todos.length === 1 ? '' : 's') + '</summary><ul>' + d.todos.map(function (t) {
                return '<li data-ref="' + esc(t.ref) + '">' + esc(t.title) + ' <span class="chip">' + esc(t.status) + '</span>'
                    + (t.resources.length ? ' <span class="res">' + t.resources.map(esc).join(', ') + '</span>' : '') + (t.claim ? ' <span class="claim">' + esc(t.claim) + '</span>' : '') + '</li>';
            }).join('') + '</ul></details>' : '');
    }

    // Needs attention (10_cex6): what waits for you, each with its actions.
    function attention(list) {
        if (!list || !list.length) { return ''; }
        return '<section id="attention"><h2>Needs attention <span class="chip bad">' + list.length + '</span></h2>' + list.map(function (a) {
            return '<div class="attention" data-kind="' + esc(a.kind) + '"><b>' + esc(a.kind) + '</b> ' + esc(a.text) + ' '
                + a.actions.map(function (act) { return btn('attn ' + act.type, act.label, act.data || {}); }).join('') + '</div>';
        }).join('') + '</section>';
    }

    // The groups' dependency graph (10_cex6): Mermaid when it is loaded, its edges as a list always.
    function graph(g) {
        if (!g) { return ''; }
        var html = '<section id="graph"><h2>Dependencies between the groups</h2>';
        if (!g.edges.length) { return html + '<div class="muted">No dependencies between the board\'s groups.</div></section>'; }
        html += '<div class="mermaid-graph"><pre class="mermaid-source">' + esc(g.mermaid) + '</pre></div><ul class="edges">' + g.edges.map(function (e) {
            return '<li class="edge' + (e.against ? ' against' : '') + (e.cross ? ' cross' : '') + '">' + esc(e.from) + ' needs ' + esc(e.to)
                + (e.cross ? ' <span class="chip">across quests</span>' : '') + (e.against ? ' <span class="chip bad">against the phase order</span>' : '') + '</li>';
        }).join('') + '</ul>';
        return html + '</section>';
    }

    function resourcesSection(rows) {
        if (!rows) { return ''; }
        var html = '<section id="resources"><h2>Resources</h2>';
        if (!rows.length) { return html + '<div class="muted">The release\'s groups name no resources.</div></section>'; }
        return html + '<table><tr><th>Resource</th><th>Named by</th><th>Lease</th></tr>' + rows.map(function (r) {
            return '<tr class="resource' + (r.overlap ? ' overlap' : '') + '" data-resource="' + esc(r.resource) + '"><td class="res">' + esc(r.resource) + (r.overlap ? ' <span class="chip bad">overlap in one phase</span>' : '') + '</td><td>'
                + r.uses.map(function (u) { return esc(u.phaseLabel + ': ' + u.title + ' (' + u.source + ')'); }).join('<br>') + '</td><td>' + esc(r.lease || '—') + '</td></tr>';
        }).join('') + '</table></section>';
    }

    var activityFilter = { kind: '', quest: '', group: '' };
    function activitySection(a) {
        if (!a) { return ''; }
        function select(id, values, label) {
            return '<select id="' + id + '"><option value="">' + esc(label) + '</option>' + values.map(function (v) { return '<option value="' + esc(v) + '"' + (activityFilter[id.slice(3)] === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
        }
        var shown = a.entries.filter(function (e) {
            return (!activityFilter.kind || e.kind === activityFilter.kind) && (!activityFilter.quest || e.quest === activityFilter.quest) && (!activityFilter.group || e.group === activityFilter.group);
        });
        return '<section id="activity"><h2>Activity</h2><div class="filters">' + select('actkind', a.kinds, 'every kind') + select('actquest', a.quests, 'every quest') + select('actgroup', a.groups, 'every group') + '</div>'
            + (shown.length ? shown.map(function (e) { return '<div class="activity-entry" data-kind="' + esc(e.kind) + '"><span class="muted">' + esc(e.at) + '</span> <b>' + esc(e.kind) + '</b> ' + esc(e.text) + '</div>'; }).join('') : '<div class="muted">Nothing.</div>')
            + '</section>';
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
            var end = b.standing && b.standing.columnEnd[p.id];
            return '<th data-phase="' + esc(p.id) + '">' + esc(p.releasePhase || p.title) + ' <span class="chip">' + esc(p.status) + '</span>' + (p.queueable ? ' ' + btn('queuePhase', 'Queue', { id: p.id }) : '')
                + (end ? '<div class="column-end' + (end.done ? ' done' : '') + '">' + esc(end.text) + '</div>' : '') + '</th>';
        }).join('') + '</tr>';
        b.quests.forEach(function (q) {
            var stands = b.standing && b.standing.byQuest[q];
            html += '<tr><td>' + esc(q) + (stands ? '<div class="muted standing">' + esc(stands) + '</div>' : '') + '</td>' + b.phases.map(function (p) {
                var cell = b.cells.filter(function (c) { return c.phase === p.id && c.quest === q; })[0];
                return '<td class="cell" data-cell="' + esc(p.id + '|' + q) + '">' + (cell ? cell.members.map(function (m) {
                    return '<div class="member' + (m.otherQuest ? ' other' : '') + '" data-ref="' + esc(m.ref) + '">' + esc(m.title) + ' <span class="chip">' + esc(m.status) + '</span>' + (m.otherQuest ? ' <span class="muted">(' + esc(q) + ')</span>' : '') + card(m.detail) + '</div>';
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
        var html = header(page.header) + attention(page.attention);
        if (page.changeSet) { html += changeSet(page.changeSet); }
        if (page.dependencies) { html += dependencies(page.dependencies); }
        if (page.syncPoints) { html += syncPoints(page.syncPoints); }
        html += board(page.board) + graph(page.graph) + resourcesSection(page.resources);
        if (page.defects) { html += defects(page.defects); }
        if (page.owed) { html += owed(page.owed); }
        html += reports(page.reports) + activitySection(page.activity);
        html += lineSection(page);
        root.innerHTML = html;
        drawGraph();
        drawStrip(page);
    }

    // The line strip (10_rcy9): this release's line and neighbours, drawn by the shared release lines drawing.
    function lineSection(p) {
        var html = '<section id="line"><h2>Line</h2>';
        if (!p.strip) { return html + '<div class="muted">line ' + esc(p.line) + '</div></section>'; }
        return html + '<div class="strip-bar">line ' + esc(p.strip.line) + ' <button class="openLines">Release lines</button></div><div class="strip"></div></section>';
    }
    function drawStrip(p) {
        var box = document.querySelector('#line .strip');
        if (!box || !p.strip || !window.tomReleaseLines) { return; }
        var s = p.strip;
        var lanes = [{ line: s.line, kind: 'production', points: s.points.slice() }];
        s.others.forEach(function (o) {
            var lane = lanes.filter(function (l) { return l.line === o.line; })[0];
            if (lane) { lane.points.push(o); } else { lanes.push({ line: o.line, kind: 'other', points: [o] }); }
        });
        var dates = [];
        lanes.forEach(function (l) { l.points.forEach(function (pt) { if (pt.date) { dates.push(pt.date); } if (pt.start) { dates.push(pt.start); dates.push(s.now); } }); });
        dates.sort();
        var range = { from: dates[0] || s.now, to: dates[dates.length - 1] || s.now };
        window.tomReleaseLines.draw(box, { lanes: lanes, arrows: s.arrows, now: s.now, range: range }, { width: 600, compact: true, highlight: s.release });
    }

    // Mermaid draws the graph when the host gave its script (window.__INIT__.mermaidUri); else its source stays.
    var mermaidState = 'none';
    function drawGraph() {
        var pre = document.querySelector('#graph .mermaid-source');
        if (!pre || !INIT.mermaidUri) { return; }
        if (mermaidState === 'none') {
            mermaidState = 'loading';
            var sc = document.createElement('script');
            sc.src = INIT.mermaidUri;
            sc.nonce = (document.currentScript && document.currentScript.nonce) || SCRIPT_NONCE;
            sc.onload = function () { mermaidState = 'ready'; window.mermaid.initialize({ startOnLoad: false, theme: document.body.classList.contains('vscode-light') ? 'default' : 'dark' }); drawGraph(); };
            document.head.appendChild(sc);
            return;
        }
        if (mermaidState !== 'ready') { return; }
        window.mermaid.render('releaseGraph' + Date.now(), pre.textContent).then(function (r) { var box = pre.parentNode; if (box) { box.innerHTML = r.svg; } }).catch(function () { /* the source stays */ });
    }

    // Scrolled to and marked: `item:<id>` (a change item's row) or `provider:<id>` (a provider's heading), from the side bar (10_rcy6).
    function focusOn(target) {
        var m = /^(item|provider):(.+)$/.exec(String(target));
        if (!m) { return; }
        var attr = m[1] === 'item' ? 'item' : 'provider';
        var hits = Array.prototype.filter.call(root.querySelectorAll('[data-' + attr + ']'), function (el) { return el.dataset[attr] === m[2]; });
        if (!hits.length) { return; }
        Array.prototype.forEach.call(root.querySelectorAll('.focused'), function (el) { el.classList.remove('focused'); });
        hits[0].classList.add('focused');
        if (hits[0].scrollIntoView) { hits[0].scrollIntoView({ block: 'center' }); }
    }

    root.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button') : null;
        if (b) {
            var d = b.dataset;
            if (b.classList.contains('report')) { vscode.postMessage({ type: 'openReport', file: d.file }); return; }
            if (b.classList.contains('attn')) {
                // Needs attention: the entry's action, its data as given.
                var kind = ['retryItem', 'cancelGroup', 'abort', 'proceedLeases', 'openAsk', 'openLeases', 'openTodos'].filter(function (k) { return b.classList.contains(k); })[0];
                if (kind) { vscode.postMessage(d.id ? { type: kind, id: d.id } : { type: kind }); }
                return;
            }
            var simple = ['openRun', 'openPrm', 'openFolder', 'refresh', 'sync', 'openTodos', 'editTodos', 'replan', 'pause', 'resume', 'abort', 'openReleaseRun', 'openLines', 'releaseNotes', 'releaseView', 'checkDeps'];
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

    root.addEventListener('change', function (e) {
        var id = e.target && e.target.id;
        if (id === 'actkind' || id === 'actquest' || id === 'actgroup') { activityFilter[id.slice(3)] = e.target.value; render(); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'page') { page = msg.page; render(); if (msg.focus) { focusOn(msg.focus); } }
        else if (msg.type === 'answer') { answer = { action: msg.action, ok: msg.ok, text: msg.text }; render(); }
        else if (msg.type === 'trace') { traces[msg.item] = msg.text; render(); }
        else if (msg.type === 'empty') { page = null; root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>'; }
    });

    vscode.postMessage({ type: 'ready' });
})();
