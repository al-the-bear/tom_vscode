// @ts-nocheck
// BRANCH LOG — host: src/handlers/branches-handler.ts; the model: src/utils/branchesView.ts (buildBranchLogView).
// The host posts { type: 'state', view }. This script draws the filters (release, repository, kind) and the entries,
// newest first, a merge without review marked *review off* with its level, and posts:
//   { type: 'ready' }, { type: 'refresh' }, { type: 'filter', release, repository, kind }.
(function () {
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');
    var view = null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function options(id, list, selected, none) {
        return '<select id="' + id + '"><option value="">' + esc(none) + '</option>' + list.map(function (x) {
            return '<option value="' + esc(x) + '"' + (x === selected ? ' selected' : '') + '>' + esc(x) + '</option>';
        }).join('') + '</select>';
    }

    function render() {
        if (!view) { return; }
        var f = view.filters;
        var html = '<div class="row filters">' + options('release', f.releases, f.selected.release, 'every release') + options('repository', f.repositories, f.selected.repository, 'every repository')
            + options('kind', f.kinds, f.selected.kind, 'every kind') + '<button class="link refresh">Refresh</button></div>';
        html += '<div class="log">' + (view.entries.length ? view.entries.map(function (e) {
            return '<div class="entry" data-action="' + esc(e.action) + '"><span class="muted">' + esc(e.at) + '</span> <b>' + esc(e.action) + '</b> '
                + esc(e.repository) + (e.branch ? ' ' + esc(e.branch) : '') + (e.release ? ' <span class="chip">' + esc(e.release) + '</span>' : '')
                + (e.reviewOff ? ' <span class="chip warn reviewOff">' + esc(e.reviewOff) + '</span>' : '')
                + (e.sha ? ' <span class="res">' + esc(e.sha.slice(0, 12)) + '</span>' : '')
                + '<div class="muted">' + esc(e.who) + ' · ' + esc(e.run) + (e.detail ? ' — ' + esc(e.detail) : '') + '</div></div>';
        }).join('') : '<div class="muted">Nothing logged.</div>') + '</div>';
        root.innerHTML = html;
    }

    function val(id) { return document.getElementById(id).value || undefined; }
    root.addEventListener('change', function (ev) {
        if (['release', 'repository', 'kind'].indexOf(ev.target.id) < 0) { return; }
        vscode.postMessage({ type: 'filter', release: val('release'), repository: val('repository'), kind: val('kind') });
    });
    root.addEventListener('click', function (ev) {
        var b = ev.target.closest('button.refresh');
        if (b) { vscode.postMessage({ type: 'refresh' }); }
    });
    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { view = m.view; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
