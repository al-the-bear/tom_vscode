// @ts-nocheck
// BRANCHES — host: src/handlers/branches-handler.ts; the model: src/utils/branchesView.ts (buildBranchesView).
// The host posts { type: 'state', view }. This script draws the release branches first (release → repository →
// branch), then the other kinds, each branch with its worktree, state, ahead / behind, dirty, last commit, review,
// lease, *behind* after its merge and why a merge was refused, and posts:
//   { type: 'ready' }, { type: 'refresh' };
//   { type: 'open' | 'reveal' | 'diff' | 'remove', repository, branch } (remove: the host confirms);
//   { type: 'openExplorer', release } (a release branch: its release in the RELEASE EXPLORER).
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
        return '<button class="link ' + cls + '"' + attrs + '>' + esc(label) + '</button>';
    }
    function chip(cls, text) { return ' <span class="chip ' + cls + '">' + esc(text) + '</span>'; }

    function branch(b) {
        var data = { repository: b.repository, branch: b.branch };
        var counts = b.ahead !== undefined ? ' <span class="counts">↑' + b.ahead + ' ↓' + b.behind + '</span>' : '';
        return '<div class="card branch" data-repository="' + esc(b.repository) + '" data-branch="' + esc(b.branch) + '"><b>' + esc(b.branch) + '</b>'
            + chip(b.state === 'active' ? '' : b.state === 'merged' ? 'own' : 'warn', b.state) + counts + (b.dirty ? chip('warn', 'dirty') : '')
            + '<div class="muted">' + esc(b.worktree) + ' → ' + esc(b.into) + '</div>'
            + (b.lastCommit ? '<div class="res">' + esc(b.lastCommit) + '</div>' : '')
            + '<div class="review' + (b.reviewPassed ? '' : ' bad') + '">review: ' + esc(b.review) + '</div>'
            + (b.lease ? '<div class="lease">lease: ' + esc(b.lease) + '</div>' : '')
            + (b.behindAfterMerge ? '<div class="behind">' + chip('warn', 'behind') + ' the main clone after the merge: ' + esc(b.behindAfterMerge) + '</div>' : '')
            + (b.refused ? '<div class="refused">merge refused: ' + esc(b.refused) + '</div>' : '')
            + '<div class="row">' + btn('open', 'Open', data) + btn('reveal', 'Reveal', data) + btn('diff', 'Diff', data) + (b.removable ? btn('remove', 'Remove…', data) : '')
            + (b.release ? btn('openExplorer', 'Release explorer', { release: b.release }) : '') + '</div></div>';
    }

    function render() {
        if (!view) { return; }
        var html = '<div class="row">' + btn('refresh', 'Refresh') + '</div>';
        if (!view.releases.length && !view.other.length) { root.innerHTML = html + '<div class="muted">No branches registered on this machine.</div>'; return; }
        html += view.releases.map(function (r) {
            return '<div class="release" data-release="' + esc(r.release) + '"><h3>' + esc(r.release) + '</h3>' + r.repositories.map(function (p) {
                return '<div class="repository"><b>' + esc(p.repository) + '</b>' + p.branches.map(branch).join('') + '</div>';
            }).join('') + '</div>';
        }).join('');
        html += view.other.map(function (o) {
            return '<div class="kind" data-kind="' + esc(o.kind) + '"><h3>' + esc(o.kind) + ' branches</h3>' + o.branches.map(branch).join('') + '</div>';
        }).join('');
        root.innerHTML = html;
    }

    root.addEventListener('click', function (ev) {
        var b = ev.target.closest('button');
        if (!b) { return; }
        if (b.classList.contains('openExplorer')) { vscode.postMessage({ type: 'openExplorer', release: b.dataset.release }); return; }
        var kind = ['refresh', 'open', 'reveal', 'diff', 'remove'].filter(function (k) { return b.classList.contains(k); })[0];
        if (!kind) { return; }
        var msg = { type: kind };
        if (b.dataset.repository) { msg.repository = b.dataset.repository; msg.branch = b.dataset.branch; }
        vscode.postMessage(msg);
    });
    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { view = m.view; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
