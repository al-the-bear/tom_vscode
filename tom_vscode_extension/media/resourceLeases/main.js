// @ts-nocheck
// RESOURCE LEASES — host: src/handlers/resourceLeases-handler.ts; the model: src/utils/resourceLeasesView.ts.
// The host posts { type: 'state', view, loading? }. This script draws the release leases (under Releases), the
// repositories with their leases (stale, own, failed-item marks; a process item's todo, group and release todo; the
// mode with its level), the unreadable tables, the waiting items and the resource log, and posts:
//   { type: 'ready' }, { type: 'refresh' };
//   { type: 'cleanUp' | 'free' | 'release', repository, id } (the host confirms), { type: 'reset', repository };
//   { type: 'proceedAnyway', id } (a waiting item), { type: 'filter', repository, quest } (the log).
(function () {
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');
    var view = null;
    var loading = false;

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
    function chip(cls, text) { return ' <span class="chip ' + cls + '">' + esc(text) + '</span>'; }
    function options(list, selected, none) {
        return '<option value="">' + esc(none) + '</option>' + list.map(function (x) {
            return '<option value="' + esc(x) + '"' + (x === selected ? ' selected' : '') + '>' + esc(x) + '</option>';
        }).join('');
    }

    function lease(l) {
        var data = { repository: l.repository, id: l.id };
        var marks = (l.stale ? chip('warn stale', 'stale') : '') + (l.own ? chip('own', 'own') : '') + (l.failedItem ? chip('bad failed', 'held by a failed item') : '')
            + (l.purpose !== 'work' ? chip('', l.purpose) : '');
        var who = [l.todo ? 'todo ' + l.todo : '', l.group ? 'group ' + l.group : '', l.releaseTodo ? 'release todo ' + l.releaseTodo : ''].filter(Boolean).join(' · ');
        var action = l.own ? btn('link release', 'Release', data) : l.stale ? btn('link cleanUp', 'Clean up', data) : btn('link free', 'Free', data);
        return '<div class="card lease" data-id="' + esc(l.id) + '"><b>' + esc(l.holder) + '</b>' + marks
            + (l.release ? '<div>release run ' + esc(l.release.lane) + (l.release.releaseTodo ? ' · release todo ' + esc(l.release.releaseTodo) : '') + '</div>' : '')
            + (l.release ? '' : l.item ? '<div class="muted">item ' + esc(l.item) + (who ? ' · ' + esc(who) : '') + '</div>' : who ? '<div class="muted">' + esc(who) + '</div>' : '')
            + (l.mode ? '<div class="mode">mode ' + esc(l.mode) + '</div>' : '')
            + '<div class="res">' + l.resources.map(esc).join('<br>') + '</div>'
            + '<div class="muted">' + esc(l.machine) + ' · claimed ' + esc(l.claimedAt) + ' · renewed ' + esc(l.renewedAt) + '</div>'
            + '<div class="row">' + action + '</div></div>';
    }

    function render() {
        if (!view) { return; }
        var html = '<div class="row">' + btn('link refresh', loading ? 'Refreshing…' : 'Refresh') + '</div>';
        html += '<h3>Releases</h3>' + (view.releases.length ? view.releases.map(function (l) {
            return '<div class="release" data-release="' + esc(l.release.product + '@' + l.release.line) + '"><b>' + esc(l.release.product + '@' + l.release.line) + '</b>' + lease(l) + '</div>';
        }).join('') : '<div class="muted">No release in work holds a release lease.</div>');
        html += '<h3>Repositories</h3>' + (view.repositories.length ? view.repositories.map(function (r) {
            var head = '<div class="repository" data-repository="' + esc(r.repository) + '"><b>' + esc(r.path || r.repository) + '</b>';
            if (r.state === 'unreadable') { return head + chip('bad', 'lease table unreadable') + '<div class="muted">' + esc(r.error) + '</div>' + btn('link reset', 'Reset…', { repository: r.repository }) + '</div>'; }
            if (r.state !== 'ok') { return head + chip('warn', r.state === 'notCoordinated' ? 'not coordinated' : 'git error') + '<div class="muted">' + esc(r.error) + '</div></div>'; }
            return head + r.leases.map(lease).join('') + '</div>';
        }).join('') : '<div class="muted">No leases.</div>');
        if (view.refusing.length) { html += '<div class="muted refusing">Remotes refusing the lease ref: ' + view.refusing.map(esc).join(', ') + '</div>'; }
        html += '<h3>Waiting for leases</h3>' + (view.waiting.length ? view.waiting.map(function (w) {
            return '<div class="card waiting" data-id="' + esc(w.id) + '"><b>' + esc(w.title) + '</b> <span class="muted">' + esc(w.quest + '/' + w.run) + ' · since ' + esc(w.since) + ' · attempt ' + w.attempt + '</span>'
                + '<div>' + esc(w.text) + '</div>' + btn('proceedAnyway', 'Proceed anyway', { id: w.id }) + '</div>';
        }).join('') : '<div class="muted">None.</div>');
        var f = view.filters;
        html += '<h3>Resource log</h3><div class="row filters"><select id="logRepository">' + options(f.repositories, f.selected.repository, 'every repository') + '</select>'
            + '<select id="logQuest">' + options(f.quests, f.selected.quest, 'every quest') + '</select></div>';
        html += '<div class="log">' + (view.log.length ? view.log.map(function (e) {
            return '<div class="entry"><span class="muted">' + esc(e.at) + '</span> <b>' + esc(e.kind) + '</b> ' + esc(e.holder || '') + (e.resources ? ' <span class="res">' + e.resources.map(esc).join(', ') + '</span>' : '')
                + (e.detail ? ' — ' + esc(e.detail) : '') + '</div>';
        }).join('') : '<div class="muted">Nothing logged.</div>') + '</div>';
        root.innerHTML = html;
    }

    root.addEventListener('click', function (ev) {
        var b = ev.target.closest('button');
        if (!b) { return; }
        var d = b.dataset;
        var kind = ['refresh', 'cleanUp', 'free', 'release', 'reset', 'proceedAnyway'].filter(function (k) { return b.classList.contains(k); })[0];
        if (!kind) { return; }
        var msg = { type: kind };
        if (d.repository) { msg.repository = d.repository; }
        if (d.id) { msg.id = d.id; }
        vscode.postMessage(msg);
    });
    root.addEventListener('change', function (ev) {
        if (ev.target.id !== 'logRepository' && ev.target.id !== 'logQuest') { return; }
        vscode.postMessage({ type: 'filter', repository: document.getElementById('logRepository').value || undefined, quest: document.getElementById('logQuest').value || undefined });
    });
    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { view = m.view; loading = !!m.loading; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
