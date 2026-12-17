// @ts-nocheck
// AGENT COLLABORATION — host: src/handlers/agentCollaboration-handler.ts; the model: src/utils/agentCollabView.ts.
// The host posts { type: 'state', view }. This script draws the group picker (nested groups), the supervisor row,
// the collaborator cards, the open exchanges, the release section and the log, and posts:
//   { type: 'ready' }, { type: 'refresh' }, { type: 'select', quest, name };
//   { type: 'answer', id } (the host asks for the text), { type: 'revoke', quest, name }, { type: 'setParent', quest, name };
//   { type: 'showRelease', release, quest } (RELEASES), { type: 'openExplorer', release, quest } (RELEASE EXPLORER).
(function () {
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');
    var view = null;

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

    function render() {
        if (!view) { return; }
        var html = '<div class="row"><select id="group">' + view.picker.map(function (p) {
            var indent = new Array(p.depth + 1).join('   ');
            return '<option value="' + esc(p.quest + '|' + p.name) + '"' + (p.selected ? ' selected' : '') + ' data-depth="' + p.depth + '">' + indent + esc(p.label) + (p.supervised ? '' : ' (no supervisor)') + '</option>';
        }).join('') + '</select>' + btn('link refresh', 'Refresh') + '</div>';
        var g = view.group;
        if (!g) { root.innerHTML = html + '<div class="muted">No agent groups yet.</div>'; return; }
        var data = { quest: g.quest, name: g.name };
        html += '<h3>Supervisor</h3><div class="row supervisor">';
        html += g.supervisor
            ? '<span>' + esc(g.supervisor.run) + (g.supervisor.role ? ' <span class="chip">' + esc(g.supervisor.role) + '</span>' : '') + ' <span class="muted">since ' + esc(g.supervisor.since) + '</span></span>' + btn('link revoke', 'Revoke', data)
            : '<span class="muted">none — ' + esc(g.expectedSupervisor) + ' supervises this group</span>';
        html += btn('link setParent', 'Set parent…', data) + (g.parent ? ' <span class="muted">parent ' + esc(g.parent) + '</span>' : '') + '</div>';
        html += '<h3>Collaborators</h3>' + (g.collaborators.length ? g.collaborators.map(function (c) {
            return '<div class="card collaborator" data-run="' + esc(c.run) + '"><b>' + esc(c.run) + '</b> ' + (c.state ? '<span class="chip">' + esc(c.state) + '</span>' : '')
                + (c.asking ? ' <span class="chip asking">asking ' + c.asking + '</span>' : '') + (c.waiting ? ' <span class="chip waiting">waiting ' + c.waiting + '</span>' : '')
                + (c.position ? '<div class="muted">at ' + esc(c.position) + '</div>' : '') + (c.detail ? '<div class="muted">' + esc(c.detail) + '</div>' : '') + '</div>';
        }).join('') : '<div class="muted">None.</div>');
        html += '<h3>Open exchanges</h3>' + (g.exchanges.length ? g.exchanges.map(function (x) {
            return '<div class="card exchange" data-id="' + esc(x.id) + '"><span class="chip">' + esc(x.kind) + '</span> ' + esc(x.from) + ' → ' + esc(x.to)
                + (x.urgent ? ' <span class="chip urgent">urgent</span>' : '') + (x.queued ? ' <span class="chip queued">queued</span>' : '')
                + '<div>' + esc(x.text) + '</div>' + (x.kind !== 'tell' ? btn('answer', 'Answer', { id: x.id }) : '') + '</div>';
        }).join('') : '<div class="muted">None.</div>');
        if (g.release) {
            var r = g.release;
            var rd = { release: r.release, quest: g.quest };
            html += '<h3>Release ' + esc(r.release) + '</h3><div class="row">' + btn('link showRelease', 'In RELEASES', rd) + btn('link openExplorer', 'RELEASE EXPLORER', rd) + '</div>';
            if (r.process) { html += '<div class="muted">process at ' + esc(r.process) + '</div>'; }
            html += r.phaseTodos.map(function (p) {
                return '<div class="card phaseTodo" data-id="' + esc(p.id) + '"><b>' + esc(p.releasePhase || p.id) + '</b> ' + (p.way ? '<span class="chip">' + esc(p.way) + '</span>' : '')
                    + (p.hold ? '<div class="hold">phase hold: ' + esc(p.hold) + '</div>' : '')
                    + (p.notifies.length ? '<div class="notifies">' + p.notifies.map(function (n) { return '<span class="notify' + (n.done ? ' done' : '') + '">' + (n.done ? '✔ ' : '… ') + esc(n.name) + '</span>'; }).join(' · ') + '</div>' : '')
                    + '</div>';
            }).join('');
            if (r.timing) {
                var qc = r.timing.quietCheck;
                html += '<div class="muted timing">quiet check ' + (qc ? (qc.lastAt ? 'last ' + esc(qc.lastAt) : 'not run yet') + (qc.everyMinutes ? ', every ' + esc(qc.everyMinutes) + ' min' : '') : '—')
                    + ' · last event ' + esc(r.timing.lastEvent || '—') + '</div>';
            }
        }
        html += '<h3>Log</h3>' + (g.log.length ? '<div class="log">' + g.log.map(function (l) { return '<div><span class="muted">' + esc(l.at) + '</span> ' + esc(l.text) + '</div>'; }).join('') + '</div>' : '<div class="muted">Nothing yet.</div>');
        root.innerHTML = html;
    }

    root.addEventListener('change', function (e) {
        if (e.target.id !== 'group') { return; }
        var parts = e.target.value.split('|');
        vscode.postMessage({ type: 'select', quest: parts[0], name: parts.slice(1).join('|') });
    });
    root.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button') : null;
        if (!b) { return; }
        var d = b.dataset;
        if (b.classList.contains('refresh')) { vscode.postMessage({ type: 'refresh' }); return; }
        if (b.classList.contains('answer')) { vscode.postMessage({ type: 'answer', id: d.id }); return; }
        if (b.classList.contains('revoke')) { vscode.postMessage({ type: 'revoke', quest: d.quest, name: d.name }); return; }
        if (b.classList.contains('setParent')) { vscode.postMessage({ type: 'setParent', quest: d.quest, name: d.name }); return; }
        if (b.classList.contains('showRelease')) { vscode.postMessage({ type: 'showRelease', release: d.release, quest: d.quest }); return; }
        if (b.classList.contains('openExplorer')) { vscode.postMessage({ type: 'openExplorer', release: d.release, quest: d.quest }); }
    });
    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'state') { view = msg.view; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
